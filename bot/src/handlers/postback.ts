// Postback 處理
//
// 兩類 postback：
//   A) 確認卡按鈕      data: action=confirm|cancel|modify & order=<orderId>
//   B) Rich Menu 按鈕  data: action=my_orders|show_bank   （無 order 參數）

import { LineClient, text } from '../line/client';
import type { Env, LinePostbackEvent } from '../types';
import {
  getOrder,
  getOrderItems,
  confirmOrder,
  cancelOrder,
} from '../db/orders';
import { getCampaign } from '../db/campaigns';
import { enqueue } from '../db/broadcast';
import { buildMyOrdersCarousel, type MyOrderRow } from '../messages/my-orders';

export async function handlePostback(
  event: LinePostbackEvent,
  env: Env,
  line: LineClient
): Promise<void> {
  const data = new URLSearchParams(event.postback.data);
  const action = data.get('action');
  if (!action) return;

  // Rich Menu (B 類) — 沒有 order 參數
  if (action === 'my_orders') {
    return handleMyOrders(env, line, event);
  }
  if (action === 'show_bank') {
    return handleShowBank(env, line, event);
  }
  if (action === 'current_campaigns') {
    return handleCurrentCampaigns(env, line, event);
  }

  // 確認卡 (A 類) — 需 order 參數
  const orderId = data.get('order');
  if (!orderId) return;

  const order = await getOrder(env, orderId);
  if (!order) {
    await line.reply(event.replyToken, [text('找不到這筆訂單 😢')]);
    return;
  }

  // 防止別人按到別人的訂單按鈕（雖然 LINE 私訊正常情況不會發生）
  if (event.source.type === 'user' && event.source.userId !== order.customer_line_user_id) {
    await line.reply(event.replyToken, [text('這不是您的訂單')]);
    return;
  }

  switch (action) {
    case 'confirm':
      await handleConfirm(env, line, event.replyToken, order.id);
      return;
    case 'cancel':
      await handleCancel(env, line, event.replyToken, order.id);
      return;
    case 'modify':
      await line.reply(event.replyToken, [
        text(
          '修改訂單請直接打字告訴我（例如：「改成 A+3」或「換 B+2」），' +
          '管理員看到後會幫您處理 🙏'
        ),
      ]);
      return;
  }
}

// ─────────────────────────────────────────────────────────
// Rich Menu: 查我的訂單

async function handleMyOrders(
  env: Env,
  line: LineClient,
  event: LinePostbackEvent
): Promise<void> {
  if (event.source.type !== 'user') return;
  const userId = event.source.userId;

  const rows = await env.DB.prepare(
    `SELECT o.id, o.total_amount, o.status, o.created_at,
            c.title AS campaign_title
     FROM orders o
     JOIN campaigns c ON c.id = o.campaign_id
     WHERE o.customer_line_user_id = ?
     ORDER BY o.created_at DESC
     LIMIT 5`
  ).bind(userId).all<{
    id: string;
    total_amount: number;
    status: MyOrderRow['status'];
    created_at: number;
    campaign_title: string;
  }>();

  const orders = rows.results ?? [];
  if (orders.length === 0) {
    await line.reply(event.replyToken, [
      text('您目前沒有訂單紀錄。下次在群組看到開團，打「#單 代號+數量」即可下單 🍊'),
    ]);
    return;
  }

  const ordersWithItems: MyOrderRow[] = [];
  for (const o of orders) {
    const items = await getOrderItems(env, o.id);
    ordersWithItems.push({
      orderId: o.id,
      campaignTitle: o.campaign_title,
      totalAmount: o.total_amount,
      status: o.status,
      createdAt: o.created_at,
      items: items.map(i => ({ name: i.product_name, quantity: i.quantity })),
    });
  }

  await line.reply(event.replyToken, [
    text(`您最近的 ${ordersWithItems.length} 筆訂單：`),
    buildMyOrdersCarousel(ordersWithItems),
  ]);
}

// ─────────────────────────────────────────────────────────
// Rich Menu: 匯款帳號 — 從客戶最近一筆訂單反查 campaign.bank_account

async function handleShowBank(
  env: Env,
  line: LineClient,
  event: LinePostbackEvent
): Promise<void> {
  if (event.source.type !== 'user') return;
  const userId = event.source.userId;

  const row = await env.DB.prepare(
    `SELECT c.bank_account, c.title
     FROM orders o
     JOIN campaigns c ON c.id = o.campaign_id
     WHERE o.customer_line_user_id = ?
     ORDER BY o.created_at DESC
     LIMIT 1`
  ).bind(userId).first<{ bank_account: string | null; title: string }>();

  if (!row || !row.bank_account) {
    await line.reply(event.replyToken, [
      text('還沒有匯款帳號資料 — 請等待開團公告，或私訊管理員索取 🙏'),
    ]);
    return;
  }

  await line.reply(event.replyToken, [
    text(`💳 ${row.title} 匯款帳號：\n${row.bank_account}`),
  ]);
}

// ─────────────────────────────────────────────────────────
// Rich Menu: 目前團況 — 列出該客戶所屬商家的 active campaigns

async function handleCurrentCampaigns(
  env: Env,
  line: LineClient,
  event: LinePostbackEvent
): Promise<void> {
  if (event.source.type !== 'user') return;
  const userId = event.source.userId;

  const res = await env.DB.prepare(
    `SELECT c.short_name, c.deadline_at
     FROM campaigns c
     JOIN customers cu ON cu.merchant_id = c.merchant_id
     WHERE cu.line_user_id = ? AND c.status = 'open'
     ORDER BY c.created_at DESC
     LIMIT 5`
  ).bind(userId).all<{ short_name: string; deadline_at: number }>();

  const rows = res.results ?? [];
  if (rows.length === 0) {
    await line.reply(event.replyToken, [
      text('目前沒有 active 團 🍃\n下次開團您會在客戶群收到公告'),
    ]);
    return;
  }

  const lines = rows.map(r => {
    const d = new Date(r.deadline_at);
    const time = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return `• ${r.short_name}  截止 ${time}`;
  });
  await line.reply(event.replyToken, [
    text(`目前 active 團：\n${lines.join('\n')}\n\n在客戶群打「#單 代號+數量」即可下單`),
  ]);
}

async function handleConfirm(
  env: Env,
  line: LineClient,
  replyToken: string,
  orderId: string
): Promise<void> {
  const ok = await confirmOrder(env, orderId);
  if (!ok) {
    const current = await getOrder(env, orderId);
    if (current?.status === 'confirmed') {
      await line.reply(replyToken, [text('這筆訂單已經確認過了 ✅')]);
    } else {
      await line.reply(replyToken, [text('訂單狀態已變更，無法確認。請聯絡管理員。')]);
    }
    return;
  }

  const order = await getOrder(env, orderId);
  if (!order) return;
  const campaign = await getCampaign(env, order.campaign_id);
  const items = await getOrderItems(env, orderId);

  await enqueue(env, order.campaign_id, 'order_confirmed', {
    orderId,
    userId: order.customer_line_user_id,
    items: items.map(i => ({
      productCode: i.product_code,
      productName: i.product_name,
      quantity: i.quantity,
    })),
    totalAmount: order.total_amount,
  });

  const bankLine = campaign?.bank_account ? `\n匯款帳號：${campaign.bank_account}` : '';
  await line.reply(replyToken, [
    text(`訂單已成立 ✅\n總額 ${order.total_amount} 元${bankLine}`),
  ]);
}

async function handleCancel(
  env: Env,
  line: LineClient,
  replyToken: string,
  orderId: string
): Promise<void> {
  const ok = await cancelOrder(env, orderId);
  if (!ok) {
    const current = await getOrder(env, orderId);
    if (current?.status === 'cancelled') {
      await line.reply(replyToken, [text('這筆訂單已經取消了')]);
    } else {
      await line.reply(replyToken, [text('訂單狀態無法取消。請聯絡管理員。')]);
    }
    return;
  }

  const order = await getOrder(env, orderId);
  if (!order) return;

  await enqueue(env, order.campaign_id, 'order_cancelled', {
    orderId,
    userId: order.customer_line_user_id,
  });

  await line.reply(replyToken, [text('訂單已取消 🙏')]);
}

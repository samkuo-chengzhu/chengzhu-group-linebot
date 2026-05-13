// 確認卡按鈕點擊
// postback data 格式：action=<confirm|cancel|modify>&order=<orderId>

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

export async function handlePostback(
  event: LinePostbackEvent,
  env: Env,
  line: LineClient
): Promise<void> {
  const data = new URLSearchParams(event.postback.data);
  const action = data.get('action');
  const orderId = data.get('order');
  if (!action || !orderId) return;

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

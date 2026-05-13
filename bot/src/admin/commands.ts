// Admin 指令 dispatcher + 各指令實作
// 觸發來源（由 dispatch.ts 統一路由進來）：
//   - 內部管理群（admin 才能下指令；非 admin 會被 reject）
//   - admin 私訊
//   - 客戶大群（限 #綁定客戶群）
//   - 未綁定群組（限 #註冊管理群 bootstrap）
//
// 權限階層 (v1.1):
//   owner — 最高管理員，可 #授權 / #撤銷 其他人
//   admin — 一般管理員，可下日常指令

import { LineClient, text } from '../line/client';
import type { Env, LineMessageEvent, LineSource } from '../types';
import {
  findByShortName,
  closeCampaignAtomic,
  updateDeadline,
  getCampaignStats,
} from '../db/campaigns';
import {
  cancelOrder,
  findOrdersBySuffix,
  replaceOrderItems,
} from '../db/orders';
import { enqueue } from '../db/broadcast';
import {
  checkAdmin,
  insertAdmin,
  revokeAdmin as dbRevokeAdmin,
  listAdmins,
  hasOwner,
  type AdminCheckResult,
} from '../db/admins';
import { parseOpenCampaign } from './parsers';
import { parseOrderItems, type ProductCatalog } from '../line/parser';
import { newOrderId, shortDisplayId } from '../utils/id';
import { formatTw, parseDeadline } from '../utils/time';
import { signExportToken } from '../utils/sign';

export interface AdminCommandContext {
  event: LineMessageEvent;
  source: LineSource;
  merchantId?: string;
  // 已解析的上下文種類 — 給「未知指令」分支用來判定要不要回應
  contextKind?: 'internal_group' | 'customer_group' | 'private_admin' | 'private_customer' | 'unknown';
}

export async function dispatchAdminCommand(
  ctx: AdminCommandContext,
  env: Env,
  line: LineClient
): Promise<void> {
  if (ctx.event.message.type !== 'text') return;
  const body = ctx.event.message.text.trim();
  if (!body.startsWith('#')) return;

  const firstLine = body.split('\n', 1)[0]!;
  const cmd = firstLine.slice(1).split(/\s+/)[0] ?? '';

  switch (cmd) {
    case '註冊管理群':
      return registerInternalGroup(ctx, env, line);
    case '開團':
      return openCampaign(ctx, env, line);
    case '綁定客戶群':
      return bindCustomerGroup(ctx, env, line);
    case '列團':
      return listCampaigns(ctx, env, line);
    case '改截止':
      return changeDeadline(ctx, env, line);
    case '截止':
      return closeCampaignCmd(ctx, env, line);
    case '改單':
      return editOrder(ctx, env, line);
    case '取消':
      return cancelOrderCmd(ctx, env, line);
    case '查':
      return queryCustomer(ctx, env, line);
    case '出貨單':
      return exportCampaign(ctx, env, line);
    case '授權':
      return grantAdminCmd(ctx, env, line);
    case '撤銷':
      return revokeAdminCmd(ctx, env, line);
    case '列管理員':
      return listAdminsCmd(ctx, env, line);
    case 'help':
    case '幫助':
    case '指令':
      return showHelp(ctx, line);
    default:
      return unknownCommand(ctx, line, cmd);
  }
}

// ─────────────────────────────────────────────────────────
// #help / #幫助 / #指令

async function showHelp(
  ctx: AdminCommandContext,
  line: LineClient
): Promise<void> {
  // 只在 admin 上下文回應，避免客戶在客戶大群試打 #help 看到一坨 admin 指令
  if (ctx.contextKind !== 'internal_group' && ctx.contextKind !== 'private_admin') return;

  const helpText =
    `📚 可用指令列表（👑 = 限最高管理員）\n` +
    `━━━━━━━━━━━━━━━\n` +
    `\n【看狀態】\n` +
    `#列團                    看目前所有 active 團\n` +
    `#查 <客戶名>             例：#查 林媽媽\n` +
    `\n【開團 / 截止】\n` +
    `#開團                    開新團（範本見下方）\n` +
    `#改截止 <團名> <時間>    例：#改截止 茂谷柑 23:00\n` +
    `#截止 <團名>             手動立即截止\n` +
    `#出貨單 <團名>           匯出 CSV 連結\n` +
    `\n【訂單處理】\n` +
    `#改單 <訂單號> <新項目>  例：#改單 a7k2 A+3\n` +
    `#取消 <訂單號>           例：#取消 a7k2\n` +
    `\n【設定 / 管理員】\n` +
    `#綁定客戶群 <團名>       (在客戶大群裡執行)\n` +
    `#列管理員\n` +
    `#授權 @某人              👑\n` +
    `#撤銷 @某人              👑\n` +
    `\n━━━━━━━━━━━━━━━\n` +
    `📋 #開團 範本（複製修改）：\n` +
    `#開團\n` +
    `團名: 茂谷柑\n` +
    `截止: 今天 23:00\n` +
    `匯款: 中國信託 822 5230-1234-5678\n` +
    `商品:\n` +
    `A 茂谷柑 5斤/350\n` +
    `B 愛文芒果 3斤/280`;

  await reply(line, ctx, helpText);
}

// ─────────────────────────────────────────────────────────
// 未知指令處理 — 只在 admin 上下文（內部群 / admin 私訊）提示
// 客戶大群成員可能拿 # 當 hashtag 閒聊，customer_group / private_customer / unknown 一律靜默

async function unknownCommand(
  ctx: AdminCommandContext,
  line: LineClient,
  cmd: string
): Promise<void> {
  if (ctx.contextKind !== 'internal_group' && ctx.contextKind !== 'private_admin') return;
  await reply(
    line,
    ctx,
    `沒看懂指令「#${cmd}」🤔\n輸入「#help」看可用指令清單`
  );
}

// ─────────────────────────────────────────────────────────
// #註冊管理群 <商家名>
// Bootstrap：第一個下指令的人 = owner
// 第二次在不同群 register 同 merchant → 變 admin（已有 owner）

async function registerInternalGroup(
  ctx: AdminCommandContext,
  env: Env,
  line: LineClient
): Promise<void> {
  if (ctx.source.type !== 'group') {
    await reply(line, ctx, '請在內部管理群執行這個指令');
    return;
  }
  const groupId = ctx.source.groupId;
  const userId = ctx.source.userId;

  const body = (ctx.event.message as { text: string }).text.trim();
  const firstLine = body.split('\n', 1)[0]!;
  const merchantName = firstLine.split(/\s+/).slice(1).join(' ').trim() || '商家';
  const merchantId = slugify(merchantName);

  const existing = await env.DB.prepare(
    'SELECT merchant_id FROM internal_groups WHERE group_id = ?'
  ).bind(groupId).first<{ merchant_id: string }>();

  if (existing) {
    await reply(line, ctx, `這個群已註冊為「${existing.merchant_id}」的內部管理群`);
    return;
  }

  // 若 merchant 已存在且已有 owner，新加的人變一般 admin（避免兩個 owner）
  const ownerAlreadyExists = await hasOwner(env, merchantId);
  const role = ownerAlreadyExists ? 'admin' : 'owner';

  const now = Date.now();
  const stmts = [
    env.DB.prepare(
      `INSERT INTO merchants (id, name, created_at) VALUES (?, ?, ?)
       ON CONFLICT(id) DO NOTHING`
    ).bind(merchantId, merchantName, now),
    env.DB.prepare(
      `INSERT INTO internal_groups (group_id, merchant_id, registered_at)
       VALUES (?, ?, ?)`
    ).bind(groupId, merchantId, now),
  ];

  if (userId) {
    const profile = await line.getGroupMemberProfile(groupId, userId);
    stmts.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO merchant_admins
           (merchant_id, line_user_id, display_name, role, added_at)
         VALUES (?, ?, ?, ?, ?)`
      ).bind(merchantId, userId, profile?.displayName ?? null, role, now)
    );
  }

  await env.DB.batch(stmts);

  const roleLabel = role === 'owner' ? '👑 最高管理員' : '管理員';
  const grantHint = role === 'owner'
    ? `授權新管理員：在群裡 @ 對方 + 打「#授權 @對方」\n`
    : '';

  await reply(
    line,
    ctx,
    `✅ 已註冊「${merchantName}」管理群\n` +
      `您的身份：${roleLabel}\n\n` +
      `下一步：\n` +
      `1. 把 bot 加進客戶下單群\n` +
      `2. 在這裡打「#開團」開第一場團（複製下方模板修改）\n` +
      `3. 開團後，到客戶大群打「#綁定客戶群 <團名>」\n` +
      grantHint +
      `\n📋 #開團 模板：\n` +
      `#開團\n` +
      `團名: 茂谷柑\n` +
      `截止: 今天 23:00\n` +
      `匯款: 中國信託 822 5230-1234-5678\n` +
      `商品:\n` +
      `A 茂谷柑 5斤/350\n` +
      `B 愛文芒果 3斤/280`
  );
}

// ─────────────────────────────────────────────────────────
// #開團（多行 paste 解析）

async function openCampaign(
  ctx: AdminCommandContext,
  env: Env,
  line: LineClient
): Promise<void> {
  if (!ctx.merchantId) {
    await reply(line, ctx, '此群組尚未註冊為管理群，請先打「#註冊管理群 <商家名>」');
    return;
  }
  if (!(await requireAdmin(ctx, env, line))) return;

  const body = (ctx.event.message as { text: string }).text;
  const parsed = parseOpenCampaign(body);
  if (!parsed.ok) {
    let msg = `❌ ${parsed.error}`;
    if (parsed.parsedSoFar && parsed.parsedSoFar.length > 0) {
      const productLines = parsed.parsedSoFar
        .map(p => `  ${p.code} ${p.name} / ${p.price}`)
        .join('\n');
      msg += `\n\n目前已成功解析 ${parsed.parsedSoFar.length} 個商品：\n${productLines}`;
    }
    await reply(line, ctx, msg);
    return;
  }

  const { shortName, deadlineAt, bankAccount, products } = parsed.input;

  const dup = await findByShortName(env, ctx.merchantId, shortName);
  if (dup) {
    await reply(line, ctx, `❌ 已經有一場 active 的「${shortName}」團了，請先截止再開新團`);
    return;
  }

  const campaignId = `cmp_${newOrderId()}`;
  const now = Date.now();

  const stmts = [
    env.DB.prepare(
      `INSERT INTO campaigns
         (id, merchant_id, title, short_name, status, customer_group_id, deadline_at, bank_account, created_at)
       VALUES (?, ?, ?, ?, 'open', '', ?, ?, ?)`
    ).bind(
      campaignId,
      ctx.merchantId,
      `${shortName}團 ${formatTw(now).split(' ')[0]}`,
      shortName,
      deadlineAt,
      bankAccount ?? null,
      now
    ),
    ...products.map(p =>
      env.DB.prepare(
        `INSERT INTO products (id, campaign_id, code, name, price)
         VALUES (?, ?, ?, ?, ?)`
      ).bind(`prd_${newOrderId()}`, campaignId, p.code, p.name, p.price)
    ),
  ];

  await env.DB.batch(stmts);

  const productLines = products.map(p => `${p.code} ${p.name} / ${p.price}`).join('\n');
  await reply(
    line,
    ctx,
    `✅ 已建立「${shortName}」團，截止 ${formatTw(deadlineAt)}\n\n` +
      `📌 接下來：把 bot 加進客戶大群，在那邊貼這則訊息把客戶群綁定到此團：\n` +
      `#綁定客戶群 ${shortName}\n\n` +
      `📋 客戶公告模板（複製到大群）：\n` +
      `━━━━━━━━━━━━━━━\n` +
      `[${shortName}團] 開團囉！\n` +
      `留言「#單 代號+數量」即下單：\n` +
      `${productLines}\n` +
      `截止 ${formatTw(deadlineAt)}\n` +
      `第一次下單請先加我好友\n` +
      `━━━━━━━━━━━━━━━`
  );
}

// ─────────────────────────────────────────────────────────
// #綁定客戶群 <團名>

async function bindCustomerGroup(
  ctx: AdminCommandContext,
  env: Env,
  line: LineClient
): Promise<void> {
  if (ctx.source.type !== 'group') {
    await reply(line, ctx, '請在客戶下單群裡執行這個指令');
    return;
  }
  const groupId = ctx.source.groupId;
  const userId = ctx.source.userId;

  const body = (ctx.event.message as { text: string }).text.trim();
  const firstLine = body.split('\n', 1)[0]!;
  const shortName = firstLine.split(/\s+/).slice(1).join(' ').trim();

  if (!shortName) {
    await reply(line, ctx, '請指定團名，例如：#綁定客戶群 茂谷柑');
    return;
  }

  if (!userId) {
    await reply(line, ctx, '無法判定身份');
    return;
  }

  // 從 caller 反查所屬 merchant — 任何 role 的 admin 都能 bind
  const adminRow = await env.DB.prepare(
    'SELECT merchant_id FROM merchant_admins WHERE line_user_id = ? LIMIT 1'
  ).bind(userId).first<{ merchant_id: string }>();

  if (!adminRow) {
    await reply(line, ctx, '只有管理員可以綁定客戶群');
    return;
  }

  const campaign = await findByShortName(env, adminRow.merchant_id, shortName);
  if (!campaign) {
    await reply(line, ctx, `找不到 active 的「${shortName}」團，請先在管理群「#開團」`);
    return;
  }

  await env.DB.prepare(
    `UPDATE campaigns SET customer_group_id = ? WHERE id = ?`
  ).bind(groupId, campaign.id).run();

  // 撈商品組客戶公告，直接在本群發
  const productsRes = await env.DB.prepare(
    `SELECT code, name, price FROM products WHERE campaign_id = ? ORDER BY code`
  ).bind(campaign.id).all<{ code: string; name: string; price: number }>();
  const productLines = (productsRes.results ?? [])
    .map(p => `${p.code} ${p.name} / ${p.price}`)
    .join('\n');

  const announcement =
    `━━━━━━━━━━━━━━━\n` +
    `🛒 [${shortName}團] 開團囉！\n\n` +
    `留言「#單 代號+數量」即下單：\n` +
    `${productLines}\n\n` +
    `⏰ 截止 ${formatTw(campaign.deadline_at)}\n` +
    `👋 第一次下單請先加我好友：\n` +
    `${env.LINE_ADD_FRIEND_URL}\n` +
    `━━━━━━━━━━━━━━━`;

  await line.reply(ctx.event.replyToken, [
    text(`✅ 已綁定「${shortName}」團到本群 🍊`),
    text(announcement),
  ]);
}

// ─────────────────────────────────────────────────────────
// #列團

async function listCampaigns(
  ctx: AdminCommandContext,
  env: Env,
  line: LineClient
): Promise<void> {
  if (!ctx.merchantId) {
    await reply(line, ctx, '此群組尚未註冊為管理群');
    return;
  }
  if (!(await requireAdmin(ctx, env, line))) return;

  const res = await env.DB.prepare(
    `SELECT short_name, status, deadline_at, customer_group_id
     FROM campaigns
     WHERE merchant_id = ? AND status = 'open'
     ORDER BY created_at DESC`
  ).bind(ctx.merchantId).all<{
    short_name: string;
    status: string;
    deadline_at: number;
    customer_group_id: string;
  }>();

  const rows = res.results ?? [];
  if (rows.length === 0) {
    await reply(line, ctx, '目前沒有 active 的團。打「#開團」開一場吧。');
    return;
  }

  const lines = rows.map(r => {
    const bound = r.customer_group_id ? '已綁客戶群' : '未綁';
    return `• ${r.short_name}  截止 ${formatTw(r.deadline_at)}  (${bound})`;
  });
  await reply(line, ctx, `目前 active 團：\n${lines.join('\n')}`);
}

// ─────────────────────────────────────────────────────────
// #改截止 <團名> <時間>

async function changeDeadline(
  ctx: AdminCommandContext,
  env: Env,
  line: LineClient
): Promise<void> {
  if (!ctx.merchantId) {
    await reply(line, ctx, '此群組尚未註冊為管理群');
    return;
  }
  if (!(await requireAdmin(ctx, env, line))) return;

  const body = (ctx.event.message as { text: string }).text.trim();
  const firstLine = body.split('\n', 1)[0]!;
  const parts = firstLine.split(/\s+/);
  if (parts.length < 3) {
    await reply(line, ctx, '用法：#改截止 <團名> <時間>\n例：#改截止 茂谷柑 23:00');
    return;
  }
  const shortName = parts[1]!;
  const timeStr = parts.slice(2).join(' ');

  const campaign = await findByShortName(env, ctx.merchantId, shortName);
  if (!campaign) {
    await reply(line, ctx, `找不到 active 的「${shortName}」團`);
    return;
  }

  const newDeadline = parseDeadline(timeStr);
  if (newDeadline === null) {
    await reply(line, ctx, `時間格式不認得:「${timeStr}」`);
    return;
  }

  await updateDeadline(env, campaign.id, newDeadline);
  await reply(
    line,
    ctx,
    `✅ 「${shortName}」團截止改為 ${formatTw(newDeadline)}\n\n` +
      `📢 請複製下方到客戶大群：\n` +
      `[${shortName}團] 截止時間改為 ${formatTw(newDeadline)}`
  );
}

// ─────────────────────────────────────────────────────────
// #截止 <團名>

async function closeCampaignCmd(
  ctx: AdminCommandContext,
  env: Env,
  line: LineClient
): Promise<void> {
  if (!ctx.merchantId) {
    await reply(line, ctx, '此群組尚未註冊為管理群');
    return;
  }
  if (!(await requireAdmin(ctx, env, line))) return;

  const body = (ctx.event.message as { text: string }).text.trim();
  const firstLine = body.split('\n', 1)[0]!;
  const parts = firstLine.split(/\s+/);
  if (parts.length < 2) {
    await reply(line, ctx, '用法：#截止 <團名>');
    return;
  }
  const shortName = parts.slice(1).join(' ');

  const campaign = await findByShortName(env, ctx.merchantId, shortName);
  if (!campaign) {
    await reply(line, ctx, `找不到 active 的「${shortName}」團`);
    return;
  }

  await closeCampaignAtomic(env, campaign.id);
  await enqueue(env, campaign.id, 'campaign_closed', {
    shortName,
    campaignId: campaign.id,
    byAdmin: true,
  });

  const stats = await getCampaignStats(env, campaign.id);
  await reply(
    line,
    ctx,
    `✅ 「${shortName}」團已截止\n` +
      `總訂單：${stats.total_orders} 筆\n` +
      `總額：${stats.total_amount} 元\n\n` +
      `打「#出貨單 ${shortName}」匯出 CSV`
  );
}

// ─────────────────────────────────────────────────────────
// #改單 <訂單號短碼> <新項目>

async function editOrder(
  ctx: AdminCommandContext,
  env: Env,
  line: LineClient
): Promise<void> {
  if (!ctx.merchantId) {
    await reply(line, ctx, '此群組尚未註冊為管理群');
    return;
  }
  if (!(await requireAdmin(ctx, env, line))) return;

  const body = (ctx.event.message as { text: string }).text.trim();
  const firstLine = body.split('\n', 1)[0]!;
  const parts = firstLine.split(/\s+/);
  if (parts.length < 3) {
    await reply(line, ctx, '用法：#改單 <訂單號> <新項目>\n例：#改單 a7k2 A+3');
    return;
  }
  const suffix = parts[1]!;
  const itemsText = parts.slice(2).join(' ');

  const found = await findOrdersBySuffix(env, suffix);
  if (found.length === 0) {
    await reply(line, ctx, `找不到訂單 ${suffix}`);
    return;
  }
  if (found.length > 1) {
    await reply(line, ctx, `訂單號 ${suffix} 撞名，請用完整訂單 ID（例如 20260513-a7k2）`);
    return;
  }
  const order = found[0]!;

  if (order.status !== 'pending_confirm' && order.status !== 'confirmed') {
    await reply(line, ctx, `訂單狀態為 ${order.status}，無法修改`);
    return;
  }

  const productsRes = await env.DB.prepare(
    `SELECT id AS productId, campaign_id AS campaignId, code, name, price, unit
     FROM products WHERE campaign_id = ?`
  ).bind(order.campaign_id).all<ProductCatalog>();
  const catalog = productsRes.results ?? [];

  const parsed = parseOrderItems(itemsText, catalog);
  if (!parsed.ok) {
    await reply(line, ctx, `項目解析失敗：${parsed.reason}\n例：A+3 或 A+2 B+1`);
    return;
  }

  if (parsed.order.campaignId !== order.campaign_id) {
    await reply(line, ctx, '不能改成跨團商品');
    return;
  }

  await replaceOrderItems(
    env,
    order.id,
    parsed.order.items.map(i => ({
      productId: i.productId,
      quantity: i.quantity,
      subtotal: i.subtotal,
    })),
    parsed.order.totalAmount
  );

  await enqueue(env, order.campaign_id, 'order_confirmed', {
    orderId: order.id,
    userId: order.customer_line_user_id,
    items: parsed.order.items.map(i => ({
      productCode: i.productCode,
      productName: i.productName,
      quantity: i.quantity,
    })),
    totalAmount: parsed.order.totalAmount,
    edited: true,
  });

  await reply(
    line,
    ctx,
    `✅ 訂單 #${shortDisplayId(order.id)} 已改\n` +
      `新總額：${parsed.order.totalAmount} 元\n\n` +
      `📌 請私下通知客戶確認新內容`
  );
}

// ─────────────────────────────────────────────────────────
// #取消 <訂單號>

async function cancelOrderCmd(
  ctx: AdminCommandContext,
  env: Env,
  line: LineClient
): Promise<void> {
  if (!ctx.merchantId) {
    await reply(line, ctx, '此群組尚未註冊為管理群');
    return;
  }
  if (!(await requireAdmin(ctx, env, line))) return;

  const body = (ctx.event.message as { text: string }).text.trim();
  const firstLine = body.split('\n', 1)[0]!;
  const parts = firstLine.split(/\s+/);
  if (parts.length < 2) {
    await reply(line, ctx, '用法：#取消 <訂單號>');
    return;
  }
  const suffix = parts[1]!;

  const found = await findOrdersBySuffix(env, suffix);
  if (found.length === 0) {
    await reply(line, ctx, `找不到訂單 ${suffix}`);
    return;
  }
  if (found.length > 1) {
    await reply(line, ctx, `訂單號 ${suffix} 撞名，請用完整訂單 ID`);
    return;
  }
  const order = found[0]!;

  const ok = await cancelOrder(env, order.id);
  if (!ok) {
    await reply(line, ctx, `訂單已是 ${order.status}，無法取消`);
    return;
  }

  await enqueue(env, order.campaign_id, 'order_cancelled', {
    orderId: order.id,
    userId: order.customer_line_user_id,
    byAdmin: true,
  });

  await reply(line, ctx, `✅ 訂單 #${shortDisplayId(order.id)} 已取消`);
}

// ─────────────────────────────────────────────────────────
// #查 <關鍵字>

async function queryCustomer(
  ctx: AdminCommandContext,
  env: Env,
  line: LineClient
): Promise<void> {
  if (!ctx.merchantId) {
    await reply(line, ctx, '此群組尚未註冊為管理群');
    return;
  }
  if (!(await requireAdmin(ctx, env, line))) return;

  const body = (ctx.event.message as { text: string }).text.trim();
  const firstLine = body.split('\n', 1)[0]!;
  const parts = firstLine.split(/\s+/);
  if (parts.length < 2) {
    await reply(line, ctx, '用法：#查 <客戶名稱關鍵字>');
    return;
  }
  const keyword = parts.slice(1).join(' ');

  const customers = await env.DB.prepare(
    `SELECT line_user_id, display_name FROM customers
     WHERE merchant_id = ? AND display_name LIKE ?
     LIMIT 5`
  ).bind(ctx.merchantId, `%${keyword}%`).all<{ line_user_id: string; display_name: string | null }>();

  const rows = customers.results ?? [];
  if (rows.length === 0) {
    await reply(line, ctx, `找不到名稱含「${keyword}」的客戶`);
    return;
  }

  let result = `🔍 找到 ${rows.length} 位客戶含「${keyword}」：\n`;
  for (const c of rows) {
    const orders = await env.DB.prepare(
      `SELECT o.id, o.status, o.total_amount, camp.short_name AS campaign_name
       FROM orders o JOIN campaigns camp ON camp.id = o.campaign_id
       WHERE o.customer_line_user_id = ?
       ORDER BY o.created_at DESC LIMIT 5`
    ).bind(c.line_user_id).all<{
      id: string;
      status: string;
      total_amount: number;
      campaign_name: string;
    }>();

    result += `\n👤 ${c.display_name ?? '(無名)'}：\n`;
    if (!orders.results || orders.results.length === 0) {
      result += '  (沒有訂單)\n';
    } else {
      for (const o of orders.results) {
        result += `  #${shortDisplayId(o.id)} [${o.campaign_name}] ${o.status} ${o.total_amount}元\n`;
      }
    }
  }

  await reply(line, ctx, result.trim());
}

// ─────────────────────────────────────────────────────────
// #出貨單 <團名>

async function exportCampaign(
  ctx: AdminCommandContext,
  env: Env,
  line: LineClient
): Promise<void> {
  if (!ctx.merchantId) {
    await reply(line, ctx, '此群組尚未註冊為管理群');
    return;
  }
  if (!(await requireAdmin(ctx, env, line))) return;

  const body = (ctx.event.message as { text: string }).text.trim();
  const firstLine = body.split('\n', 1)[0]!;
  const parts = firstLine.split(/\s+/);
  if (parts.length < 2) {
    await reply(line, ctx, '用法：#出貨單 <團名>');
    return;
  }
  const shortName = parts.slice(1).join(' ');

  const campaign = await env.DB.prepare(
    `SELECT id, short_name, status FROM campaigns
     WHERE merchant_id = ? AND short_name = ?
     ORDER BY created_at DESC LIMIT 1`
  ).bind(ctx.merchantId, shortName).first<{ id: string; short_name: string; status: string }>();

  if (!campaign) {
    await reply(line, ctx, `找不到「${shortName}」團`);
    return;
  }

  const token = await signExportToken(campaign.id, env.EXPORT_SIGNING_SECRET);
  const baseUrl = env.PUBLIC_BASE_URL.replace(/\/$/, '');
  const url = `${baseUrl}/export/${token}.csv`;

  const note = campaign.status === 'open' ? '⚠️ 此團尚未截止，匯出僅含已確認訂單' : '';
  await reply(
    line,
    ctx,
    `📋 「${shortName}」團出貨單（10 分鐘內有效）：\n${url}${note ? '\n\n' + note : ''}`
  );
}

// ─────────────────────────────────────────────────────────
// #授權 @某人  （owner only）

async function grantAdminCmd(
  ctx: AdminCommandContext,
  env: Env,
  line: LineClient
): Promise<void> {
  if (!ctx.merchantId) {
    await reply(line, ctx, '此群組尚未註冊為管理群');
    return;
  }
  if (!(await requireOwner(ctx, env, line))) return;

  const mentioned = getMentionedUserIds(ctx.event);
  if (mentioned.length === 0) {
    await reply(line, ctx, '用法：#授權 @某人\n請 @ 你要授權的成員（可以同時 @ 多人）');
    return;
  }

  const groupId = ctx.source.type === 'group' ? ctx.source.groupId : null;
  const grantedNames: string[] = [];

  for (const targetUserId of mentioned) {
    let displayName: string | null = null;
    if (groupId) {
      const profile = await line.getGroupMemberProfile(groupId, targetUserId);
      displayName = profile?.displayName ?? null;
    }
    await insertAdmin(env, ctx.merchantId, targetUserId, displayName, 'admin');
    grantedNames.push(displayName ?? '管理員');
  }

  await reply(
    line,
    ctx,
    `✅ 已授權 ${mentioned.length} 位新管理員：\n${grantedNames.map(n => `· ${n}`).join('\n')}`
  );
}

// ─────────────────────────────────────────────────────────
// #撤銷 @某人  （owner only）

async function revokeAdminCmd(
  ctx: AdminCommandContext,
  env: Env,
  line: LineClient
): Promise<void> {
  if (!ctx.merchantId) {
    await reply(line, ctx, '此群組尚未註冊為管理群');
    return;
  }
  if (!(await requireOwner(ctx, env, line))) return;

  const mentioned = getMentionedUserIds(ctx.event);
  if (mentioned.length === 0) {
    await reply(line, ctx, '用法：#撤銷 @某人');
    return;
  }

  let revokedCount = 0;
  for (const targetUserId of mentioned) {
    const ok = await dbRevokeAdmin(env, ctx.merchantId, targetUserId);
    if (ok) revokedCount++;
  }

  if (revokedCount === 0) {
    await reply(line, ctx, '沒有撤銷任何人（最高管理員無法被撤銷）');
  } else {
    await reply(line, ctx, `✅ 已撤銷 ${revokedCount} 位管理員`);
  }
}

// ─────────────────────────────────────────────────────────
// #列管理員

async function listAdminsCmd(
  ctx: AdminCommandContext,
  env: Env,
  line: LineClient
): Promise<void> {
  if (!ctx.merchantId) {
    await reply(line, ctx, '此群組尚未註冊為管理群');
    return;
  }
  if (!(await requireAdmin(ctx, env, line))) return;

  const admins = await listAdmins(env, ctx.merchantId);
  if (admins.length === 0) {
    await reply(line, ctx, '沒有管理員紀錄');
    return;
  }

  const lines = admins.map(a => {
    const roleLabel = a.role === 'owner' ? '👑' : '·';
    return `${roleLabel} ${a.display_name ?? '(無名)'}`;
  });
  await reply(line, ctx, `管理員清單（共 ${admins.length} 位）：\n${lines.join('\n')}`);
}

// ─────────────────────────────────────────────────────────
// helpers

function slugify(s: string): string {
  if (/^[\x00-\x7F]+$/.test(s)) {
    return s.toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '');
  }
  let hash = '';
  for (let i = 0; i < Math.min(s.length, 4); i++) {
    hash += s.charCodeAt(i).toString(16);
  }
  return `m_${hash}`;
}

async function reply(line: LineClient, ctx: AdminCommandContext, message: string): Promise<void> {
  await line.reply(ctx.event.replyToken, [text(message)]);
}

function callerUserId(ctx: AdminCommandContext): string | undefined {
  // source.userId 在 group/room 是 optional，user 一定有
  return ctx.source.type === 'user' ? ctx.source.userId : ctx.source.userId;
}

// 從訊息事件抓出被 @ 的真實 user ID 清單（排除 @所有人）
function getMentionedUserIds(event: LineMessageEvent): string[] {
  if (event.message.type !== 'text') return [];
  const mention = event.message.mention;
  if (!mention) return [];
  return mention.mentionees
    .filter(m => m.type !== 'all' && typeof m.userId === 'string')
    .map(m => m.userId!) as string[];
}

// 共用權限守衛 — 不是 admin 直接 reply 後 return null
async function requireAdmin(
  ctx: AdminCommandContext,
  env: Env,
  line: LineClient
): Promise<AdminCheckResult | null> {
  const userId = callerUserId(ctx);
  const result = await checkAdmin(env, ctx.merchantId, userId);
  if (!result.isAdmin) {
    await reply(line, ctx, '⛔ 您不是這個商家的管理員');
    return null;
  }
  return result;
}

async function requireOwner(
  ctx: AdminCommandContext,
  env: Env,
  line: LineClient
): Promise<AdminCheckResult | null> {
  const guard = await requireAdmin(ctx, env, line);
  if (!guard) return null;
  if (!guard.isOwner) {
    await reply(line, ctx, '⛔ 此操作僅限最高管理員 👑');
    return null;
  }
  return guard;
}

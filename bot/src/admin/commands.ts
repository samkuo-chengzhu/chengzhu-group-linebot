// Admin 指令 dispatcher + 各指令實作
// 觸發來源：
//   - 內部管理群 (任何人下指令)
//   - admin 私訊
//   - 客戶大群 (僅 #綁定客戶群 例外)
//   - 未綁定的群組 (僅 #註冊管理群 例外)

import { LineClient, text } from '../line/client';
import type { Env, LineMessageEvent, LineSource } from '../types';
import { listActiveByGroup, findByShortName } from '../db/campaigns';
import { parseOpenCampaign } from './parsers';
import { newOrderId } from '../utils/id';
import { formatTw } from '../utils/time';

export interface AdminCommandContext {
  event: LineMessageEvent;
  source: LineSource;
  merchantId?: string;       // bootstrap 時可能還沒
}

export async function dispatchAdminCommand(
  ctx: AdminCommandContext,
  env: Env,
  line: LineClient
): Promise<void> {
  if (ctx.event.message.type !== 'text') return;
  const body = ctx.event.message.text.trim();
  if (!body.startsWith('#')) return;

  // 取得指令名（第一行第一個 token）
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
    default:
      // 未知指令：靜默
      return;
  }
}

// ─────────────────────────────────────────────────────────
// #註冊管理群 <商家名>
// 在一個尚未綁定的群組裡執行，把該群註冊為 internal group，
// 並把當下打指令的成員寫為第一個 admin。

async function registerInternalGroup(
  ctx: AdminCommandContext,
  env: Env,
  line: LineClient
): Promise<void> {
  if (ctx.source.type !== 'group') {
    await reply(line, ctx, 'This command must be sent in a group.');
    return;
  }
  const groupId = ctx.source.groupId;
  const userId = ctx.source.userId;

  const body = (ctx.event.message as { text: string }).text.trim();
  const firstLine = body.split('\n', 1)[0]!;
  const parts = firstLine.split(/\s+/);
  const merchantName = parts.slice(1).join(' ').trim() || '商家';
  const merchantId = slugify(merchantName);

  const existing = await env.DB.prepare(
    'SELECT merchant_id FROM internal_groups WHERE group_id = ?'
  ).bind(groupId).first<{ merchant_id: string }>();

  if (existing) {
    await reply(line, ctx, `這個群已註冊為「${existing.merchant_id}」的內部管理群`);
    return;
  }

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
           (merchant_id, line_user_id, display_name, added_at)
         VALUES (?, ?, ?, ?)`
      ).bind(merchantId, userId, profile?.displayName ?? null, now)
    );
  }

  await env.DB.batch(stmts);

  await reply(
    line,
    ctx,
    `✅ 已註冊「${merchantName}」管理群\n\n` +
      `下一步：\n` +
      `1. 把 bot 加進客戶下單群\n` +
      `2. 在這裡打「#開團」開第一場團（複製下方模板修改）\n` +
      `3. 開團後，到客戶大群打「#綁定客戶群 <團名>」\n\n` +
      `📋 #開團 模板：\n` +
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

  const body = (ctx.event.message as { text: string }).text;
  const parsed = parseOpenCampaign(body);
  if (!parsed.ok) {
    await reply(line, ctx, `❌ ${parsed.error}`);
    return;
  }

  const { shortName, deadlineAt, bankAccount, products } = parsed.input;

  // 防止 short_name 撞名（同商家同時兩場 active 用同名）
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
// 在客戶大群裡執行，把當前群組綁定到指定的 active campaign。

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

  const body = (ctx.event.message as { text: string }).text.trim();
  const firstLine = body.split('\n', 1)[0]!;
  const shortName = firstLine.split(/\s+/).slice(1).join(' ').trim();

  if (!shortName) {
    await reply(line, ctx, '請指定團名，例如：#綁定客戶群 茂谷柑');
    return;
  }

  // 從現有 admin 看這個 user 屬於哪個 merchant
  const userId = ctx.source.userId;
  if (!userId) {
    await reply(line, ctx, '無法判定身份');
    return;
  }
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

  await reply(line, ctx, `✅ 已綁定「${shortName}」團到本群。客戶現在可以打「#單 代號+數量」下單了 🍊`);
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
// helpers

function slugify(s: string): string {
  // 中文 → 簡單 hash slug；英文 → 小寫去空白
  if (/^[\x00-\x7F]+$/.test(s)) {
    return s.toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '');
  }
  // 中文：用前 2 字的 unicode codepoint hex
  let hash = '';
  for (let i = 0; i < Math.min(s.length, 4); i++) {
    hash += s.charCodeAt(i).toString(16);
  }
  return `m_${hash}`;
}

async function reply(line: LineClient, ctx: AdminCommandContext, message: string): Promise<void> {
  await line.reply(ctx.event.replyToken, [text(message)]);
}

// 供 dispatcher 補充：群組裡下指令的成員自動 upsert 為 admin
export async function ensureAdminFromGroup(
  env: Env,
  line: LineClient,
  merchantId: string,
  groupId: string,
  userId: string
): Promise<void> {
  const existing = await env.DB.prepare(
    'SELECT 1 FROM merchant_admins WHERE merchant_id = ? AND line_user_id = ?'
  ).bind(merchantId, userId).first();
  if (existing) return;

  const profile = await line.getGroupMemberProfile(groupId, userId);
  await env.DB.prepare(
    `INSERT OR IGNORE INTO merchant_admins
       (merchant_id, line_user_id, display_name, added_at)
     VALUES (?, ?, ?, ?)`
  ).bind(merchantId, userId, profile?.displayName ?? null, Date.now()).run();
}

// 私訊客戶處理：偵測「改 / 取消 / 找管理員」轉介人工；其他靜默
// (admin 私訊指令由 dispatch.ts 統一路由到 admin/commands.ts)

import { LineClient, text } from '../line/client';
import type { Env, LineMessageEvent } from '../types';
import type { SourceContext } from './context';

export async function handlePrivateCustomerMessage(
  event: LineMessageEvent,
  ctx: Extract<SourceContext, { kind: 'private_customer' }>,
  env: Env,
  line: LineClient
): Promise<void> {
  if (event.message.type !== 'text') return;
  const body = event.message.text.trim();

  // 「找管理員」keyword（Rich Menu 按鈕送的 message action）— 客戶不一定有訂單
  if (/^找管理員/.test(body)) {
    await line.reply(event.replyToken, [
      text('已通知管理員，稍候會跟您聯絡 🙏'),
    ]);
    await queueChangeRequest(env, ctx.userId, '客戶透過 Rich Menu 主動找管理員');
    return;
  }

  // 偵測「改 / 取消」轉介人工
  if (/^(改|取消|修改|cancel)/i.test(body)) {
    await line.reply(event.replyToken, [
      text('已通知管理員，稍候會跟您聯絡 🙏'),
    ]);
    await queueChangeRequest(env, ctx.userId, body);
    return;
  }

  // 其他訊息：靜默（讓阿慶人工聊）
}

async function queueChangeRequest(env: Env, userId: string, rawText: string): Promise<void> {
  // 優先用客戶最近一筆訂單的 campaign_id；若沒訂單，fallback 到該客戶 merchant 任一 active 團
  const recent = await env.DB.prepare(
    `SELECT campaign_id FROM orders
     WHERE customer_line_user_id = ?
     ORDER BY created_at DESC LIMIT 1`
  ).bind(userId).first<{ campaign_id: string }>();

  let campaignId = recent?.campaign_id;
  if (!campaignId) {
    const fallback = await env.DB.prepare(
      `SELECT c.id FROM campaigns c
       JOIN customers cu ON cu.merchant_id = c.merchant_id
       WHERE cu.line_user_id = ? AND c.status = 'open'
       ORDER BY c.created_at DESC LIMIT 1`
    ).bind(userId).first<{ id: string }>();
    campaignId = fallback?.id;
  }

  if (!campaignId) return; // 完全找不到 context — 靜默丟掉（admin 看不到，但客戶已收到「已通知」reply）

  await env.DB.prepare(
    `INSERT INTO broadcast_buffer (campaign_id, message_type, payload, created_at)
     VALUES (?, 'change_request', ?, ?)`
  ).bind(
    campaignId,
    JSON.stringify({ userId, rawText }),
    Date.now()
  ).run();
}

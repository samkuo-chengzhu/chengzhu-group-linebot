// 私訊處理
// - admin：解析 # 指令（v1 主要在內部群下，私訊先預留）
// - customer：偵測「改 / 取消」轉介人工；其他靜默

import { LineClient, text } from '../line/client';
import type { Env, LineMessageEvent } from '../types';
import type { SourceContext } from './context';

export async function handlePrivateAdminMessage(
  event: LineMessageEvent,
  _ctx: Extract<SourceContext, { kind: 'private_admin' }>,
  _env: Env,
  line: LineClient
): Promise<void> {
  if (event.message.type !== 'text') return;
  const body = event.message.text.trim();
  if (!body.startsWith('#')) return;

  // TODO: 共用 internal.ts 的 admin dispatcher
  await line.reply(event.replyToken, [
    text(`(私訊 admin) 收到「${body}」— v1 建議在內部管理群下指令`),
  ]);
}

export async function handlePrivateCustomerMessage(
  event: LineMessageEvent,
  ctx: Extract<SourceContext, { kind: 'private_customer' }>,
  env: Env,
  line: LineClient
): Promise<void> {
  if (event.message.type !== 'text') return;
  const body = event.message.text.trim();

  // 偵測「改 / 取消」轉介人工
  if (/^(改|取消|修改|cancel)/i.test(body)) {
    // TODO: 寫入 broadcast_buffer (type=change_request)，下次 cron flush 通知內部群
    await line.reply(event.replyToken, [
      text('已通知管理員，稍候會跟您聯絡 🙏'),
    ]);
    await queueChangeRequest(env, ctx.userId, body);
    return;
  }

  // 其他訊息：靜默（讓阿慶人工聊）
}

async function queueChangeRequest(env: Env, userId: string, rawText: string): Promise<void> {
  // 找這位客戶最近一筆 active campaign（隨意 campaign）放進 buffer
  // v1 簡化：先抓客戶最近一筆訂單的 campaign_id
  const recent = await env.DB.prepare(
    `SELECT campaign_id FROM orders
     WHERE customer_line_user_id = ?
     ORDER BY created_at DESC LIMIT 1`
  ).bind(userId).first<{ campaign_id: string }>();

  if (!recent) return; // 沒訂單記錄 → 應該不會喊改/取消，先 skip

  await env.DB.prepare(
    `INSERT INTO broadcast_buffer (campaign_id, message_type, payload, created_at)
     VALUES (?, 'change_request', ?, ?)`
  ).bind(
    recent.campaign_id,
    JSON.stringify({ userId, rawText }),
    Date.now()
  ).run();
}

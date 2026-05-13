// 私訊客戶處理：偵測「改 / 取消」轉介人工；其他靜默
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

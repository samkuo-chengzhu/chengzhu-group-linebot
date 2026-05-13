// 客戶加 bot 好友 → 檢查 pending_orders，把暫存的訂單意圖轉成正式訂單 + 發確認卡

import { LineClient, text } from '../line/client';
import type { Env, LineFollowEvent } from '../types';

export async function handleFollow(
  event: LineFollowEvent,
  env: Env,
  line: LineClient
): Promise<void> {
  if (event.source.type !== 'user') return;
  const userId = event.source.userId;

  // 1. upsert customer
  const profile = await line.getProfile(userId);
  await env.DB.prepare(
    `INSERT INTO customers (line_user_id, merchant_id, display_name, is_friend, first_seen_at)
     VALUES (?, ?, ?, 1, ?)
     ON CONFLICT(line_user_id) DO UPDATE SET
       is_friend = 1,
       display_name = COALESCE(excluded.display_name, customers.display_name)`
  ).bind(
    userId,
    'qing',  // TODO: v2 多商家時要從 pending_orders 反查 merchant_id
    profile?.displayName ?? null,
    Date.now()
  ).run();

  // 2. 看有沒有 pending_orders
  const pending = await env.DB.prepare(
    `SELECT campaign_id, raw_message, parsed_items
     FROM pending_orders WHERE line_user_id = ?`
  ).bind(userId).all<{ campaign_id: string; raw_message: string; parsed_items: string }>();

  if (!pending.results || pending.results.length === 0) {
    await line.reply(event.replyToken, [
      text(`您好 ${profile?.displayName ?? ''} 🍊\n感謝加入！下次在群組看到開團，直接打「#單 代號+數量」就能下單囉。`),
    ]);
    return;
  }

  // TODO: 把 pending_orders 轉成 orders + 發確認卡 flex message
  // for (const p of pending.results) { ... }

  await line.reply(event.replyToken, [
    text(`您好 ${profile?.displayName ?? ''} 🍊\n您剛剛在群組的訂單 (${pending.results.length} 筆) 我們已收到，確認卡稍後送上 (v1 stub)`),
  ]);
}

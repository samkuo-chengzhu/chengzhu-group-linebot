// 確認卡按鈕點擊：postback data 用 querystring 格式：action=confirm&order=20260513-0042

import { LineClient, text } from '../line/client';
import type { Env, LinePostbackEvent } from '../types';

export async function handlePostback(
  event: LinePostbackEvent,
  _env: Env,
  line: LineClient
): Promise<void> {
  const data = new URLSearchParams(event.postback.data);
  const action = data.get('action');
  const orderId = data.get('order');

  if (!action || !orderId) return;

  // TODO: 根據 action 處理
  // - confirm: orders.status -> 'confirmed'，寫 broadcast_buffer，回「訂單已成立」
  // - cancel:  orders.status -> 'cancelled'，寫 broadcast_buffer，回「已取消」
  // - modify:  回提示「請聯絡管理員」

  await line.reply(event.replyToken, [
    text(`收到動作「${action}」訂單 ${orderId} (v1 stub)`),
  ]);
}

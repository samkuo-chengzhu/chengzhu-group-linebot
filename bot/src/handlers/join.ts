// bot 被加入某群組（join event）
// 還沒註冊 → 回覆教學文字，等阿慶打 #註冊管理群

import { LineClient, text } from '../line/client';
import type { Env, LineJoinEvent } from '../types';

export async function handleBotJoin(
  event: LineJoinEvent,
  _env: Env,
  line: LineClient
): Promise<void> {
  await line.reply(event.replyToken, [
    text(
      '哈囉！我是訂單助手 🍊\n\n' +
      '若這是內部管理群，請任一管理員打：\n' +
      '#註冊管理群 商家名稱\n\n' +
      '若這是客戶下單群，請管理員在內部群打：\n' +
      '#綁定客戶群 團名'
    ),
  ]);
}

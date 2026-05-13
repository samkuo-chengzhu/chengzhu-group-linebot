// 主事件 dispatcher：根據 event type + source 上下文路由到對應 handler
// 任何 handler 內部錯誤都不該讓 webhook 整批失敗 → top-level try/catch

import { LineClient } from '../line/client';
import type { Env, LineEvent } from '../types';
import { resolveContext } from './context';
import { handleCustomerGroupMessage } from './group';
import { handleInternalGroupMessage } from './internal';
import { handlePrivateAdminMessage, handlePrivateCustomerMessage } from './private';
import { handleFollow } from './follow';
import { handlePostback } from './postback';
import { handleMemberJoined } from './member-joined';
import { handleBotJoin } from './join';

export async function handleEvent(event: LineEvent, env: Env): Promise<void> {
  const line = new LineClient(env.LINE_CHANNEL_ACCESS_TOKEN);

  try {
    switch (event.type) {
      case 'message': {
        if (event.message.type !== 'text') return; // v1 只處理 text
        const ctx = await resolveContext(event.source, env);

        switch (ctx.kind) {
          case 'customer_group':
            await handleCustomerGroupMessage(event, ctx, env, line);
            return;
          case 'internal_group':
            await handleInternalGroupMessage(event, ctx, env, line);
            return;
          case 'private_admin':
            await handlePrivateAdminMessage(event, ctx, env, line);
            return;
          case 'private_customer':
            await handlePrivateCustomerMessage(event, ctx, env, line);
            return;
          case 'unknown':
            return; // 未綁定的群組 / 沒記錄的私訊：靜默
        }
        return;
      }

      case 'follow':
        await handleFollow(event, env, line);
        return;

      case 'postback':
        await handlePostback(event, env, line);
        return;

      case 'memberJoined':
        await handleMemberJoined(event, env, line);
        return;

      case 'join':
        // bot 被加入群組 → 給該群一段教學文字（要 #註冊管理群 才會生效）
        await handleBotJoin(event, env, line);
        return;

      case 'unfollow':
      case 'leave':
        // 暫時不處理（v1）
        return;
    }
  } catch (err) {
    console.error('handleEvent error', { eventId: event.webhookEventId, err });
    // 不 rethrow — 一個 event 失敗不影響同批次其他 event
  }
}

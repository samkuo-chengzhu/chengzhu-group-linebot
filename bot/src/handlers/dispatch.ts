// 主事件 dispatcher
// 規則見 ARCHITECTURE.md §4 訊息分流
//
// 路由策略：
//   1. 訊息以 `#` 開頭（且非客戶下單觸發 `#單` / `#訂`）→ 嘗試 admin dispatcher
//      - private_customer 永遠不走 admin path
//      - unknown group 只允許 bootstrap 指令 (#註冊管理群 / #綁定客戶群)
//   2. 其他訊息照 source 分流：
//      - customer_group → 客戶喊單 parser
//      - private_customer → 改/取消轉介
//      - internal_group / private_admin 非指令訊息 → 靜默

import { LineClient } from '../line/client';
import type { Env, LineEvent } from '../types';
import { resolveContext } from './context';
import { handleCustomerGroupMessage } from './group';
import { handlePrivateCustomerMessage } from './private';
import { handleFollow } from './follow';
import { handlePostback } from './postback';
import { handleMemberJoined } from './member-joined';
import { handleBotJoin } from './join';
import { dispatchAdminCommand, ensureAdminFromGroup } from '../admin/commands';

const CUSTOMER_TRIGGERS = ['#單', '#訂'];

export async function handleEvent(event: LineEvent, env: Env): Promise<void> {
  const line = new LineClient(env.LINE_CHANNEL_ACCESS_TOKEN);

  try {
    switch (event.type) {
      case 'message':
        await routeMessage(event, env, line);
        return;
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
        await handleBotJoin(event, env, line);
        return;
      case 'unfollow':
      case 'leave':
        return; // v1 不處理
    }
  } catch (err) {
    console.error('handleEvent error', { eventId: event.webhookEventId, err });
  }
}

async function routeMessage(
  event: Extract<LineEvent, { type: 'message' }>,
  env: Env,
  line: LineClient
): Promise<void> {
  if (event.message.type !== 'text') return;

  const ctx = await resolveContext(event.source, env);
  const body = event.message.text.trim();

  const isAdminLike =
    body.startsWith('#') && !CUSTOMER_TRIGGERS.some(t => body.startsWith(t));

  if (isAdminLike) {
    if (ctx.kind === 'private_customer') return; // 客戶不能下 admin 指令

    // 內部群裡的下指令成員自動升為 admin
    if (
      ctx.kind === 'internal_group' &&
      event.source.type === 'group' &&
      event.source.userId
    ) {
      await ensureAdminFromGroup(
        env,
        line,
        ctx.merchantId,
        event.source.groupId,
        event.source.userId
      );
    }

    const merchantId = 'merchantId' in ctx ? ctx.merchantId : undefined;
    await dispatchAdminCommand(
      { event, source: event.source, merchantId },
      env,
      line
    );
    return;
  }

  // 非 admin 指令：依 source 分流
  switch (ctx.kind) {
    case 'customer_group':
      await handleCustomerGroupMessage(event, ctx, env, line);
      return;
    case 'private_customer':
      await handlePrivateCustomerMessage(event, ctx, env, line);
      return;
    case 'internal_group':
    case 'private_admin':
    case 'unknown':
      return; // 非指令的閒聊訊息靜默
  }
}

// memberJoined：新成員加入群組
// v1.1 改變：不再自動把新成員升為 admin
// - 若為內部管理群：發歡迎訊息，提示 owner 用 #授權 加入
// - 若為其他群（如客戶大群）：靜默

import { LineClient, text } from '../line/client';
import type { Env, LineMemberJoinedEvent } from '../types';

export async function handleMemberJoined(
  event: LineMemberJoinedEvent,
  env: Env,
  line: LineClient
): Promise<void> {
  if (event.source.type !== 'group') return;
  const groupId = event.source.groupId;

  const internal = await env.DB.prepare(
    'SELECT merchant_id FROM internal_groups WHERE group_id = ? LIMIT 1'
  ).bind(groupId).first<{ merchant_id: string }>();

  if (!internal) return;

  const names: string[] = [];
  for (const member of event.joined.members) {
    const profile = await line.getGroupMemberProfile(groupId, member.userId);
    names.push(profile?.displayName ?? '新成員');
  }

  await line.reply(event.replyToken, [
    text(
      `👋 歡迎 ${names.join('、')} 加入！\n\n` +
        `如需 admin 權限，請最高管理員（👑）：\n` +
        `1. 在群裡 @ 你\n` +
        `2. 接著打「#授權 @你」\n\n` +
        `授權前執行 admin 指令會被拒絕。`
    ),
  ]);
}

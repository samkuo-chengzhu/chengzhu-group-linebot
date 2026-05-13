// memberJoined：新成員加入群組
// 若此群已註冊為 internal_group → 自動把新成員加入 merchant_admins
// 若為客戶大群 → 不處理（v1）

import { LineClient } from '../line/client';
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

  for (const member of event.joined.members) {
    const profile = await line.getGroupMemberProfile(groupId, member.userId);
    await env.DB.prepare(
      `INSERT OR IGNORE INTO merchant_admins (merchant_id, line_user_id, display_name, added_at)
       VALUES (?, ?, ?, ?)`
    ).bind(
      internal.merchant_id,
      member.userId,
      profile?.displayName ?? null,
      Date.now()
    ).run();
  }
}

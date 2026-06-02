// 判定 event source 的上下文（內部管理群 / 客戶大群 / 私訊 admin / 私訊 customer）
// 規則見 ARCHITECTURE.md §4

import type { Env, LineSource } from '../types';

export type SourceContext =
  | { kind: 'internal_group'; merchantId: string; groupId: string; userId?: string }
  | { kind: 'customer_group'; campaignIds: string[]; merchantId: string; groupId: string; userId?: string }
  | { kind: 'private_admin'; merchantId: string; userId: string }
  | { kind: 'private_customer'; userId: string }
  | { kind: 'unknown' };

export async function resolveContext(source: LineSource, env: Env): Promise<SourceContext> {
  if (source.type === 'user') {
    const admin = await env.DB.prepare(
      'SELECT merchant_id FROM merchant_admins WHERE line_user_id = ? LIMIT 1'
    ).bind(source.userId).first<{ merchant_id: string }>();

    if (admin) {
      return { kind: 'private_admin', merchantId: admin.merchant_id, userId: source.userId };
    }
    return { kind: 'private_customer', userId: source.userId };
  }

  if (source.type === 'group') {
    const internal = await env.DB.prepare(
      'SELECT merchant_id FROM internal_groups WHERE group_id = ? LIMIT 1'
    ).bind(source.groupId).first<{ merchant_id: string }>();

    if (internal) {
      return {
        kind: 'internal_group',
        merchantId: internal.merchant_id,
        groupId: source.groupId,
        userId: source.userId,
      };
    }

    const campaigns = await env.DB.prepare(
      `SELECT id, merchant_id FROM campaigns
       WHERE customer_group_id = ? AND status = 'open'`
    ).bind(source.groupId).all<{ id: string; merchant_id: string }>();

    if (campaigns.results && campaigns.results.length > 0) {
      return {
        kind: 'customer_group',
        campaignIds: campaigns.results.map(r => r.id),
        merchantId: campaigns.results[0]!.merchant_id,
        groupId: source.groupId,
        userId: source.userId,
      };
    }
  }

  return { kind: 'unknown' };
}

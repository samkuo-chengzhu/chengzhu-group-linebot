import type { Env, ParsedOrder } from '../types';

export interface PendingRow {
  line_user_id: string;
  campaign_id: string;
  raw_message: string;
  parsed_items: string; // JSON-encoded ParsedOrder
  created_at: number;
}

export async function savePending(
  env: Env,
  userId: string,
  rawMessage: string,
  parsed: ParsedOrder
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO pending_orders (line_user_id, campaign_id, raw_message, parsed_items, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(line_user_id, campaign_id) DO UPDATE SET
       raw_message = excluded.raw_message,
       parsed_items = excluded.parsed_items,
       created_at = excluded.created_at`
  ).bind(
    userId,
    parsed.campaignId,
    rawMessage,
    JSON.stringify(parsed),
    Date.now()
  ).run();
}

export async function getPendingByUser(env: Env, userId: string): Promise<PendingRow[]> {
  const res = await env.DB.prepare(
    'SELECT * FROM pending_orders WHERE line_user_id = ?'
  ).bind(userId).all<PendingRow>();
  return res.results ?? [];
}

export async function deletePending(env: Env, userId: string, campaignId: string): Promise<void> {
  await env.DB.prepare(
    'DELETE FROM pending_orders WHERE line_user_id = ? AND campaign_id = ?'
  ).bind(userId, campaignId).run();
}

export function decodePending(row: PendingRow): ParsedOrder {
  return JSON.parse(row.parsed_items) as ParsedOrder;
}

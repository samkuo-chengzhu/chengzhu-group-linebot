import type { Env } from '../types';

export type BroadcastType =
  | 'order_confirmed'
  | 'order_cancelled'
  | 'change_request'
  | 'campaign_closed';

export async function enqueue(
  env: Env,
  campaignId: string,
  type: BroadcastType,
  payload: object
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO broadcast_buffer (campaign_id, message_type, payload, created_at)
     VALUES (?, ?, ?, ?)`
  ).bind(campaignId, type, JSON.stringify(payload), Date.now()).run();
}

export interface BufferedRow {
  id: number;
  campaign_id: string;
  message_type: BroadcastType;
  payload: string;
  created_at: number;
}

export async function fetchPending(env: Env): Promise<BufferedRow[]> {
  const res = await env.DB.prepare(
    `SELECT * FROM broadcast_buffer
     WHERE flushed_at IS NULL
     ORDER BY created_at ASC`
  ).all<BufferedRow>();
  return res.results ?? [];
}

export async function markFlushed(env: Env, ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  const placeholders = ids.map(() => '?').join(',');
  await env.DB.prepare(
    `UPDATE broadcast_buffer SET flushed_at = ? WHERE id IN (${placeholders})`
  ).bind(Date.now(), ...ids).run();
}

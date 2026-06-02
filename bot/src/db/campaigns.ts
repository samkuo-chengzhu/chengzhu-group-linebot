import type { Env } from '../types';

export interface CampaignRow {
  id: string;
  merchant_id: string;
  title: string;
  short_name: string;
  status: 'open' | 'closed' | 'shipped';
  customer_group_id: string;
  deadline_at: number;
  bank_account: string | null;
  created_at: number;
  closed_at: number | null;
}

export async function getCampaign(env: Env, id: string): Promise<CampaignRow | null> {
  return env.DB.prepare('SELECT * FROM campaigns WHERE id = ?').bind(id).first<CampaignRow>();
}

export async function listActiveByGroup(env: Env, groupId: string): Promise<CampaignRow[]> {
  const res = await env.DB.prepare(
    `SELECT * FROM campaigns
     WHERE customer_group_id = ? AND status = 'open'
     ORDER BY created_at ASC`
  ).bind(groupId).all<CampaignRow>();
  return res.results ?? [];
}

export async function findByShortName(
  env: Env,
  merchantId: string,
  shortName: string
): Promise<CampaignRow | null> {
  return env.DB.prepare(
    `SELECT * FROM campaigns
     WHERE merchant_id = ? AND short_name = ? AND status = 'open'
     ORDER BY created_at DESC LIMIT 1`
  ).bind(merchantId, shortName).first<CampaignRow>();
}

// 截止：把 campaign 標 closed，同時把該團所有 pending_confirm 訂單作廢
export async function closeCampaignAtomic(env: Env, campaignId: string): Promise<void> {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE campaigns SET status='closed', closed_at=? WHERE id=?`
    ).bind(now, campaignId),
    env.DB.prepare(
      `UPDATE orders SET status='cancelled', cancelled_at=?
       WHERE campaign_id=? AND status='pending_confirm'`
    ).bind(now, campaignId),
  ]);
}

export async function updateDeadline(
  env: Env,
  campaignId: string,
  newDeadlineAt: number
): Promise<void> {
  await env.DB.prepare(
    `UPDATE campaigns SET deadline_at = ? WHERE id = ?`
  ).bind(newDeadlineAt, campaignId).run();
}

export interface CampaignStats {
  total_orders: number;
  total_amount: number;
}

export async function getCampaignStats(env: Env, campaignId: string): Promise<CampaignStats> {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS total_orders, COALESCE(SUM(total_amount), 0) AS total_amount
     FROM orders WHERE campaign_id = ? AND status = 'confirmed'`
  ).bind(campaignId).first<CampaignStats>();
  return row ?? { total_orders: 0, total_amount: 0 };
}

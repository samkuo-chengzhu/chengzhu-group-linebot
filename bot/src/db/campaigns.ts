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

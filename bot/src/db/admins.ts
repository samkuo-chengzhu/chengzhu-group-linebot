// Admin (商家管理員) 操作
// Roles:
//   owner — 最高管理員，可 #授權 / #撤銷 其他管理員
//   admin — 一般管理員，可下日常指令（開團、出貨單、改單 等）

import type { Env } from '../types';

export type AdminRole = 'owner' | 'admin';

export interface AdminCheckResult {
  isAdmin: boolean;
  isOwner: boolean;
}

export interface AdminRow {
  merchant_id: string;
  line_user_id: string;
  display_name: string | null;
  role: AdminRole;
  added_at: number;
}

export async function checkAdmin(
  env: Env,
  merchantId: string | undefined,
  userId: string | undefined
): Promise<AdminCheckResult> {
  if (!merchantId || !userId) return { isAdmin: false, isOwner: false };
  const row = await env.DB.prepare(
    'SELECT role FROM merchant_admins WHERE merchant_id = ? AND line_user_id = ?'
  ).bind(merchantId, userId).first<{ role: AdminRole }>();
  if (!row) return { isAdmin: false, isOwner: false };
  return { isAdmin: true, isOwner: row.role === 'owner' };
}

// merchant 是否已有 owner？（用於 bootstrap：第一個 register 的人 = owner）
export async function hasOwner(env: Env, merchantId: string): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT 1 FROM merchant_admins WHERE merchant_id = ? AND role = 'owner' LIMIT 1`
  ).bind(merchantId).first();
  return row !== null;
}

export async function insertAdmin(
  env: Env,
  merchantId: string,
  userId: string,
  displayName: string | null,
  role: AdminRole
): Promise<void> {
  await env.DB.prepare(
    `INSERT OR IGNORE INTO merchant_admins
       (merchant_id, line_user_id, display_name, role, added_at)
     VALUES (?, ?, ?, ?, ?)`
  ).bind(merchantId, userId, displayName, role, Date.now()).run();
}

// 升級已存在的 admin 為 owner（v1 不開放，預留）
// 撤銷管理員
export async function revokeAdmin(
  env: Env,
  merchantId: string,
  userId: string
): Promise<boolean> {
  // 不允許撤銷 owner（avoid lockout）
  const res = await env.DB.prepare(
    `DELETE FROM merchant_admins
     WHERE merchant_id = ? AND line_user_id = ? AND role != 'owner'`
  ).bind(merchantId, userId).run();
  return (res.meta.changes ?? 0) > 0;
}

export async function listAdmins(env: Env, merchantId: string): Promise<AdminRow[]> {
  const res = await env.DB.prepare(
    `SELECT * FROM merchant_admins WHERE merchant_id = ? ORDER BY added_at ASC`
  ).bind(merchantId).all<AdminRow>();
  return res.results ?? [];
}

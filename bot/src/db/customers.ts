import type { Env } from '../types';

export interface CustomerRow {
  line_user_id: string;
  merchant_id: string;
  display_name: string | null;
  is_friend: number;
  phone: string | null;
  address: string | null;
  first_seen_at: number;
}

export async function getCustomer(env: Env, userId: string): Promise<CustomerRow | null> {
  return env.DB.prepare(
    'SELECT * FROM customers WHERE line_user_id = ? LIMIT 1'
  ).bind(userId).first<CustomerRow>();
}

// 從喊單時建立 customer（這時還不知道 is_friend，預設 0）
export async function upsertCustomerFromGroup(
  env: Env,
  userId: string,
  merchantId: string,
  displayName: string | null
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO customers (line_user_id, merchant_id, display_name, is_friend, first_seen_at)
     VALUES (?, ?, ?, 0, ?)
     ON CONFLICT(line_user_id) DO UPDATE SET
       display_name = COALESCE(excluded.display_name, customers.display_name)`
  ).bind(userId, merchantId, displayName, Date.now()).run();
}

// follow event 時呼叫：標記為已加好友
export async function markFriend(
  env: Env,
  userId: string,
  merchantId: string,
  displayName: string | null
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO customers (line_user_id, merchant_id, display_name, is_friend, first_seen_at)
     VALUES (?, ?, ?, 1, ?)
     ON CONFLICT(line_user_id) DO UPDATE SET
       is_friend = 1,
       display_name = COALESCE(excluded.display_name, customers.display_name)`
  ).bind(userId, merchantId, displayName, Date.now()).run();
}

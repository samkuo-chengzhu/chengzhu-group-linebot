import type { Env, ParsedOrder } from '../types';
import { newOrderId } from '../utils/id';

export type OrderStatus = 'pending_confirm' | 'confirmed' | 'cancelled' | 'shipped';
export type PaymentMethod = 'transfer' | 'cod';

export interface OrderRow {
  id: string;
  campaign_id: string;
  customer_line_user_id: string;
  status: OrderStatus;
  payment_method: PaymentMethod;
  total_amount: number;
  raw_message: string | null;
  note: string | null;
  created_at: number;
  confirmed_at: number | null;
  cancelled_at: number | null;
  shipped_at: number | null;
}

export async function createOrder(
  env: Env,
  args: {
    customerUserId: string;
    parsed: ParsedOrder;
    rawMessage: string;
    paymentMethod?: PaymentMethod;
  }
): Promise<string> {
  const orderId = newOrderId();
  const now = Date.now();
  const payment = args.paymentMethod ?? 'transfer';

  // D1 batch：一次 transaction 寫 orders + order_items
  const statements = [
    env.DB.prepare(
      `INSERT INTO orders
        (id, campaign_id, customer_line_user_id, status, payment_method, total_amount, raw_message, created_at)
       VALUES (?, ?, ?, 'pending_confirm', ?, ?, ?, ?)`
    ).bind(
      orderId,
      args.parsed.campaignId,
      args.customerUserId,
      payment,
      args.parsed.totalAmount,
      args.rawMessage,
      now
    ),
    ...args.parsed.items.map(item =>
      env.DB.prepare(
        `INSERT INTO order_items (order_id, product_id, quantity, subtotal)
         VALUES (?, ?, ?, ?)`
      ).bind(orderId, item.productId, item.quantity, item.subtotal)
    ),
  ];

  await env.DB.batch(statements);
  return orderId;
}

export async function getOrder(env: Env, orderId: string): Promise<OrderRow | null> {
  return env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(orderId).first<OrderRow>();
}

export async function confirmOrder(env: Env, orderId: string): Promise<boolean> {
  const res = await env.DB.prepare(
    `UPDATE orders SET status='confirmed', confirmed_at=?
     WHERE id=? AND status='pending_confirm'`
  ).bind(Date.now(), orderId).run();
  return (res.meta.changes ?? 0) > 0;
}

export async function cancelOrder(env: Env, orderId: string): Promise<boolean> {
  const res = await env.DB.prepare(
    `UPDATE orders SET status='cancelled', cancelled_at=?
     WHERE id=? AND status IN ('pending_confirm', 'confirmed')`
  ).bind(Date.now(), orderId).run();
  return (res.meta.changes ?? 0) > 0;
}

export interface OrderItemRow {
  product_id: string;
  quantity: number;
  subtotal: number;
  product_code: string;
  product_name: string;
}

export async function getOrderItems(env: Env, orderId: string): Promise<OrderItemRow[]> {
  const res = await env.DB.prepare(
    `SELECT oi.product_id, oi.quantity, oi.subtotal, p.code AS product_code, p.name AS product_name
     FROM order_items oi
     JOIN products p ON p.id = oi.product_id
     WHERE oi.order_id = ?`
  ).bind(orderId).all<OrderItemRow>();
  return res.results ?? [];
}

// 用後綴（後 4 字元，from shortDisplayId）找訂單
// 例：suffix='A7K2' → WHERE LOWER(id) LIKE '%-a7k2'
// 撈最近 2 筆判斷是否歧義
export async function findOrdersBySuffix(env: Env, suffix: string): Promise<OrderRow[]> {
  const pattern = `%-${suffix.toLowerCase()}`;
  const res = await env.DB.prepare(
    `SELECT * FROM orders WHERE LOWER(id) LIKE ? ORDER BY created_at DESC LIMIT 2`
  ).bind(pattern).all<OrderRow>();
  return res.results ?? [];
}

// 改單：刪掉舊 items + 寫入新 items + 更新 total_amount，atomic
export async function replaceOrderItems(
  env: Env,
  orderId: string,
  newItems: Array<{ productId: string; quantity: number; subtotal: number }>,
  newTotalAmount: number
): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM order_items WHERE order_id = ?').bind(orderId),
    ...newItems.map(item =>
      env.DB.prepare(
        `INSERT INTO order_items (order_id, product_id, quantity, subtotal)
         VALUES (?, ?, ?, ?)`
      ).bind(orderId, item.productId, item.quantity, item.subtotal)
    ),
    env.DB.prepare(
      `UPDATE orders SET total_amount = ? WHERE id = ?`
    ).bind(newTotalAmount, orderId),
  ]);
}

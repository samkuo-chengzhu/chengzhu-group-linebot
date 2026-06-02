// 出貨單 CSV 產生器
// 一個 order_item 一列，方便阿慶在 Excel/Sheets 看出貨明細。
// 欄位見 ARCHITECTURE.md §7-H。

import type { Env } from '../types';
import { shortDisplayId } from '../utils/id';
import { formatTw } from '../utils/time';

interface RowResult {
  order_id: string;
  status: string;
  payment_method: string;
  total_amount: number;
  created_at: number;
  note: string | null;
  display_name: string | null;
  phone: string | null;
  address: string | null;
  product_code: string;
  product_name: string;
  unit: string | null;
  quantity: number;
  subtotal: number;
}

interface CampaignMeta {
  id: string;
  short_name: string;
}

export interface CsvExportResult {
  filename: string;
  body: string;
}

export async function buildShipmentCsv(
  env: Env,
  campaignId: string
): Promise<CsvExportResult | null> {
  const campaign = await env.DB.prepare(
    'SELECT id, short_name FROM campaigns WHERE id = ?'
  ).bind(campaignId).first<CampaignMeta>();
  if (!campaign) return null;

  const res = await env.DB.prepare(
    `SELECT
        o.id          AS order_id,
        o.status      AS status,
        o.payment_method,
        o.total_amount,
        o.created_at,
        o.note,
        cust.display_name,
        cust.phone,
        cust.address,
        p.code        AS product_code,
        p.name        AS product_name,
        p.unit        AS unit,
        oi.quantity,
        oi.subtotal
     FROM orders o
     JOIN customers   cust ON cust.line_user_id = o.customer_line_user_id
     JOIN order_items oi   ON oi.order_id = o.id
     JOIN products    p    ON p.id = oi.product_id
     WHERE o.campaign_id = ?
       AND o.status IN ('confirmed', 'shipped')
     ORDER BY o.created_at ASC, p.code ASC`
  ).bind(campaignId).all<RowResult>();

  const headers = [
    '訂單編號',
    '下單時間',
    '客戶',
    '電話',
    '地址',
    '商品代號',
    '商品名稱',
    '數量',
    '單位',
    '小計',
    '訂單總額',
    '付款方式',
    '狀態',
    '備註',
  ];
  const lines = [headers.join(',')];

  for (const r of res.results ?? []) {
    lines.push(
      [
        shortDisplayId(r.order_id),
        formatTw(r.created_at),
        escapeCSV(r.display_name ?? ''),
        escapeCSV(r.phone ?? ''),
        escapeCSV(r.address ?? ''),
        escapeCSV(r.product_code),
        escapeCSV(r.product_name),
        String(r.quantity),
        escapeCSV(r.unit ?? ''),
        String(r.subtotal),
        String(r.total_amount),
        paymentLabel(r.payment_method),
        statusLabel(r.status),
        escapeCSV(r.note ?? ''),
      ].join(',')
    );
  }

  // UTF-8 BOM + CRLF：Excel 開中文 CSV 不亂碼
  const body = '﻿' + lines.join('\r\n') + '\r\n';
  const ts = formatTw(Date.now()).replace(/[\/ :]/g, '');
  const filename = `${campaign.short_name}_出貨單_${ts}.csv`;

  return { filename, body };
}

function escapeCSV(s: string): string {
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function paymentLabel(method: string): string {
  switch (method) {
    case 'transfer':
      return '匯款';
    case 'cod':
      return '貨到付款';
    default:
      return method;
  }
}

function statusLabel(status: string): string {
  switch (status) {
    case 'confirmed':
      return '已確認';
    case 'shipped':
      return '已出貨';
    case 'pending_confirm':
      return '待確認';
    case 'cancelled':
      return '已取消';
    default:
      return status;
  }
}

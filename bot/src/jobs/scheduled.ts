// Cron Trigger jobs (每分鐘一次)
//   1. closeOverdueCampaigns - 把截止時間已到的 campaign 標 closed
//      + 該團 pending 訂單作廢 + 寫 campaign_closed broadcast
//   2. flushBroadcasts - 把 broadcast_buffer 累積的訊息 batch push 到內部群
//      Flush 條件：最舊 row 已 5 分鐘前 OR 累積 >= 5 筆
//
// 兩個 job 互相獨立，一個失敗不影響另一個。

import { LineClient, text } from '../line/client';
import type { Env } from '../types';
import { closeCampaignAtomic } from '../db/campaigns';
import { enqueue, fetchPending, markFlushed, type BufferedRow } from '../db/broadcast';
import { shortDisplayId } from '../utils/id';

const FLUSH_AGE_MS = 30 * 60 * 1000;
const FLUSH_COUNT = 5;

export async function runScheduledJobs(env: Env): Promise<void> {
  const line = new LineClient(env.LINE_CHANNEL_ACCESS_TOKEN);
  await Promise.allSettled([
    closeOverdueCampaigns(env).catch(err => console.error('[scheduled] close error', err)),
    flushBroadcasts(env, line).catch(err => console.error('[scheduled] flush error', err)),
  ]);
}

// ─────────────────────────────────────────────────────────

async function closeOverdueCampaigns(env: Env): Promise<void> {
  const now = Date.now();
  const overdue = await env.DB.prepare(
    `SELECT id, short_name FROM campaigns
     WHERE status = 'open' AND deadline_at <= ?`
  ).bind(now).all<{ id: string; short_name: string }>();

  for (const c of overdue.results ?? []) {
    await closeCampaignAtomic(env, c.id);
    await enqueue(env, c.id, 'campaign_closed', {
      shortName: c.short_name,
      campaignId: c.id,
      byAdmin: false,
    });
  }
}

// ─────────────────────────────────────────────────────────

async function flushBroadcasts(env: Env, line: LineClient): Promise<void> {
  const buffered = await fetchPending(env);
  if (buffered.length === 0) return;

  const oldest = buffered[0]!;
  const ageMs = Date.now() - oldest.created_at;
  const shouldFlush = ageMs >= FLUSH_AGE_MS || buffered.length >= FLUSH_COUNT;
  if (!shouldFlush) return;

  // 分組：campaign -> rows
  const byCampaign = new Map<string, BufferedRow[]>();
  for (const row of buffered) {
    const arr = byCampaign.get(row.campaign_id) ?? [];
    arr.push(row);
    byCampaign.set(row.campaign_id, arr);
  }

  // 找每場 campaign 的 short_name + merchant_id
  const campaignIds = Array.from(byCampaign.keys());
  const phs = campaignIds.map(() => '?').join(',');
  const campMetaRes = await env.DB.prepare(
    `SELECT id, short_name, merchant_id FROM campaigns WHERE id IN (${phs})`
  )
    .bind(...campaignIds)
    .all<{ id: string; short_name: string; merchant_id: string }>();

  interface CampMeta {
    shortName: string;
    merchantId: string;
  }
  const campMeta = new Map<string, CampMeta>();
  for (const c of campMetaRes.results ?? []) {
    campMeta.set(c.id, { shortName: c.short_name, merchantId: c.merchant_id });
  }

  // 拿到所有相關用戶的 display_name
  const userIds = new Set<string>();
  for (const row of buffered) {
    const payload = safeParse(row.payload);
    if (payload && typeof payload.userId === 'string') userIds.add(payload.userId);
  }
  const nameMap = await loadDisplayNames(env, Array.from(userIds));

  // 分組：merchant -> [{ campaignId, shortName, rows }]
  interface MerchantBucket {
    shortName: string;
    campaignId: string;
    rows: BufferedRow[];
  }
  const byMerchant = new Map<string, MerchantBucket[]>();
  for (const [campId, rows] of byCampaign) {
    const meta = campMeta.get(campId);
    if (!meta) continue;
    const arr = byMerchant.get(meta.merchantId) ?? [];
    arr.push({ shortName: meta.shortName, campaignId: campId, rows });
    byMerchant.set(meta.merchantId, arr);
  }

  const flushedIds: number[] = [];

  for (const [merchantId, buckets] of byMerchant) {
    const igRes = await env.DB.prepare(
      `SELECT group_id FROM internal_groups WHERE merchant_id = ?`
    ).bind(merchantId).all<{ group_id: string }>();
    const internalGroupIds = (igRes.results ?? []).map(r => r.group_id);
    if (internalGroupIds.length === 0) continue; // 商家沒設 internal group，跳過

    const message = formatBroadcastMessage(buckets, nameMap);

    for (const gid of internalGroupIds) {
      try {
        await line.push(gid, [text(message)]);
      } catch (err) {
        console.error('[scheduled] push failed', { gid, err });
        // 推送失敗就不標 flushed，下次重試
        return;
      }
    }

    for (const b of buckets) flushedIds.push(...b.rows.map(r => r.id));
  }

  if (flushedIds.length > 0) {
    await markFlushed(env, flushedIds);
  }
}

// ─────────────────────────────────────────────────────────

interface FormatBucket {
  shortName: string;
  rows: BufferedRow[];
}

function formatBroadcastMessage(
  buckets: FormatBucket[],
  nameMap: Map<string, string>
): string {
  const out: string[] = ['━━━ 訂單通知 ━━━'];
  for (const b of buckets) {
    out.push('');
    out.push(`📦 ${b.shortName}團`);
    for (const row of b.rows) {
      out.push('  ' + formatRow(row, nameMap));
    }
  }
  out.push('');
  out.push('━━━━━━━━━━━━━━━');
  return out.join('\n');
}

function formatRow(row: BufferedRow, nameMap: Map<string, string>): string {
  const payload = safeParse(row.payload) ?? {};
  const name = typeof payload.userId === 'string' ? nameMap.get(payload.userId) ?? '客戶' : '客戶';
  const orderId = typeof payload.orderId === 'string' ? payload.orderId : '';
  const short = orderId ? `#${shortDisplayId(orderId)}` : '';

  switch (row.message_type) {
    case 'order_confirmed': {
      const items = Array.isArray(payload.items) ? payload.items : [];
      const itemStr = items
        .map((i: { productName?: string; productCode?: string; quantity?: number }) =>
          `${i.productName ?? i.productCode ?? '商品'}×${i.quantity ?? '?'}`
        )
        .join(' + ');
      const tag = payload.edited ? '✏️' : '✅';
      const total = typeof payload.totalAmount === 'number' ? ` ($${payload.totalAmount})` : '';
      return `${tag} ${name} ${itemStr} ${short}${total}`.trim();
    }
    case 'order_cancelled': {
      const by = payload.byAdmin ? '(admin)' : '';
      return `❌ ${name} 取消 ${short} ${by}`.trim();
    }
    case 'change_request': {
      const txt = typeof payload.rawText === 'string' ? payload.rawText : '';
      return `⚠️ ${name} 請求改/取消：「${txt}」`;
    }
    case 'campaign_closed':
      return `🏁 團已截止 ${payload.byAdmin ? '(admin)' : '(時間到)'}`;
    default:
      return `❓ 未知通知`;
  }
}

async function loadDisplayNames(env: Env, userIds: string[]): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  if (userIds.length === 0) return m;
  const phs = userIds.map(() => '?').join(',');
  const res = await env.DB.prepare(
    `SELECT line_user_id, display_name FROM customers WHERE line_user_id IN (${phs})`
  )
    .bind(...userIds)
    .all<{ line_user_id: string; display_name: string | null }>();
  for (const r of res.results ?? []) {
    if (r.display_name) m.set(r.line_user_id, r.display_name);
  }
  return m;
}

function safeParse(s: string): Record<string, unknown> | null {
  try {
    return JSON.parse(s) as Record<string, unknown>;
  } catch {
    return null;
  }
}

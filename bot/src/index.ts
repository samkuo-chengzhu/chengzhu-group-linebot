// Worker entry point
// Routes:
//   GET  /              → 健康檢查
//   POST /line/webhook  → LINE webhook 接收
//   GET  /export/:token → CSV 出貨單下載（簽章保護，v1 stub）
//
// Scheduled handler:
//   每分鐘觸發：截止檢查 + broadcast_buffer flush

import { Hono } from 'hono';
import { verifyLineSignature } from './line/signature';
import { handleEvent } from './handlers/dispatch';
import { runScheduledJobs } from './jobs/scheduled';
import { verifyExportToken } from './utils/sign';
import { buildShipmentCsv } from './jobs/export-csv';
import type { Env, LineWebhookBody } from './types';

const app = new Hono<{ Bindings: Env }>();

app.get('/', (c) => c.text('chengzhu-linebot OK'));

app.post('/line/webhook', async (c) => {
  const signature = c.req.header('x-line-signature') ?? '';
  const rawBody = await c.req.text();

  const valid = await verifyLineSignature(rawBody, signature, c.env.LINE_CHANNEL_SECRET);
  if (!valid) {
    return c.text('Bad signature', 401);
  }

  let body: LineWebhookBody;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return c.text('Bad JSON', 400);
  }

  // 並行處理 events，但任一失敗不影響其他
  await Promise.all(
    body.events.map(event => handleEvent(event, c.env))
  );

  return c.text('OK', 200);
});

// 出貨單下載：admin 透過 #出貨單 拿到簽章 URL，這裡驗證並回 CSV
app.get('/export/:filename', async (c) => {
  const filename = c.req.param('filename');
  const m = filename.match(/^(.+)\.csv$/);
  if (!m) return c.text('Not found', 404);

  const verified = await verifyExportToken(m[1]!, c.env.EXPORT_SIGNING_SECRET);
  if (!verified) return c.text('Invalid or expired token', 403);

  const result = await buildShipmentCsv(c.env, verified.campaignId);
  if (!result) return c.text('Campaign not found', 404);

  return new Response(result.body, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`,
      'Cache-Control': 'no-store',
    },
  });
});

export default {
  fetch: app.fetch,

  // Cron: 每分鐘觸發
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    // ctx.waitUntil 讓 job 即使超過 scheduled handler return 後也能跑完
    ctx.waitUntil(runScheduledJobs(env));
  },
};

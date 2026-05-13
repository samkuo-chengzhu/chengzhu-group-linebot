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

app.get('/export/:token', (c) => {
  // TODO: 驗證 token 簽章（HMAC with EXPORT_SIGNING_SECRET）+ 過期檢查
  // → 撈 campaign 訂單 → 產生 CSV
  return c.text('export stub', 501);
});

export default {
  fetch: app.fetch,

  // Cron: 每分鐘掃截止 + broadcast flush
  async scheduled(_event: ScheduledController, _env: Env, _ctx: ExecutionContext): Promise<void> {
    // TODO:
    // 1. UPDATE campaigns SET status='closed', closed_at=NOW
    //    WHERE status='open' AND deadline_at < now() → 同時把該 campaign pending_confirm 訂單作廢
    // 2. 撈 broadcast_buffer where flushed_at IS NULL
    //    依 campaign 分組，合併成 1 條 push 訊息到該 merchant 的內部群
    //    成功後標記 flushed_at
    console.log('scheduled tick');
  },
};

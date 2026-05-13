// 客戶大群訊息處理：解析 #單，發確認卡（或群組 @ 提示加好友）
// 流程見 ARCHITECTURE.md §7-C

import { LineClient, text } from '../line/client';
import { hasTrigger, parseOrder, type ProductCatalog } from '../line/parser';
import type { Env, LineMessageEvent } from '../types';
import type { SourceContext } from './context';

export async function handleCustomerGroupMessage(
  event: LineMessageEvent,
  ctx: Extract<SourceContext, { kind: 'customer_group' }>,
  env: Env,
  line: LineClient
): Promise<void> {
  if (event.message.type !== 'text') return;
  const textBody = event.message.text;

  if (!hasTrigger(textBody)) return; // 非 #單 / #訂 → 靜默
  if (!ctx.userId) return; // 群組訊息應該帶 userId（除了 bot 自己），保險

  // 載入該群所有 active campaigns 的商品 catalog
  const catalog = await loadCatalog(env, ctx.campaignIds);

  const result = parseOrder(textBody, catalog);
  if (!result.ok) {
    if (result.reason === 'no_match' || result.reason === 'invalid_quantity') {
      // 群組 @ 提示（mention 需要 LINE userId mention object，v1 先用文字）
      await line.reply(event.replyToken, [
        text('沒看懂這筆，請打「#單 代號+數量」，例如 #單 A+2'),
      ]);
    }
    return;
  }

  // TODO: 接下來的流程
  // 1. customers 表 upsert（is_friend 從 LINE getProfile 沒法判定，要靠 follow event 維護）
  // 2. 查 customer.is_friend
  //    - 0：寫入 pending_orders，群組 reply「請先加好友 @ url」
  //    - 1：建立 order (pending_confirm) + push 確認卡到私訊
  console.log('parsed order', JSON.stringify(result.order));

  await line.reply(event.replyToken, [
    text(`收到訂單草稿，共 ${result.order.items.length} 項，總額 ${result.order.totalAmount} 元（v1 待接 DB 完整邏輯）`),
  ]);
}

async function loadCatalog(env: Env, campaignIds: string[]): Promise<ProductCatalog[]> {
  if (campaignIds.length === 0) return [];
  const placeholders = campaignIds.map(() => '?').join(',');
  const stmt = env.DB.prepare(
    `SELECT id as productId, campaign_id as campaignId, code, name, price, unit
     FROM products WHERE campaign_id IN (${placeholders})`
  ).bind(...campaignIds);
  const rows = await stmt.all<ProductCatalog>();
  return rows.results ?? [];
}

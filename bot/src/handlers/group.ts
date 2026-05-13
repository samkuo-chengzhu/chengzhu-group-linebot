// 客戶大群訊息處理：解析 #單，建單，發確認卡（或群組提示加好友）
// 流程見 ARCHITECTURE.md §7-C

import { LineClient, text } from '../line/client';
import { hasTrigger, parseOrder, type ProductCatalog } from '../line/parser';
import type { Env, LineMessageEvent } from '../types';
import type { SourceContext } from './context';
import { upsertCustomerFromGroup, getCustomer } from '../db/customers';
import { createOrder } from '../db/orders';
import { savePending } from '../db/pending';
import { getCampaign } from '../db/campaigns';
import { buildConfirmCard } from '../messages/confirm-card';
import { buildAddFriendCard } from '../messages/add-friend-card';

export async function handleCustomerGroupMessage(
  event: LineMessageEvent,
  ctx: Extract<SourceContext, { kind: 'customer_group' }>,
  env: Env,
  line: LineClient
): Promise<void> {
  if (event.message.type !== 'text') return;
  const textBody = event.message.text;

  if (!hasTrigger(textBody)) return;
  if (!ctx.userId) return;

  const catalog = await loadCatalog(env, ctx.campaignIds);
  const result = parseOrder(textBody, catalog);

  if (!result.ok) {
    if (result.reason === 'no_match' || result.reason === 'invalid_quantity') {
      const callerProfile = await line.getGroupMemberProfile(ctx.groupId, ctx.userId);
      const callerName = callerProfile?.displayName ?? '您';
      const examples = pickOrderExamples(catalog);
      const exampleLines = [
        examples.codeExample && `  #單 ${examples.codeExample}     ← 用代號`,
        examples.nameExample && `  #單 ${examples.nameExample}    ← 用商品名也可以`,
      ].filter(Boolean).join('\n');

      const userMessage = textBody.length > 30 ? textBody.slice(0, 30) + '…' : textBody;
      await line.reply(event.replyToken, [
        text(
          `${callerName} 沒看懂您剛打的「${userMessage}」😅\n\n` +
          `下單請打：\n${exampleLines}\n\n` +
          `多項一起下單：#單 A+2 B+1`
        ),
      ]);
    }
    return;
  }

  const profile = await line.getGroupMemberProfile(ctx.groupId, ctx.userId);
  const displayName = profile?.displayName ?? null;

  await upsertCustomerFromGroup(env, ctx.userId, ctx.merchantId, displayName);

  const campaign = await getCampaign(env, result.order.campaignId);
  if (!campaign) return; // 防呆：catalog 查到但 campaign 不見了

  const customer = await getCustomer(env, ctx.userId);
  const isFriend = customer?.is_friend === 1;

  if (isFriend) {
    const orderId = await createOrder(env, {
      customerUserId: ctx.userId,
      parsed: result.order,
      rawMessage: textBody,
    });
    const card = buildConfirmCard({
      orderId,
      campaignTitle: campaign.title,
      parsed: result.order,
      bankAccount: campaign.bank_account,
    });

    await line.push(ctx.userId, [card]);
    await line.reply(event.replyToken, [
      text(`${displayName ?? '您'}：訂單已私訊您確認卡 ✅`),
    ]);
  } else {
    await savePending(env, ctx.userId, textBody, result.order);
    await line.reply(event.replyToken, [
      text(`${displayName ?? '您好'} 第一次下單請先加我好友，我會自動把訂單確認卡傳給您 🍊`),
      buildAddFriendCard({
        displayName,
        addFriendUrl: env.LINE_ADD_FRIEND_URL,
        qrUrl: env.LINE_QR_URL,
      }),
    ]);
  }
}

async function loadCatalog(env: Env, campaignIds: string[]): Promise<ProductCatalog[]> {
  if (campaignIds.length === 0) return [];
  const placeholders = campaignIds.map(() => '?').join(',');
  const rows = await env.DB.prepare(
    `SELECT id AS productId, campaign_id AS campaignId, code, name, price, unit
     FROM products WHERE campaign_id IN (${placeholders})`
  ).bind(...campaignIds).all<ProductCatalog>();
  return rows.results ?? [];
}

// 從 catalog 動態生範例文字 — 用第一個 active campaign 的第一個商品
// 若 catalog 空（理論不該發生，因為走到這 hasTrigger 已 true 表示有 active campaign），fallback 到字面範例
function pickOrderExamples(catalog: ProductCatalog[]): {
  codeExample: string;
  nameExample: string;
} {
  const first = catalog[0];
  if (!first) return { codeExample: 'A+2', nameExample: '商品名+2' };
  // 名稱只取前 4 字（中文長名太佔字數）
  const shortName = first.name.length > 4 ? first.name.slice(0, 4) : first.name;
  return {
    codeExample: `${first.code}+2`,
    nameExample: `${shortName}+2`,
  };
}

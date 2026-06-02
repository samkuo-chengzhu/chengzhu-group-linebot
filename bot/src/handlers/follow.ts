// 客戶加 bot 好友 → 標記 is_friend，把暫存的 pending_orders 轉成正式訂單 + 發確認卡

import { LineClient, type LineMessage, text } from '../line/client';
import type { Env, LineFollowEvent } from '../types';
import { markFriend } from '../db/customers';
import { getPendingByUser, deletePending, decodePending } from '../db/pending';
import { createOrder } from '../db/orders';
import { getCampaign } from '../db/campaigns';
import { buildConfirmCard } from '../messages/confirm-card';

export async function handleFollow(
  event: LineFollowEvent,
  env: Env,
  line: LineClient
): Promise<void> {
  if (event.source.type !== 'user') return;
  const userId = event.source.userId;

  const profile = await line.getProfile(userId);
  const displayName = profile?.displayName ?? null;

  // v1 寫死 'qing'。v2 要從 pending_orders 反查或從多 merchant 設定推導
  await markFriend(env, userId, 'qing', displayName);

  const pending = await getPendingByUser(env, userId);
  if (pending.length === 0) {
    await line.reply(event.replyToken, [
      text(
        `您好 ${displayName ?? ''} 🍊 感謝加入！\n` +
        `下次在群組看到開團，打「#單 代號+數量」即可下單，我會私訊您確認卡。`
      ),
    ]);
    return;
  }

  const cards: LineMessage[] = [];
  for (const p of pending) {
    const parsed = decodePending(p);
    const campaign = await getCampaign(env, p.campaign_id);

    // 該團已不在 → 丟掉
    if (!campaign || campaign.status !== 'open') {
      await deletePending(env, userId, p.campaign_id);
      continue;
    }

    const orderId = await createOrder(env, {
      customerUserId: userId,
      parsed,
      rawMessage: p.raw_message,
    });

    cards.push(
      buildConfirmCard({
        orderId,
        campaignTitle: campaign.title,
        parsed,
        bankAccount: campaign.bank_account,
      })
    );

    await deletePending(env, userId, p.campaign_id);
  }

  if (cards.length === 0) {
    await line.reply(event.replyToken, [
      text(
        `您好 ${displayName ?? ''} 🍊 感謝加入！\n` +
        `您剛剛的訂單因為團已截止無法成立，下次可以直接「#單 代號+數量」下單。`
      ),
    ]);
    return;
  }

  // Reply 最多 5 則：1 句問候 + 最多 4 張卡片
  const intro = text(
    `您好 ${displayName ?? ''} 🍊\n您在群組的訂單已整理好，請按下方「確認」完成下單：`
  );
  await line.reply(event.replyToken, [intro, ...cards.slice(0, 4)]);
  if (cards.length > 4) {
    await line.push(userId, cards.slice(4));
  }
}

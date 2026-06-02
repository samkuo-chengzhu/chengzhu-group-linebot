// 環境綁定（wrangler.toml + secrets）
export interface Env {
  DB: D1Database;
  LINE_CHANNEL_ACCESS_TOKEN: string;
  LINE_CHANNEL_SECRET: string;
  EXPORT_SIGNING_SECRET: string;
  // 加好友連結 (LINE Official Account 的 lin.ee/... 短網址)
  LINE_ADD_FRIEND_URL: string;
  // 加好友 QR PNG 公開網址 (可選；若提供，加好友卡會嵌入 hero image)
  LINE_QR_URL?: string;
  // 對外網址，用於組出貨單下載連結。例：https://bot.chengzhu.co
  PUBLIC_BASE_URL: string;
}

// LINE webhook payload（只列我們會用到的欄位，省得帶滿）
export interface LineWebhookBody {
  destination: string;
  events: LineEvent[];
}

export type LineEvent =
  | LineMessageEvent
  | LineFollowEvent
  | LineUnfollowEvent
  | LineJoinEvent
  | LineLeaveEvent
  | LineMemberJoinedEvent
  | LinePostbackEvent;

interface LineEventBase {
  timestamp: number;
  webhookEventId: string;
  source: LineSource;
  replyToken?: string;
  mode: string;
}

export type LineSource =
  | { type: 'user'; userId: string }
  | { type: 'group'; groupId: string; userId?: string }
  | { type: 'room'; roomId: string; userId?: string };

export interface LineMessageEvent extends LineEventBase {
  type: 'message';
  replyToken: string;
  message: LineMessage;
}

export type LineMessage =
  | { type: 'text'; id: string; text: string; mention?: LineMention }
  | { type: 'image'; id: string }
  | { type: 'sticker'; id: string }
  | { type: 'audio'; id: string }
  | { type: 'file'; id: string };

// LINE 群組 @mention 結構
// userId 在 type='all'（@所有人）時不存在
export interface LineMention {
  mentionees: Array<{
    index: number;
    length: number;
    userId?: string;
    type?: 'user' | 'all';
  }>;
}

export interface LineFollowEvent extends LineEventBase {
  type: 'follow';
  replyToken: string;
}

export interface LineUnfollowEvent extends LineEventBase {
  type: 'unfollow';
}

export interface LineJoinEvent extends LineEventBase {
  type: 'join';
  replyToken: string;
}

export interface LineLeaveEvent extends LineEventBase {
  type: 'leave';
}

export interface LineMemberJoinedEvent extends LineEventBase {
  type: 'memberJoined';
  replyToken: string;
  joined: { members: Array<{ type: 'user'; userId: string }> };
}

export interface LinePostbackEvent extends LineEventBase {
  type: 'postback';
  replyToken: string;
  postback: { data: string; params?: Record<string, string> };
}

// 內部 domain types

export interface ParsedOrderItem {
  productId: string;
  productCode: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

export interface ParsedOrder {
  campaignId: string;
  items: ParsedOrderItem[];
  totalAmount: number;
}

export type ParseResult =
  | { ok: true; order: ParsedOrder }
  | { ok: false; reason: 'no_trigger' | 'no_active_campaign' | 'no_match' | 'invalid_quantity' };

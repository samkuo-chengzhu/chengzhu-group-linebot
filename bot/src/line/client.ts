// LINE Messaging API client（reply / push / multicast）
// docs: https://developers.line.biz/en/reference/messaging-api/

const LINE_API = 'https://api.line.me/v2/bot';

export class LineClient {
  constructor(private accessToken: string) {}

  // Reply API：免費，限 webhook 回應後 60 秒內用一次 reply token
  async reply(replyToken: string, messages: LineMessage[]): Promise<Response> {
    return this.post('/message/reply', { replyToken, messages });
  }

  // Push API：主動發訊息給已加好友的 user 或已加入的 group。有月免費配額。
  async push(to: string, messages: LineMessage[]): Promise<Response> {
    return this.post('/message/push', { to, messages });
  }

  // 取得 user profile (display name 等)
  async getProfile(userId: string): Promise<LineUserProfile | null> {
    const res = await fetch(`${LINE_API}/profile/${userId}`, {
      headers: { Authorization: `Bearer ${this.accessToken}` },
    });
    if (!res.ok) return null;
    return res.json();
  }

  // 取得群組中某成員 profile（要 bot 在該群組才能查）
  async getGroupMemberProfile(groupId: string, userId: string): Promise<LineUserProfile | null> {
    const res = await fetch(`${LINE_API}/group/${groupId}/member/${userId}`, {
      headers: { Authorization: `Bearer ${this.accessToken}` },
    });
    if (!res.ok) return null;
    return res.json();
  }

  // 取得群組所有成員 ID（要 bot 是群組成員 + verified account）
  async getGroupMemberIds(groupId: string): Promise<string[]> {
    const ids: string[] = [];
    let start: string | undefined;
    do {
      const url =
        `${LINE_API}/group/${groupId}/members/ids` +
        (start ? `?start=${start}` : '');
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${this.accessToken}` },
      });
      if (!res.ok) break;
      const data: { memberIds: string[]; next?: string } = await res.json();
      ids.push(...data.memberIds);
      start = data.next;
    } while (start);
    return ids;
  }

  private async post(path: string, body: unknown): Promise<Response> {
    return fetch(`${LINE_API}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  }
}

export interface LineUserProfile {
  userId: string;
  displayName: string;
  pictureUrl?: string;
  language?: string;
}

// LINE message types (簡化版，只列我們會用到的)
export type LineMessage =
  | TextMessage
  | FlexMessage
  | StickerMessage;

export interface TextMessage {
  type: 'text';
  text: string;
  quickReply?: QuickReply;
}

export interface FlexMessage {
  type: 'flex';
  altText: string;
  contents: object;  // Flex container JSON
}

export interface StickerMessage {
  type: 'sticker';
  packageId: string;
  stickerId: string;
}

export interface QuickReply {
  items: Array<{
    type: 'action';
    action:
      | { type: 'message'; label: string; text: string }
      | { type: 'postback'; label: string; data: string };
  }>;
}

// 訊息建構 helpers

export function text(s: string): TextMessage {
  return { type: 'text', text: s };
}

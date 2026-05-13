// 加好友引導卡（客戶在群組喊單但還沒加好友時 reply）
// 用 LINE Flex Message，呈現大按鈕 + (可選) QR 圖讓阿姨容易點。

import type { FlexMessage } from '../line/client';

interface BuildArgs {
  displayName: string | null;
  addFriendUrl: string;
  qrUrl?: string | null | undefined;
}

export function buildAddFriendCard(args: BuildArgs): FlexMessage {
  const { displayName, addFriendUrl, qrUrl } = args;
  const greeting = displayName ? `${displayName} 您好！` : '您好！';

  const bodyContents: object[] = [
    {
      type: 'text',
      text: greeting,
      weight: 'bold',
      size: 'lg',
      color: '#0E4A87',
      wrap: true,
    },
    {
      type: 'text',
      text: '第一次下單需要先加我好友 🍊',
      size: 'sm',
      color: '#5C5751',
      margin: 'sm',
      wrap: true,
    },
    {
      type: 'separator',
      margin: 'lg',
      color: '#B7CFE8',
    },
    {
      type: 'box',
      layout: 'vertical',
      spacing: 'xs',
      margin: 'lg',
      contents: [
        { type: 'text', text: '1. 點下方「加我好友」按鈕', size: 'sm', color: '#0E4A87', wrap: true },
        { type: 'text', text: '2. 加完好友自動傳訂單確認卡', size: 'sm', color: '#0E4A87', wrap: true },
        { type: 'text', text: '3. 點「確認」完成下單', size: 'sm', color: '#0E4A87', wrap: true },
      ],
    },
  ];

  const bubble: Record<string, unknown> = {
    type: 'bubble',
    size: 'kilo',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: '#DEEBFB',
      paddingAll: '12px',
      contents: [
        { type: 'text', text: '加好友才能下單', size: 'xs', color: '#5C5751' },
        { type: 'text', text: '兩步驟完成！', size: 'md', weight: 'bold', color: '#0E4A87' },
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      paddingAll: '14px',
      contents: bodyContents,
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      paddingAll: '10px',
      contents: [
        {
          type: 'button',
          style: 'primary',
          color: '#1F6234',
          height: 'sm',
          action: {
            type: 'uri',
            label: '👉 加我好友',
            uri: addFriendUrl,
          },
        },
      ],
    },
  };

  // 若有 QR URL，當作 hero 圖塞進去（LINE 顯示在 header 下面 / body 上面）
  if (qrUrl) {
    bubble.hero = {
      type: 'image',
      url: qrUrl,
      size: 'full',
      aspectRatio: '1:1',
      aspectMode: 'cover',
      backgroundColor: '#FFFFFF',
    };
  }

  return {
    type: 'flex',
    altText: '請加我好友才能下單 🍊',
    contents: bubble,
  };
}

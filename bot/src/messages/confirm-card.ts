// 訂單確認 Flex Message (對應 demo 的藍色卡片)
// LINE Flex Message 規格: https://developers.line.biz/en/docs/messaging-api/flex-message-elements/

import type { FlexMessage } from '../line/client';
import type { ParsedOrder } from '../types';
import { shortDisplayId } from '../utils/id';

export function buildConfirmCard(args: {
  orderId: string;
  campaignTitle: string;
  parsed: ParsedOrder;
  bankAccount?: string | null;
}): FlexMessage {
  const { orderId, campaignTitle, parsed, bankAccount } = args;
  const shortId = shortDisplayId(orderId);

  const itemRows = parsed.items.map(item => ({
    type: 'box',
    layout: 'horizontal',
    contents: [
      {
        type: 'text',
        text: `${item.productName} × ${item.quantity}`,
        size: 'sm',
        color: '#0E4A87',
        flex: 4,
        wrap: true,
      },
      {
        type: 'text',
        text: `${item.subtotal}`,
        size: 'sm',
        color: '#0E4A87',
        align: 'end',
        flex: 1,
      },
    ],
  }));

  return {
    type: 'flex',
    altText: `訂單確認 #${shortId}：共 ${parsed.totalAmount} 元`,
    contents: {
      type: 'bubble',
      size: 'kilo',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#DEEBFB',
        paddingAll: '12px',
        contents: [
          { type: 'text', text: campaignTitle, size: 'xs', color: '#5C5751' },
          { type: 'text', text: `訂單 #${shortId}`, size: 'md', weight: 'bold', color: '#0E4A87' },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        paddingAll: '14px',
        contents: [
          ...itemRows,
          { type: 'separator', margin: 'md', color: '#B7CFE8' },
          {
            type: 'box',
            layout: 'horizontal',
            margin: 'md',
            contents: [
              { type: 'text', text: '合計', weight: 'bold', size: 'md', color: '#0E4A87', flex: 4 },
              {
                type: 'text',
                text: `${parsed.totalAmount} 元`,
                weight: 'bold',
                size: 'md',
                color: '#0E4A87',
                align: 'end',
                flex: 1,
              },
            ],
          },
          ...(bankAccount
            ? [
                {
                  type: 'text',
                  text: `匯款帳號：${bankAccount}`,
                  size: 'xs',
                  color: '#5C5751',
                  margin: 'md',
                  wrap: true,
                },
              ]
            : []),
        ],
      },
      footer: {
        type: 'box',
        layout: 'horizontal',
        spacing: 'sm',
        paddingAll: '10px',
        contents: [
          {
            type: 'button',
            style: 'primary',
            color: '#1F6234',
            height: 'sm',
            action: {
              type: 'postback',
              label: '確認',
              data: `action=confirm&order=${orderId}`,
              displayText: '已確認訂單',
            },
          },
          {
            type: 'button',
            style: 'secondary',
            height: 'sm',
            action: {
              type: 'postback',
              label: '修改',
              data: `action=modify&order=${orderId}`,
              displayText: '我要修改',
            },
          },
          {
            type: 'button',
            style: 'secondary',
            height: 'sm',
            action: {
              type: 'postback',
              label: '取消',
              data: `action=cancel&order=${orderId}`,
              displayText: '我要取消',
            },
          },
        ],
      },
    },
  };
}

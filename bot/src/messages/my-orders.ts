// 「查我的訂單」Flex carousel — Rich Menu 點擊 → 回最近 5 筆訂單
//
// 每張 bubble：團名 / 訂單號 / 商品列表 / 總額 / 狀態

import type { FlexMessage } from '../line/client';
import { shortDisplayId } from '../utils/id';

export interface MyOrderRow {
  orderId: string;
  campaignTitle: string;
  totalAmount: number;
  status: 'pending_confirm' | 'confirmed' | 'cancelled' | 'shipped';
  createdAt: number;
  items: Array<{ name: string; quantity: number }>;
}

export function buildMyOrdersCarousel(orders: MyOrderRow[]): FlexMessage {
  if (orders.length === 0) {
    // 沒訂單時呼叫端應自己處理（這函式不該被 0 筆呼叫到，但給個 fallback）
    return {
      type: 'flex',
      altText: '目前沒有訂單',
      contents: {
        type: 'bubble',
        size: 'kilo',
        body: {
          type: 'box',
          layout: 'vertical',
          contents: [
            { type: 'text', text: '目前沒有訂單', size: 'md', color: '#5C5751', align: 'center' },
          ],
        },
      },
    };
  }

  return {
    type: 'flex',
    altText: `您有 ${orders.length} 筆最近訂單`,
    contents: {
      type: 'carousel',
      contents: orders.slice(0, 5).map(orderBubble),
    },
  };
}

function orderBubble(o: MyOrderRow): object {
  const statusLabel = renderStatus(o.status);
  const itemLines = o.items.slice(0, 4).map(item => ({
    type: 'text',
    text: `${item.name} × ${item.quantity}`,
    size: 'sm',
    color: '#0E4A87',
    wrap: true,
  }));
  if (o.items.length > 4) {
    itemLines.push({
      type: 'text',
      text: `…還有 ${o.items.length - 4} 項`,
      size: 'xs',
      color: '#5C5751',
      wrap: true,
    });
  }

  return {
    type: 'bubble',
    size: 'kilo',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: '#DEEBFB',
      paddingAll: '12px',
      contents: [
        { type: 'text', text: o.campaignTitle, size: 'xs', color: '#5C5751', wrap: true },
        { type: 'text', text: `#${shortDisplayId(o.orderId)}  ${statusLabel}`, size: 'sm', weight: 'bold', color: '#0E4A87' },
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'xs',
      paddingAll: '14px',
      contents: [
        ...itemLines,
        { type: 'separator', margin: 'md', color: '#B7CFE8' },
        {
          type: 'box',
          layout: 'horizontal',
          margin: 'md',
          contents: [
            { type: 'text', text: '合計', size: 'sm', weight: 'bold', color: '#0E4A87', flex: 2 },
            { type: 'text', text: `${o.totalAmount} 元`, size: 'sm', weight: 'bold', color: '#0E4A87', align: 'end', flex: 3 },
          ],
        },
      ],
    },
  };
}

function renderStatus(s: MyOrderRow['status']): string {
  switch (s) {
    case 'pending_confirm': return '⏳ 待確認';
    case 'confirmed': return '✅ 已確認';
    case 'cancelled': return '已取消';
    case 'shipped': return '📦 已出貨';
  }
}

// #開團 多行訊息解析器
//
// 格式：
//   #開團
//   團名: 茂谷柑
//   截止: 今天 23:00
//   匯款: 中國信託 822 5230-1234-5678   (可選)
//   商品:
//   A 茂谷柑 5斤/350
//   B 愛文芒果 3斤/280
//   C 巨峰葡萄 2斤/320
//
// 商品行格式：<代號> <名稱>/<價錢>
//   - 代號：第一個空白前
//   - 價錢：最後 /N（N 為整數）
//   - 名稱：中間

import { parseDeadline } from '../utils/time';

export interface ProductInput {
  code: string;
  name: string;
  price: number;
}

export interface OpenCampaignInput {
  shortName: string;
  deadlineAt: number;
  bankAccount?: string;
  products: ProductInput[];
}

export type OpenCampaignParseResult =
  | { ok: true; input: OpenCampaignInput }
  | { ok: false; error: string };

export function parseOpenCampaign(
  rawText: string,
  nowMs: number = Date.now()
): OpenCampaignParseResult {
  const lines = rawText
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.length > 0);

  // 第一行應該是 "#開團"
  if (lines.length < 1 || !lines[0]!.startsWith('#開團')) {
    return { ok: false, error: '指令必須以「#開團」開頭' };
  }

  let shortName: string | undefined;
  let deadlineAt: number | undefined;
  let bankAccount: string | undefined;
  const products: ProductInput[] = [];
  let inProductsSection = false;
  const codeSet = new Set<string>();

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!;

    if (inProductsSection) {
      const p = parseProductLine(line);
      if (!p) {
        return { ok: false, error: `商品格式錯誤：「${line}」\n格式應為：代號 名稱/價錢` };
      }
      if (codeSet.has(p.code)) {
        return { ok: false, error: `商品代號「${p.code}」重複` };
      }
      codeSet.add(p.code);
      products.push(p);
      continue;
    }

    const kv = parseKeyValue(line);
    if (!kv) continue; // 無法辨識的行就跳過

    const { key, value } = kv;
    switch (key) {
      case '團名':
        shortName = value;
        break;
      case '截止': {
        const ts = parseDeadline(value, nowMs);
        if (ts === null) return { ok: false, error: `截止時間格式不認得：「${value}」` };
        deadlineAt = ts;
        break;
      }
      case '匯款':
        bankAccount = value;
        break;
      case '商品':
        inProductsSection = true;
        if (value.length > 0) {
          // 有些人會直接寫 商品: A 茂谷柑/350 在同一行
          const p = parseProductLine(value);
          if (p) {
            codeSet.add(p.code);
            products.push(p);
          }
        }
        break;
    }
  }

  if (!shortName) return { ok: false, error: '缺少「團名」' };
  if (deadlineAt === undefined) return { ok: false, error: '缺少「截止」' };
  if (products.length === 0) return { ok: false, error: '至少要一個商品' };

  return {
    ok: true,
    input: { shortName, deadlineAt, bankAccount, products },
  };
}

function parseKeyValue(line: string): { key: string; value: string } | null {
  const m = line.match(/^([^:：]+)[:：]\s*(.*)$/);
  if (!m) return null;
  return { key: m[1]!.trim(), value: m[2]!.trim() };
}

function parseProductLine(line: string): ProductInput | null {
  // 格式 1：「<代號> <名稱>/<價錢>」
  //   例：A 茂谷柑 5斤/350    茂 茂谷柑 5斤/350
  let m = line.match(/^(\S+)\s+(.+?)\/(\d+)\s*$/);
  if (m) {
    const code = m[1]!.trim();
    const name = m[2]!.trim();
    const price = parseInt(m[3]!, 10);
    if (code && name && Number.isFinite(price) && price > 0) {
      return { code, name, price };
    }
  }

  // 格式 2：「<代號> <名稱...> <價錢>」 — 純空白分隔，末段是純數字
  //   例：不辣 1瓶 330        特A 茂谷柑 5斤 350
  m = line.match(/^(\S+)\s+(.+?)\s+(\d+)\s*$/);
  if (m) {
    const code = m[1]!.trim();
    const name = m[2]!.trim();
    const price = parseInt(m[3]!, 10);
    if (code && name && Number.isFinite(price) && price > 0) {
      return { code, name, price };
    }
  }

  // 格式 3：「<代號>/<價錢>」 — 沒名稱（用代號當顯示名）
  //   例：不辣/330
  m = line.match(/^(\S+)\/(\d+)\s*$/);
  if (m) {
    const code = m[1]!.trim();
    const price = parseInt(m[2]!, 10);
    if (code && Number.isFinite(price) && price > 0) {
      return { code, name: code, price };
    }
  }

  return null;
}

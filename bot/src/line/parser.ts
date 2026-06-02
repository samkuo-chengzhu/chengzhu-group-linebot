// 客戶喊單訊息解析器
// 規則見 ARCHITECTURE.md §5
//
// 輸入：原始文字 + 該群組所有 active campaigns 的商品清單
// 輸出：ParseResult (成功 → ParsedOrder；失敗 → 原因)
//
// 解析策略：
//   1. 拿掉「#單 」/「#訂 」觸發詞
//   2. 把剩下的文字 tokenize 成 (識別子, 數量) pairs
//   3. 對每個識別子嘗試：代號 exact → 名稱 fuzzy
//   4. 全部命中且唯一 → 成功

import type { ParseResult, ParsedOrderItem } from '../types';

export interface ProductCatalog {
  campaignId: string;
  productId: string;
  code: string;
  name: string;
  price: number;
  unit: string | null;
}

const TRIGGERS = ['#單', '#訂', '#單 ', '#訂 '];

const CHINESE_NUMERALS: Record<string, number> = {
  零: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5,
  六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

export function hasTrigger(text: string): boolean {
  const trimmed = text.trim();
  return TRIGGERS.some(t => trimmed.startsWith(t));
}

export function parseOrder(
  rawText: string,
  catalog: ProductCatalog[]
): ParseResult {
  const text = stripTrigger(rawText);
  if (text === rawText.trim()) {
    return { ok: false, reason: 'no_trigger' };
  }
  return parseOrderItems(text, catalog);
}

// 不檢查 trigger 的版本，admin 改單時用
export function parseOrderItems(
  text: string,
  catalog: ProductCatalog[]
): ParseResult {
  if (catalog.length === 0) {
    return { ok: false, reason: 'no_active_campaign' };
  }

  const tokens = tokenize(text);
  if (tokens.length === 0) {
    return { ok: false, reason: 'no_match' };
  }

  const items: ParsedOrderItem[] = [];
  for (const tok of tokens) {
    const product = matchProduct(tok.identifier, catalog);
    if (!product) {
      return { ok: false, reason: 'no_match' };
    }
    if (tok.quantity <= 0) {
      return { ok: false, reason: 'invalid_quantity' };
    }
    items.push({
      productId: product.productId,
      productCode: product.code,
      productName: product.name,
      quantity: tok.quantity,
      unitPrice: product.price,
      subtotal: product.price * tok.quantity,
    });
  }

  const campaignIds = new Set(items.map(i => catalogLookup(i.productId, catalog).campaignId));
  if (campaignIds.size > 1) {
    return { ok: false, reason: 'no_match' };
  }

  return {
    ok: true,
    order: {
      campaignId: items[0] ? catalogLookup(items[0].productId, catalog).campaignId : '',
      items,
      totalAmount: items.reduce((sum, i) => sum + i.subtotal, 0),
    },
  };
}

function stripTrigger(text: string): string {
  const trimmed = text.trim();
  for (const t of TRIGGERS) {
    if (trimmed.startsWith(t)) return trimmed.slice(t.length).trim();
  }
  return trimmed;
}

interface Token {
  identifier: string;
  quantity: number;
}

// 把文字切成 (id, qty) 對。支援：
//   "A+2" "A 2" "A2" "A*2" "Ax2" "A×2"
//   "A +2"（空格 + 數量符號）"中辣 +3"
//   "A 兩斤" "A 二盒"
//   多項分隔：逗號 / 頓號 / 換行（強分隔），或空白後跟新項起頭字元（不是 + x × *）
function tokenize(text: string): Token[] {
  const tokens: Token[] = [];

  // 先用「強分隔字元」切：逗號、頓號、換行
  const groups = text.split(/[,，、\n\r]+/);

  for (const group of groups) {
    // 在每個 group 內，再用「空白後跟新項起頭」切
    // 新項起頭 = 不是 + x × * 數字 或空白（也就是看起來像下一個品名的起頭字元）
    const subChunks = group.split(/\s+(?=[^\s+xX×*\d])/).filter(Boolean);
    for (const chunk of subChunks) {
      const t = chunk.trim();
      if (!t) continue;
      const tok = parseChunk(t);
      if (tok) tokens.push(tok);
    }
  }
  return tokens;
}

function parseChunk(chunk: string): Token | null {
  // 嘗試各種分隔符：+ * x × 空白 或 黏在一起
  // 也支援尾綴中文數量「兩斤」「二盒」
  const patterns: RegExp[] = [
    /^(.+?)\s*[+xX*×]\s*(\d+)\s*\S*$/,   // A+2 / A x 2 / A×2
    /^(.+?)\s+(\d+)\s*\S*$/,              // A 2 / 茂谷柑 2
    /^(.+?)(\d+)\s*\S*$/,                 // A2 / 茂2
    /^(.+?)\s*([一-龥]+)斤$/,    // A 兩斤
    /^(.+?)\s*([一-龥]+)盒$/,    // A 二盒
    /^(.+?)\s*([一-龥]+)個$/,
  ];

  for (const pat of patterns) {
    const m = chunk.match(pat);
    if (!m) continue;
    const qty = parseQuantity(m[2]!);
    if (qty === null) continue;
    return { identifier: m[1]!.trim(), quantity: qty };
  }
  return null;
}

function parseQuantity(s: string): number | null {
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  // 中文數字（簡單版，只支援 1-10）
  if (s in CHINESE_NUMERALS) return CHINESE_NUMERALS[s]!;
  return null;
}

// 比對商品：代號 exact (case-insensitive) → 名稱 prefix/contains
function matchProduct(identifier: string, catalog: ProductCatalog[]): ProductCatalog | null {
  const id = identifier.trim();

  // 1. 代號 exact (case-insensitive)
  const byCode = catalog.filter(p => p.code.toLowerCase() === id.toLowerCase());
  if (byCode.length === 1) return byCode[0]!;
  if (byCode.length > 1) return null; // 代號重複（理論上不應發生，開團時已守住）

  // 2. 商品名稱 contains (case-insensitive)
  const byName = catalog.filter(p =>
    p.name.toLowerCase().includes(id.toLowerCase())
  );
  if (byName.length === 1) return byName[0]!;

  // 3. 商品名稱 prefix
  const byPrefix = catalog.filter(p => p.name.startsWith(id));
  if (byPrefix.length === 1) return byPrefix[0]!;

  return null;
}

function catalogLookup(productId: string, catalog: ProductCatalog[]): ProductCatalog {
  const p = catalog.find(x => x.productId === productId);
  if (!p) throw new Error(`catalog lookup failed: ${productId}`);
  return p;
}

// 訂單 ID 產生器
// 格式：YYYYMMDD-XXXX  (XXXX = base36 random 4 字元，~1.7M 組合)
// 同毫秒撞名機率極低；若真撞名（D1 PK 衝突）由 caller retry。

const BASE36 = 'abcdefghijklmnopqrstuvwxyz0123456789';

export function newOrderId(now: Date = new Date()): string {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const random = randomBase36(4);
  return `${yyyy}${mm}${dd}-${random}`;
}

// 用 Web Crypto 拿 random bytes（Workers runtime 內建）
function randomBase36(len: number): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += BASE36[bytes[i]! % BASE36.length];
  }
  return out;
}

// 顯示給人類看的短 ID（取後 4 字元 upper）：「訂單 #A7K2」
export function shortDisplayId(orderId: string): string {
  const tail = orderId.split('-').pop() ?? orderId;
  return tail.toUpperCase();
}

// 時間 helper（台灣時區 UTC+8）

const TZ_MS = 8 * 3600 * 1000;

// 解析 admin 輸入的截止時間，回傳 UTC unix ms
// 支援：
//   "23:00"          → 今天 23:00 (若已過 → 明天)
//   "今天 23:00"
//   "明天 23:00"
//   "後天 23:00"
//   "+3天" / "3天"   → 現在起 N*24 小時
//   "+12小時" / "12小時"
export function parseDeadline(input: string, nowMs: number = Date.now()): number | null {
  const s = input.trim();

  const rel = s.match(/^\+?(\d+)\s*(天|小時|d|h)?$/i);
  if (rel) {
    const n = parseInt(rel[1]!, 10);
    const unit = rel[2] ?? '小時';
    return nowMs + (/(天|d)/i.test(unit) ? n * 86400_000 : n * 3600_000);
  }

  const hhmm = s.match(/^(今天|明天|後天)?\s*(\d{1,2}):(\d{2})$/);
  if (hhmm) {
    const dayWord = hhmm[1];
    const offsetDays = dayWord === '明天' ? 1 : dayWord === '後天' ? 2 : 0;
    const h = parseInt(hhmm[2]!, 10);
    const m = parseInt(hhmm[3]!, 10);
    if (h > 23 || m > 59) return null;

    const twNow = new Date(nowMs + TZ_MS);
    const targetTw = new Date(
      Date.UTC(
        twNow.getUTCFullYear(),
        twNow.getUTCMonth(),
        twNow.getUTCDate() + offsetDays,
        h,
        m,
        0
      )
    );
    let target = targetTw.getTime() - TZ_MS;

    // 沒指定日期 + 時間已過 → 自動進到明天
    if (!dayWord && target <= nowMs) target += 86400_000;
    return target;
  }

  return null;
}

// 把 UTC ms 顯示成台灣時間字串 "MM/DD HH:MM"
export function formatTw(ms: number): string {
  const tw = new Date(ms + TZ_MS);
  const mm = String(tw.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(tw.getUTCDate()).padStart(2, '0');
  const hh = String(tw.getUTCHours()).padStart(2, '0');
  const mi = String(tw.getUTCMinutes()).padStart(2, '0');
  return `${mm}/${dd} ${hh}:${mi}`;
}

// 簽章 token (HMAC-SHA256)
// Token 結構：<base64url(payload)>.<base64url(sig)>
// payload 格式："<campaignId>:<expiryMs>"
//
// 用途：出貨單匯出 URL，10 分鐘有效。

const TOKEN_TTL_MS = 10 * 60 * 1000;

export interface ExportTokenPayload {
  campaignId: string;
  expiryMs: number;
}

export async function signExportToken(
  campaignId: string,
  secret: string,
  ttlMs: number = TOKEN_TTL_MS
): Promise<string> {
  const expiryMs = Date.now() + ttlMs;
  const payload = `${campaignId}:${expiryMs}`;
  const encoder = new TextEncoder();

  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));

  return `${b64urlEncode(encoder.encode(payload))}.${b64urlEncode(new Uint8Array(sigBuf))}`;
}

export async function verifyExportToken(
  token: string,
  secret: string
): Promise<ExportTokenPayload | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts as [string, string];

  const payloadBytes = b64urlDecode(payloadB64);
  const sigBytes = b64urlDecode(sigB64);
  if (!payloadBytes || !sigBytes) return null;

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  );
  const valid = await crypto.subtle.verify('HMAC', key, sigBytes, payloadBytes);
  if (!valid) return null;

  const payload = new TextDecoder().decode(payloadBytes);
  const idx = payload.indexOf(':');
  if (idx < 1) return null;
  const campaignId = payload.slice(0, idx);
  const expiryMs = parseInt(payload.slice(idx + 1), 10);
  if (!Number.isFinite(expiryMs)) return null;
  if (Date.now() > expiryMs) return null;

  return { campaignId, expiryMs };
}

function b64urlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(s: string): Uint8Array | null {
  try {
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

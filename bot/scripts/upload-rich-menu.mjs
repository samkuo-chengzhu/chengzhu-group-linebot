// 一次性 script：上傳「客戶 Rich Menu」到 LINE，並設為所有 user 預設
//
// 用法：
//   1. 準備一張 2500x1686 PNG 圖片放在 bot/scripts/rich-menu-image.png
//      - 分成 2 行 x 3 列 (每格 ~833 x 843)
//      - 對應內容：查我的訂單 / 我要改訂單 / 我要取消 / 匯款帳號 / 目前團況 / 找管理員
//   2. 確保 bot/.dev.vars 內有 LINE_CHANNEL_ACCESS_TOKEN（或設環境變數）
//   3. cd bot && node scripts/upload-rich-menu.mjs
//
// 重跑：先 list 既有 menu，全砍重建（或手動指定 id 砍）
//   node scripts/upload-rich-menu.mjs --reset

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, '..');
const IMAGE_PATH = resolve(__dirname, 'rich-menu-image.png');
const DEV_VARS = resolve(ROOT, '.dev.vars');

const LINE_API = 'https://api.line.me/v2/bot';

const RICH_MENU_CONFIG = {
  size: { width: 2500, height: 1686 },
  selected: true,
  name: 'customer-main-v1',
  chatBarText: '點這裡看選單 ↓',
  areas: [
    // 左上：查我的訂單
    { bounds: { x: 0, y: 0, width: 833, height: 843 },
      action: { type: 'postback', data: 'action=my_orders', displayText: '查我的訂單' } },
    // 中上：我要改訂單
    { bounds: { x: 833, y: 0, width: 834, height: 843 },
      action: { type: 'message', text: '改 ' } },
    // 右上：我要取消
    { bounds: { x: 1667, y: 0, width: 833, height: 843 },
      action: { type: 'message', text: '取消 ' } },
    // 左下：匯款帳號
    { bounds: { x: 0, y: 843, width: 833, height: 843 },
      action: { type: 'postback', data: 'action=show_bank', displayText: '查匯款帳號' } },
    // 中下：目前團況
    { bounds: { x: 833, y: 843, width: 834, height: 843 },
      action: { type: 'postback', data: 'action=current_campaigns', displayText: '看目前團況' } },
    // 右下：找管理員
    { bounds: { x: 1667, y: 843, width: 833, height: 843 },
      action: { type: 'message', text: '找管理員' } },
  ],
};

function loadAccessToken() {
  if (process.env.LINE_CHANNEL_ACCESS_TOKEN) {
    return process.env.LINE_CHANNEL_ACCESS_TOKEN;
  }
  if (!existsSync(DEV_VARS)) {
    throw new Error(
      `找不到 ${DEV_VARS}，且環境變數 LINE_CHANNEL_ACCESS_TOKEN 未設。\n` +
      `請在 bot/.dev.vars 內加一行：\n  LINE_CHANNEL_ACCESS_TOKEN=xxx`
    );
  }
  const raw = readFileSync(DEV_VARS, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^LINE_CHANNEL_ACCESS_TOKEN\s*=\s*"?([^"\r\n]+)"?\s*$/);
    if (m) return m[1];
  }
  throw new Error('在 .dev.vars 找不到 LINE_CHANNEL_ACCESS_TOKEN');
}

async function lineFetch(path, opts = {}) {
  const res = await fetch(`${LINE_API}${path}`, opts);
  const bodyText = await res.text();
  if (!res.ok) {
    throw new Error(`LINE API ${path} 失敗 ${res.status}: ${bodyText}`);
  }
  try {
    return JSON.parse(bodyText);
  } catch {
    return bodyText;
  }
}

async function listExistingMenus(token) {
  const res = await lineFetch('/richmenu/list', {
    headers: { Authorization: `Bearer ${token}` },
  });
  return res.richmenus ?? [];
}

async function deleteMenu(token, richMenuId) {
  await lineFetch(`/richmenu/${richMenuId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
}

async function createMenu(token, config) {
  const res = await lineFetch('/richmenu', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(config),
  });
  return res.richMenuId;
}

async function uploadMenuImage(token, richMenuId, imageBuffer) {
  // 注意：image upload 走 data API endpoint (不是 api.line.me)
  const res = await fetch(`https://api-data.line.me/v2/bot/richmenu/${richMenuId}/content`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'image/png',
    },
    body: imageBuffer,
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`上傳圖片失敗 ${res.status}: ${body}`);
  }
}

async function setDefaultMenu(token, richMenuId) {
  await lineFetch(`/user/all/richmenu/${richMenuId}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
}

async function main() {
  const args = process.argv.slice(2);
  const reset = args.includes('--reset');

  console.log('▶ 載入 access token...');
  const token = loadAccessToken();

  if (!existsSync(IMAGE_PATH)) {
    console.error(
      `\n❌ 找不到圖片：${IMAGE_PATH}\n\n` +
      `請準備一張 2500x1686 PNG，內容分成 2 行 x 3 列：\n` +
      `   左上：查我的訂單  |  中上：我要改訂單  |  右上：我要取消\n` +
      `   左下：匯款帳號    |  中下：目前團況    |  右下：找管理員\n\n` +
      `可以用 Figma / PowerPoint / Canva 做圖，存成 PNG 放到上述路徑。\n`
    );
    process.exit(1);
  }
  const imageBuffer = readFileSync(IMAGE_PATH);
  console.log(`▶ 圖片大小：${(imageBuffer.byteLength / 1024).toFixed(1)} KB`);

  if (reset) {
    console.log('▶ --reset：刪除所有既有 rich menu...');
    const existing = await listExistingMenus(token);
    for (const m of existing) {
      console.log(`  刪除 ${m.richMenuId} (${m.name})`);
      await deleteMenu(token, m.richMenuId);
    }
  }

  console.log('▶ 建立新 rich menu...');
  const richMenuId = await createMenu(token, RICH_MENU_CONFIG);
  console.log(`  ✅ 建立完成：${richMenuId}`);

  console.log('▶ 上傳圖片...');
  await uploadMenuImage(token, richMenuId, imageBuffer);
  console.log('  ✅ 圖片上傳完成');

  console.log('▶ 設為所有 user 預設...');
  await setDefaultMenu(token, richMenuId);
  console.log('  ✅ 已設為預設');

  console.log(`\n🎉 完成！richMenuId = ${richMenuId}`);
  console.log('   用任一加好友的 LINE ID 開私訊聊天室，下方會出現 rich menu');
}

main().catch(err => {
  console.error('\n❌ 失敗：', err.message);
  process.exit(1);
});

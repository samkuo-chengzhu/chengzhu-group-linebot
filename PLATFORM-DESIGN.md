# 橙築團購平台 — 設計文件 (v1 MVP)

> 這份文件 supersede `ARCHITECTURE.md`（後者是阿慶單租戶 v1 的設計）。
> 這份是平台 pivot 後的設計（多租戶 SaaS）。
>
> 規劃日期：2026-05-14
> 預計 v1 上線：2026-11（6 個月後，part-time 60h/月）
> Tenant zero：KINYO 客戶（已下需求）

---

## 1. 戰略

| 軸 | 鎖定 |
|---|---|
| 商業模式 | 建置費 NT$30-50K (一次性付費上線服務) + 月費 NT$1.5-3K |
| 目標客群 | 個體團媽 + 小型團媽（月營收 5-200 萬） |
| 中型品牌 | v2 才加 API + 多人權限 |
| 主要入口 | LINE + Web 雙軌平行 |
| 品類 | 水平不限定，UI 預設適合食品/生鮮 |
| 差異化 | LINE-native 體驗 + 最簡單上手 |

## 2. 租戶模型

| 點 | 鎖定 |
|---|---|
| LINE OA 策略 | 每商家自備 OA，我們提供 backend SaaS |
| Webhook | 共用 endpoint，按 `payload.destination` 路由到 tenant |
| Web URL | Path-based: `chengzhu.tw/shop/{tenant_slug}` |
| 消費者 auth | 瀏覽免登入；結帳前必 LIFF (LINE Login) |
| 商家後台 auth | Email + magic link via Resend |
| 平台 admin auth | Email + magic link + IP allowlist |
| 資料隔離 | Shared schema + 強制 `WHERE tenant_id = ?` middleware |
| Onboarding | 全手動付費上線、v1 < 5 商家 |

## 3. 資料層

| 點 | 鎖定 |
|---|---|
| DB | Cloudflare D1（新建 `chengzhu-platform-db`，舊 `chengzhu-linebot-db` 保留參考）|
| Schema 演進 | 全新 v2 schema 重起，不延續舊 migrations |
| ID 型別 | UUID v4 字串 |
| 時間欄位 | INTEGER (epoch ms) |
| 加密 | line_channels.access_token / channel_secret AES-GCM via Web Crypto API |
| 進階表 | wishlists / recurring_campaigns 預建、feature_flag default off |

### 3.1 Schema 18 張表（5 區塊）

```
🏢 平台層 (6)
  tenants                  id, slug, name, plan_id, status, brand_color, brand_logo_url, settings_json, created_at
  line_channels            tenant_id, destination_user_id, encrypted_access_token, encrypted_channel_secret, webhook_active
  plans                    id, name, monthly_price, max_orders, max_products, features_default_json
  subscriptions            tenant_id, plan_id, status, started_at, current_period_end, last_paid_at
  feature_flags            tenant_id, feature_key, enabled, config_json
  platform_audit_log       id, action, target_id, payload_json, by_user_id, created_at

👤 身份層 (3)
  users                    id, line_user_id?, email?, phone?, display_name, picture_url, created_at
  user_roles               user_id, tenant_id|null, role: consumer|merchant_owner|merchant_admin|platform_admin
  customer_profiles        tenant_id, user_id, internal_name, tags, total_spent_cached, last_order_at

📦 目錄層 (3)
  products                 id, tenant_id, sku, name, image_url, default_price, status, created_at
  campaigns                id, tenant_id, short_name, title, deadline_at, status, bank_account, campaign_type, ...
  campaign_products        campaign_id, product_id, price_override, max_qty

🛒 交易層 (4)
  orders                   id, tenant_id, customer_user_id, campaign_id?, source, status, total, created_at
  order_items              order_id, product_id, qty, unit_price, line_total
  carts                    id, tenant_id, user_id|anonymous_token, items_json, updated_at
  payments                 id, tenant_id, kind: setup|subscription|order, amount, status, gateway_ref, paid_at

💬 LINE-native (4)
  internal_groups          group_id, tenant_id, registered_at
  customer_groups          group_id, tenant_id, registered_at
  pending_orders           id, tenant_id, line_user_id, raw_text, created_at
  broadcast_buffer         id, tenant_id, campaign_id, message_type, payload_json, created_at, flushed_at

📜 進階預留 (feature_flag off by default)
  wishlists                tenant_id, user_id, product_id, created_at
  recurring_campaigns      id, tenant_id, parent_campaign_id, cadence, next_run_at
```

## 4. 基礎建設

```
Backend:   Hono on Cloudflare Workers
DB:        Cloudflare D1 (chengzhu-platform-db)
Storage:   Cloudflare R2 (商品圖、Logo、CSV、QR)
Frontend:  SvelteKit on Cloudflare Pages
Auth:      Lucia + LIFF (消費者) + Magic link (商家/平台 admin)
Email:     Resend (magic link、訂單通知、發票)
Payment:   v1 線下 ATM 收商家；不代收消費者錢
Queue:     D1 broadcast_buffer + cron (現有)
Monitor:   CF Workers Analytics + Sentry free
CI/CD:     GitHub Actions → wrangler deploy + Pages auto deploy
Cost:      ~$5/月 (Workers Paid plan)
```

## 5. 介面層

### 5.1 LINE Bot 多租戶重構

核心改變：`LineClient` 不再從 env 拿 token，每個 event 進來先 lookup tenant、用該 tenant 的 token 起 client。

Handler 簽名統一改 `(env, tenant, line, event)`。

### 5.2 消費者 Web 商城 6 頁 (`/shop/{slug}/`)

```
/                      商家首頁
/products              商品列表
/products/{sku}        商品詳細
/cart                  購物車（瀏覽免登入）
/checkout              結帳（LIFF 強制登入）
/orders                我的訂單
```

### 5.3 商家後台 8 區塊 (`/dashboard`)

```
/                      Overview（本月營收 / 訂單數 / 新客數 / 最近訂單）
/products              商品 CRUD + CSV 匯入
/campaigns             開團 CRUD（取代 #開團 指令）
/orders                訂單管理（改/取消）
/customers             客戶名單 + CRM
/line                  LINE 設定（群組、Rich menu、訊息模板）
/settings              帳號、商家、Brand、訂閱方案
```

### 5.4 平台後台 5 區塊 (`/platform`)

```
/                      Overview（總商家、總 GMV、系統健康）
/tenants               商家管理（CRUD + feature flag + impersonate）
/subscriptions         訂閱 + 帳單
/audit                 操作紀錄
/health                Worker 錯誤、cron 失敗、queue backlog
```

### 5.5 UI / Branding

- UI Library：**shadcn-svelte + Tailwind CSS v4**
- Branding v1 開放：名稱 + Logo + 1 主色（hex）
- Branding v2 才開放：完整 theme、font、多色
- Polling：商家 dashboard 5s / 平台 60s / 無 WebSocket

## 6. Roadmap — 砍刀版 6 個月 part-time

**關鍵限制**：KINYO 客戶 deadline 1-2 個月、你 part-time 60h/月。
原本 24 週完整 plan **不可能**，必須拆 v0 衝刺先讓 KINYO 上線、後續再長 features。

### v0 (4 週、60-75h) — KINYO 客戶 LINE bot only 上線

| 週 | 任務 | 交付 |
|---|---|---|
| 1 | 新 repo `chengzhu-platform` monorepo；9 張 v0 schema migrations；D1 新 DB | repo + DB ready |
| 2 | LineClient token-per-call；webhook destination→tenant lookup；handler 簽名重構；AES-GCM 加密 helper | bot 服務 multi-tenant |
| 3 | Migration scripts (阿慶 + KINYO seed)；手動 onboarding PowerShell SOP | < 30 分鐘 onboard 1 tenant |
| 4 | KINYO 實際上線陪同；首次開團；bug fix；收建置費 | KINYO live、第一筆 MRR |

**v0 不做**：商家後台、平台後台、Web 商城、LIFF、magic link、products 主檔、feature_flags、Resend、SvelteKit。

**v0 schema (9 表)**：
```
tenants, line_channels, merchant_admins, internal_groups, customer_groups,
campaigns, orders, order_items, broadcast_buffer, pending_orders
```

### v0.5 (+6-8 週) — 商家後台簡版

| 內容 | 為什麼這時候做 |
|---|---|
| SvelteKit + Lucia + Resend magic link | 第二 tenant 開始苦於 LINE 指令、要 web 視覺化 |
| `/dashboard` Overview + Orders + Customers + 設定 | KINYO 反饋會告訴你最痛的 3-4 個 page |
| `products` 表 + 商品 CRUD | 商品數 > 10 時 hardcode 在 #開團 文字會崩 |
| 商家上 logo + 主色 | KINYO 想要看起來「是自己的」 |

### v0.7 (+4 週) — 平台後台 (你自己用)

| 內容 | 為什麼 |
|---|---|
| `/platform` 商家 CRUD UI + feature_flags toggle | 你 onboard 第 3 個 tenant 時手動 SQL 跑不下去 |
| Subscriptions + 帳單記錄 | 月費收 3 個 tenant 對帳開始混 |

### v1 (+8 週) — 消費者 Web 商城

| 內容 | 為什麼 |
|---|---|
| `/shop/{slug}` 6 頁 + LIFF + cart + checkout | KINYO 想要新客從 IG 點進來能下單，不用先加 LINE 好友 |

### 總計

```
v0    4 週   60-75h    KINYO LINE-only 上線
v0.5  +8 週  120h     商家後台
v0.7  +4 週  60h      平台後台
v1    +8 週  120h     消費者 Web 商城
總    24 週  360-375h ≈ 6 個月 part-time
```

KINYO 看到的進度：
- 週 4：上線、LINE 指令版（v0）
- 週 12：商家後台拿到、可以視覺化操作
- 週 24：消費者 Web 商城上線、新客導流

### 6.1 v1 砍刀清單（時間不夠先砍）

按砍掉的痛苦度排序：

1. ✂️ 消費者 Web 商城進階頁 — 只留首頁/商品/cart/checkout
2. ✂️ 商家 CSV 匯入商品 — 強制手動建
3. ✂️ 平台 audit log — 出事再從 D1 raw query
4. ✂️ R2 圖片自動 resize — 商家自己壓圖
5. ✂️ 訂閱方案自動帳單 — 你每月手動寄發票
6. ✂️ 第二 tenant Sprint 6 — 不算 MVP 範圍

### 6.2 關鍵風險

| 風險 | 緩解 |
|---|---|
| KINYO 客戶 deadline < 6 個月 | 砍 scope；先給 stripped-down 版（無 web 商城、只 LINE bot 多租戶） |
| LIFF 整合卡關 | Sprint 0 就先建 LIFF channel + hello world |
| Lucia + D1 + SvelteKit 文件不全 | Fallback：自寫 JWT + Hono session + SvelteKit cookie |
| 阿慶 timing | 已降級 tenant one；不阻塞 KINYO 上線 |

## 7. Repo 結構（Sprint 0 Day 1 動）

```
chengzhu-platform/                ← 新 repo
├── apps/
│   ├── bot/                      ← Hono Worker (LINE webhook + cron)
│   │   ├── src/
│   │   ├── wrangler.toml
│   │   └── package.json
│   └── web/                      ← SvelteKit (shop + dashboard + platform)
│       ├── src/routes/
│       │   ├── shop/[slug]/
│       │   ├── dashboard/
│       │   └── platform/
│       └── package.json
├── packages/
│   ├── db/                       ← D1 schema + migrations + repository 層
│   │   ├── migrations/
│   │   ├── src/repositories/
│   │   └── package.json
│   └── shared/                   ← types、constants、common utils
│       └── package.json
├── package.json                   ← workspace root
└── pnpm-workspace.yaml
```

舊 repo `group-buy/` 留 read-only 當參考。

---

## 8. 阿慶現有 bot 處置

選項 A：留著跑、不維護 — 阿慶若實際要用就用現有的，bug fix 也不投入  
選項 B：砍掉、釋出 dev 環境 — wrangler dev / cloudflared 都停  
選項 C：等 KINYO 客戶 v1 出來後遷阿慶上去 — 多 1 個 tenant

決定後續再說。

---

## 9. 下一步

- 確認 KINYO 客戶 deadline + 需求對齊
- Sprint 0 Day 1：建新 repo、寫 0001 migration、Hono Worker hello world

# chengzhu-linebot

橙築國際 LINE 團購自動收單機器人後端。第一個客戶：阿慶（茂谷柑團）。

架構與決策細節見上層 [../ARCHITECTURE.md](../ARCHITECTURE.md)。

---

## 開發環境

### 前置需求
- Node.js 20+
- pnpm 或 npm
- Cloudflare 帳號（已綁卡或免費方案皆可）
- LINE Developers 帳號 + Messaging API channel

### 一次性設定

```powershell
cd bot
npm install

# 登入 Cloudflare（瀏覽器 OAuth）
npx wrangler login

# 建立 D1 資料庫（記下回傳的 database_id 填回 wrangler.toml）
npm run db:create

# 把 wrangler.toml 裡 database_id = "TBD" 改成真實值

# 跑 migration 到 local D1
npm run db:migrate:local

# 複製環境變數範例並填入實際值
cp .dev.vars.example .dev.vars
# 編輯 .dev.vars，填入 LINE_CHANNEL_ACCESS_TOKEN / LINE_CHANNEL_SECRET / EXPORT_SIGNING_SECRET
```

### 本機跑

```powershell
npm run dev
```

預設跑在 `http://localhost:8787`。LINE webhook 要在公網才能收到，本機開發要搭配 ngrok / cloudflared 暴露：

```powershell
# 一條 tunnel 把 localhost 暴露成 https URL
cloudflared tunnel --url http://localhost:8787
```

把 cloudflared 給的 URL 加 `/line/webhook` 設到 LINE Developers Console 的 Webhook URL，再按「Verify」確認 200。

---

## 部署到 production

```powershell
# 第一次：把 secrets 灌到 Cloudflare（不要寫進 wrangler.toml）
npx wrangler secret put LINE_CHANNEL_ACCESS_TOKEN
npx wrangler secret put LINE_CHANNEL_SECRET
npx wrangler secret put EXPORT_SIGNING_SECRET

# 跑 production D1 migration
npm run db:migrate:remote

# 部署 Worker
npm run deploy
```

部署後在 Cloudflare Dashboard：
1. Workers & Pages → `chengzhu-linebot` → Settings → Triggers → Custom Domains → 加 `bot.chengzhu.co`
2. 把 LINE Developers Console 的 Webhook URL 改成 `https://bot.chengzhu.co/line/webhook`

---

## 專案結構

```
bot/
├── package.json
├── wrangler.toml              # Cloudflare Worker 設定
├── tsconfig.json
├── .dev.vars.example          # 本機環境變數範例
├── migrations/
│   └── 0001_initial.sql       # D1 schema
└── src/
    ├── index.ts               # Hono app + scheduled handler
    ├── types.ts               # Env, LINE event types, domain types
    ├── line/
    │   ├── signature.ts       # HMAC webhook 簽章驗證
    │   ├── client.ts          # LINE API client (reply, push, profile)
    │   └── parser.ts          # 客戶喊單 #單 訊息解析
    └── handlers/
        ├── dispatch.ts        # event 主路由
        ├── context.ts         # 判定 source = 內部群 / 客戶群 / 私訊 admin/customer
        ├── group.ts           # 客戶大群訊息（喊單）
        ├── internal.ts        # 內部管理群（admin 指令）
        ├── private.ts         # 私訊（admin / customer 分流）
        ├── follow.ts          # 加好友 → 處理 pending_orders
        ├── postback.ts        # 確認卡按鈕點擊
        ├── member-joined.ts   # 內部群新成員自動升 admin
        └── join.ts            # bot 被加入群組
```

---

## 目前完成度 (v1 scaffold)

### ✅ 完成
- 專案配置（wrangler / TS / D1 migration）
- LINE webhook 簽章驗證（HMAC-SHA256）
- LINE API client（reply / push / profile）
- 客戶喊單解析器（`#單 A+2`、`#單 茂谷+2`、多項一次下單）
- Event dispatcher + source context 判定
- 加好友 customers upsert + pending_orders 查詢

### 🚧 stub / TODO
- Admin 指令實作（開團 wizard / 改截止 / 出貨單 / 改單 / 取消）
- Order 建立 + 確認卡 Flex Message
- 確認卡 postback 處理（confirm / cancel）
- Pending → 正式 order 的轉換邏輯
- Scheduled handler（截止 + broadcast batch flush）
- CSV 出貨單匯出（含簽章 URL 驗證）

### 📋 v1 後待測
- 阿慶 bootstrap 流程實測：建內部群 → 拉 bot → `#註冊管理群`
- 喊單 → 加好友 → 確認 → 訂單成立 端到端
- 一場完整團跑通（開團 → 收 ~20 筆 → 截止 → 出貨單）

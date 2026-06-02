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

## 目前完成度

### ✅ v1 functional complete
- 專案配置（wrangler / TS / D1 migration）
- LINE webhook 簽章驗證 + API client + 訊息解析器
- Event dispatcher + 上下文判定（內部管理群 / 客戶大群 / 私訊）
- 客戶喊單流程：解析 → 建單 → Flex Message 確認卡（或 pending + 加好友提示）
- Postback 處理：確認 / 取消 / 修改（轉介人工）
- 加好友 event：pending_orders → 正式訂單 + 補發確認卡
- Admin 指令完整套（10 個）：
  - Bootstrap：`#註冊管理群` / `#綁定客戶群`
  - 團管理：`#開團` / `#列團` / `#改截止` / `#截止` / `#出貨單`
  - 訂單管理：`#改單` / `#取消` / `#查`
- Scheduled handler（每分鐘 cron）：
  - 自動截止到期的 campaign + pending 訂單作廢
  - broadcast_buffer batch flush 到內部管理群（5 分鐘 OR 累積 5 筆觸發）
- CSV 出貨單匯出（10 分鐘簽章 URL，UTF-8 BOM Excel 中文不亂碼）

### 📋 v1 上線前要做
- LINE channel 設定：應答模式「聊天」/ Webhook ON / 自動回應 OFF / 允許加群組
- Cloudflare 資源：建立 D1、Worker 部署、`bot.chengzhu.co` custom domain
- 設定 4 個 secrets：`LINE_CHANNEL_ACCESS_TOKEN`、`LINE_CHANNEL_SECRET`、
  `EXPORT_SIGNING_SECRET`、`LINE_ADD_FRIEND_URL`
- 跑 migration：`npm run db:migrate:remote`
- 跑 typecheck：`npm run typecheck`

### 🧪 端到端測試（阿慶實際用之前先跑一遍）
1. 阿慶建一個內部群 → 拉 bot 進去 → 打 `#註冊管理群 阿慶`
2. 在內部群 paste `#開團` 完整模板
3. 把 bot 加進客戶大群 → 打 `#綁定客戶群 茂谷柑`
4. 用測試帳號模擬：客戶 `#單 A+2` → 加好友 → 收確認卡 → 點確認
5. 等 5 分鐘看內部群有沒有 batch 通知
6. `#截止 茂谷柑` 或等到截止時間
7. `#出貨單 茂谷柑` → 點下載 URL → Excel 打開檢查

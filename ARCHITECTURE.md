# 橙築國際 LINE 團購機器人 — v1 架構

> 第一個客戶：阿慶（茂谷柑團購群，~28 人，社團經營模式）
> v1 鎖定阿慶單一商家。第二位客戶之後再套版（schema 已預留 `merchant_id`）。

---

## 1. v1 範圍

### 一定要有（★）
- **多 admin**：阿慶 + 助手都能下指令
- **內部管理群組**：訂單通知不直接打進客戶大群，改 push 到「阿慶 + 助手 + bot」的內部群，由人工轉發
- **多場團並行**：同一大群同時可以開 N 場 active 團（茂谷柑團、芒果團、葡萄團）
- **彈性截止時間**：開團前指定（幾小時 ~ 幾週），開團中可改
- **客戶喊單**：`#單 A+2`、`#單 茂谷+2`（代號 / 商品名稱皆可）
- **加好友 friction**：第一次下單前必須加 bot 好友
- **付款方式**：匯款 + 貨到付款
- **改 / 取消由真人客服**：客戶私訊改/取消 → bot 不自動處理，通知 admin
- **CSV 出貨單**：基本欄位先定，後續按需擴增

### 先不做（v2+）
- 第二位客戶套版後台 UI（schema 預留，但 v1 不暴露設定 UI）
- 匯款截圖 OCR
- 語音下單
- 物流單號回傳
- LIFF 後台 / 客戶自助下單頁
- 客戶自助改 / 取消

---

## 2. 系統架構

```
┌──────────────┐                              ┌─────────────────────┐
│ 客戶大群      │   #單 A+2  (webhook event)  │                     │
│ (LINE Group) │ ──────────────────────────► │ Cloudflare Worker   │
└──────────────┘                              │ bot.chengzhu.co     │
                                              │                     │
┌──────────────┐                              │  ┌───────────────┐  │
│ 客戶私訊      │ ◄──── 確認卡 (reply/push)   │  │ Hono router   │  │
│ (1-on-1)     │ ────► 「改/取消」 (webhook)   │  │ + parser      │  │
└──────────────┘                              │  │ + dispatcher  │  │
                                              │  └───────┬───────┘  │
┌──────────────┐                              │          │          │
│ 內部管理群    │ ◄──── 訂單通知 batch (push) │          ▼          │
│ (admin only) │ ────► #開團 / #出貨單 等指令 │  ┌───────────────┐  │
└──────────────┘                              │  │ Cloudflare D1 │  │
                                              │  └───────────────┘  │
                                              │          │          │
                                              │          ▼          │
                                              │  ┌───────────────┐  │
                                              │  │ Cron (1 min)  │  │
                                              │  │ - 截止檢查     │  │
                                              │  │ - batch 廣播  │  │
                                              │  └───────────────┘  │
                                              └─────────────────────┘
```

---

## 3. 技術選型

| 角色 | 選用 | 理由 |
|---|---|---|
| Backend | Cloudflare Workers (TypeScript, Hono) | 無冷啟動、邊緣、免費額度足夠、跟 demo 同棧 |
| DB | Cloudflare D1 (SQLite) | 同棧、SQL 熟、5GB 免費 |
| Cron | Cloudflare Cron Trigger | 每分鐘掃截止 + batch 廣播 |
| Domain | `bot.chengzhu.co` | Cloudflare DNS 直接綁 Worker |
| Repo | 跟 demo 同 repo (`group-buy`)，bot/ 子目錄 | 同一團購主題，不分家 |

---

## 4. LINE Bot 設定（方案 B：關鍵字觸發）

### LINE Official Account Manager 設定
- 應答模式：**聊天**（保留阿慶人工客服）
- Webhook：**ON**
- 自動回應訊息：**OFF**
- 允許加入群組：**ON**

### Bot 角色判定（3 種上下文）

| 上下文 | 判定方式 |
|---|---|
| **內部管理群** | 該 group_id 已註冊在 `internal_groups` 表 |
| **客戶大群** | 該 group_id 已綁定到某個 `campaigns.customer_group_id` |
| **私訊** | source.type = 'user' |

### 訊息分流

| 來源 | 觸發 | 處理 |
|---|---|---|
| 客戶大群 | 開頭 `#單 ` 或 `#訂 ` | 解析下單 |
| 客戶大群 | 其他 | 忽略（阿慶人工聊） |
| 內部管理群 | 開頭 `#` | Admin 指令（任何成員都可下） |
| 內部管理群 | 其他 | 忽略 |
| 私訊 (admin) | 開頭 `#` | Admin 指令 |
| 私訊 (admin) | 其他 | 忽略 |
| 私訊 (customer) | 確認卡 postback | 訂單確認 |
| 私訊 (customer) | 開頭 `改 / 取消` | 不自動處理，push 通知到內部群「⚠️ 林媽媽請求改/取消」 |
| 私訊 (customer) | 其他 | 忽略 |

### 初次設定流程（bootstrap）

```
1. 阿慶建一個內部群「茂谷柑團 - 內部」
2. 阿慶把 bot 拉進這個群
3. 群裡任一成員打「#註冊管理群 阿慶」
4. bot 把這個群註冊為該 merchant 的 internal_group
5. 群成員全部寫入 merchant_admins
6. 之後新成員加入此群 (memberJoined event) → 自動升級為 admin
```

---

## 5. 解析器規則（客戶喊單）

### 解析優先順序

1. **代號 exact match** — `#單 A+2` → A 在某 active campaign 唯一
2. **商品名稱 fuzzy match** — `#單 茂谷+2`、`#單 茂谷柑 兩斤` → fuzzy match 到唯一商品
3. **多項一次下單** — `#單 A+2 B+1` → 拆兩筆訂單項目
4. **完全無解** — 群組 @ 提示「沒看懂，請打 `#單 代號+數量`」

### 代號 unique 保證

開新團時，bot 自動檢查該客戶大群所有 active campaigns 的代號集合：
- 新代號跟既有重疊 → 拒絕開團，提示「A 已被茂谷柑團佔用，請改個代號」
- 阿慶可自由選代號（A-Z、中文「茂」「芒」、混合「特A」）

### 數量格式支援

- `A+2`、`A2`、`A x 2`、`A*2`
- `A 兩斤`、`A 2斤`（中文數字 + 單位 → 整數）

---

## 6. 資料模型（D1）

```sql
-- 商家（v1 只一筆 'qing'）
CREATE TABLE merchants (
  id TEXT PRIMARY KEY,                -- 'qing'
  name TEXT NOT NULL,                 -- '阿慶姐'
  bank_account TEXT,                  -- 匯款帳號（顯示在確認卡）
  created_at INTEGER NOT NULL
);

-- 商家 admin（多對一，內部群成員都是 admin）
CREATE TABLE merchant_admins (
  merchant_id TEXT NOT NULL,
  line_user_id TEXT NOT NULL,
  display_name TEXT,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (merchant_id, line_user_id)
);

-- 內部管理群（一個商家可有 N 個內部群，但 v1 通常 1 個）
CREATE TABLE internal_groups (
  group_id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  registered_at INTEGER NOT NULL
);

-- 團購場次
CREATE TABLE campaigns (
  id TEXT PRIMARY KEY,                -- 'cmp_20260513_001'
  merchant_id TEXT NOT NULL,
  title TEXT NOT NULL,                -- '茂谷柑團 2026-05-13'
  short_name TEXT NOT NULL,           -- '茂谷柑'（admin 指令用：#出貨單 茂谷柑）
  status TEXT NOT NULL,               -- 'open' | 'closed' | 'shipped'
  customer_group_id TEXT NOT NULL,    -- 客戶大群 ID
  deadline_at INTEGER NOT NULL,
  bank_account TEXT,                  -- 該團匯款帳號（可覆蓋 merchant 預設）
  created_at INTEGER NOT NULL,
  closed_at INTEGER
);

-- 商品
CREATE TABLE products (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL,
  code TEXT NOT NULL,                 -- 'A'、'茂'、'特A' 都行
  name TEXT NOT NULL,                 -- '茂谷柑 5斤'
  price INTEGER NOT NULL,             -- 350
  unit TEXT,                          -- '盒' / '斤'
  stock INTEGER,                      -- NULL = 不限
  UNIQUE (campaign_id, code)
);

-- 客戶
CREATE TABLE customers (
  line_user_id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  display_name TEXT,
  is_friend INTEGER NOT NULL,         -- 0/1：有沒有加 bot 好友
  phone TEXT,                         -- v1 不強制收
  address TEXT,                       -- v1 不強制收
  first_seen_at INTEGER NOT NULL
);

-- 訂單
CREATE TABLE orders (
  id TEXT PRIMARY KEY,                -- '20260513-0042'
  campaign_id TEXT NOT NULL,
  customer_line_user_id TEXT NOT NULL,
  status TEXT NOT NULL,               -- 'pending_confirm' | 'confirmed' | 'cancelled' | 'shipped'
  payment_method TEXT NOT NULL,       -- 'transfer' | 'cod'
  total_amount INTEGER NOT NULL,
  raw_message TEXT,                   -- 原始群組訊息
  note TEXT,                          -- 備註
  created_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  cancelled_at INTEGER,
  shipped_at INTEGER
);

CREATE TABLE order_items (
  order_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  subtotal INTEGER NOT NULL,
  PRIMARY KEY (order_id, product_id)
);

-- Pending intent（客戶喊單但還沒加好友）
CREATE TABLE pending_orders (
  line_user_id TEXT NOT NULL,
  campaign_id TEXT NOT NULL,
  raw_message TEXT NOT NULL,
  parsed_items TEXT NOT NULL,         -- JSON: [{product_id, quantity}]
  created_at INTEGER NOT NULL,
  PRIMARY KEY (line_user_id, campaign_id)
);

-- Batch 廣播緩衝（每 N 分鐘 flush 到內部群）
CREATE TABLE broadcast_buffer (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id TEXT NOT NULL,
  message_type TEXT NOT NULL,         -- 'order_confirmed' | 'order_cancelled' | 'change_request'
  payload TEXT NOT NULL,              -- JSON
  created_at INTEGER NOT NULL,
  flushed_at INTEGER
);
```

---

## 7. 主要流程

### A. 初次設定（一次性）
```
1. 阿慶建內部群、拉 bot 進去
2. 群裡打「#註冊管理群 阿慶」
   → bot 註冊群 + 寫入 merchants + 把群成員寫入 merchant_admins
   → 回覆「✅ 已註冊。在這裡打 #開團 開始第一場團」
```

### B. 開團
```
阿慶在內部群打「#開團」
  → bot 啟動 wizard：
     1. 請輸入團名（短）：「茂谷柑」
     2. 請輸入截止時間：「2026-05-13 23:00」 或 「今晚 23:00」 或 「3 天後」
     3. 請輸入商品（多行）：
        A 茂谷柑 5斤 / 350
        B 愛文芒果 3斤 / 280
        C 巨峰葡萄 2斤 / 320
     4. 匯款帳號（可跳過用預設）
     5. 客戶大群 ID（如果還沒綁，bot 給說明文字叫阿慶把 bot 加進客戶大群並打 #綁定）
  → bot 檢查代號不跟其他 active 團衝突
  → bot 建立 campaign + products
  → bot 回覆：「✅ 開團完成。複製下面文字貼到群組：
     ━━━━━━━━━━━━━━━
     [茂谷柑團] 開團囉！
     留言「#單 代號+數量」即下單：
     A 茂谷柑 5斤 / 350
     B 愛文芒果 3斤 / 280
     C 巨峰葡萄 2斤 / 320
     截止 23:00
     第一次下單請先加我好友：[QR/連結]
     ━━━━━━━━━━━━━━━」
```

### C. 客戶喊單（核心流程）
```
林媽媽在客戶大群打「#單 A+2」
  → webhook 收到 group message
  → bot 查 customer_group_id → 找該群所有 active campaigns 的商品 → 解析 A
  → 解析成功：A = 茂谷柑 5斤、數量 2、總額 700
  → 查林媽媽 customers 表
     ├─ 沒記錄 / is_friend = 0：
     │     - 寫入 pending_orders
     │     - 群組 reply「@林媽媽 第一次下單請先加我好友 → [URL/QR]」
     └─ is_friend = 1：
        - 直接 push 確認卡到林媽媽私訊（Flex Message）
        - 訂單狀態 = pending_confirm

林媽媽加好友 (follow event)：
  → bot 查 pending_orders
  → 把所有 pending 轉成正式 orders + 發確認卡

林媽媽在私訊點「確認」(postback)：
  → 訂單狀態 = confirmed
  → bot 私訊回「訂單已成立 #0042，匯款帳號：xxx」
  → 寫入 broadcast_buffer (type=order_confirmed)
```

### D. Batch 廣播到內部群
```
Cron Trigger 每 5 分鐘觸發（或截止時手動 flush）：
  → 撈出 broadcast_buffer 中 flushed_at IS NULL 的記錄
  → 依 campaign 分組，合併成一則 push 訊息：
     「━ [茂谷柑團] 新訂單 ━
      林媽媽 茂谷柑×2 (#0042)
      王太太 愛文×1   (#0043)
      陳先生 葡萄×2   (#0044)
      ━━━━━━━━━━━━━」
  → push 到該 merchant 的所有 internal_groups
  → 標記 flushed_at
  → 阿慶看到後自行 copy 轉發到客戶大群（決定要不要顯示金額）
```

### E. 客戶改 / 取消（v1：人工處理）
```
林媽媽在私訊打「改 A+3」或「取消」
  → bot 回「已通知管理員，稍候會聯絡您」
  → 寫入 broadcast_buffer (type=change_request)
阿慶在內部群看到通知 → 私訊聯繫林媽媽 → 用 admin 指令處理：
  #改單 0042 A+3   → 改數量，重新計算金額
  #取消 0042       → 標記 cancelled
```

### F. Admin 指令清單

| 指令 | 用法 | 說明 |
|---|---|---|
| `#註冊管理群` | `#註冊管理群 阿慶` | 初次設定，註冊本群為內部管理群 |
| `#開團` | `#開團` | 進開團 wizard |
| `#綁定客戶群` | （在客戶大群內打）`#綁定客戶群 茂谷柑` | 把當前群綁定為茂谷柑團的客戶大群 |
| `#列團` | `#列團` | 列出所有 active campaigns |
| `#改截止` | `#改截止 茂谷柑 23:00` | 改截止時間 |
| `#截止` | `#截止 茂谷柑` | 手動立即截止 |
| `#出貨單` | `#出貨單 茂谷柑` | 取得 CSV 下載連結 |
| `#改單` | `#改單 0042 A+3` | 改訂單內容 |
| `#取消` | `#取消 0042` | 取消訂單 |
| `#查` | `#查 林媽媽` | 查客戶訂單 |

### G. 截止 + 出貨單
```
Cron 每分鐘掃 campaigns where status='open' AND deadline_at < now()：
  → 狀態改 closed
  → broadcast_buffer 加一筆 type=campaign_closed
  → 該 campaign 所有 pending_confirm 訂單作廢

阿慶在內部群打「#出貨單 茂谷柑」：
  → bot 產生簽章 URL：https://bot.chengzhu.co/export/<token>.csv
  → 簽章用 EXPORT_SIGNING_SECRET HMAC，10 分鐘有效
  → 阿慶手機點 → 跳出 CSV / Sheets 開啟
```

### H. CSV 出貨單欄位（v1）

```
訂單編號, 下單時間, 客戶 LINE 名稱, 商品代號, 商品名稱, 數量, 小計, 訂單總額, 付款方式, 狀態, 備註
```

之後按阿慶實際需求增減。

---

## 8. 部署

### Repo 結構
```
group-buy/
├── index.html          # 既有 demo
├── deploy.ps1
├── README.md
├── ARCHITECTURE.md     # 本文件
└── bot/                # 新後端
    ├── package.json
    ├── wrangler.toml
    ├── tsconfig.json
    ├── migrations/
    └── src/
```

### Cloudflare 資源
- Worker：`chengzhu-linebot`
- D1：`chengzhu-linebot-db`
- Cron Trigger：`* * * * *`（每分鐘）
- Custom Domain：`bot.chengzhu.co`

### 環境變數（wrangler secret）
```
LINE_CHANNEL_ACCESS_TOKEN
LINE_CHANNEL_SECRET
EXPORT_SIGNING_SECRET
```

### LINE Webhook URL
`https://bot.chengzhu.co/line/webhook`

---

## 9. v1 → v2+ 演進

| 階段 | 加什麼 |
|---|---|
| v1.0 | 阿慶單商家、跑通核心流程 |
| v1.1 | 阿慶實測一場團之後修 bug + 微調 |
| v2.0 | 第二位客戶接入，schema 用 `merchant_id` 隔離 |
| v2.1 | 匯款截圖 OCR（Vision API）|
| v2.2 | 物流單號回傳客戶 |
| v3.0 | 語音下單（Whisper）、LIFF 後台、自助下單頁 |

---

## 10. 風險 / 未決

- **客戶會記得打 `#單` 嗎？** 阿姨輩可能忘 → 第一場團前阿慶要在群組教學示範。fallback：若群組訊息純粹是「A+2」格式但沒 `#單`，bot **不自動下單**（避免誤判），由阿慶人工提醒
- **內部群誤觸**：阿慶在內部群打閒聊文字以 `#` 開頭 → bot 嘗試解析會失敗 → bot 回「找不到指令 xxx」吵雜。要 graceful（找不到指令就靜默）
- **Cron 觸發頻率**：1 分鐘一次（截止精度高），batch 廣播 5 分鐘一次（用同個 cron，內部判斷）
- **第一場團前的客戶名單**：阿慶現有客戶名單在哪？v1 不匯入，新客戶第一次下單時建立。若需要匯入 → v2
- **群組訊息延遲**：LINE webhook 延遲通常 < 1s，客戶喊單到收到確認卡應 < 3s

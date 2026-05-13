# Backlog

v1 之後想做的事。沒做完不影響 v1 上線，但記下來免得忘。

## 客戶 onboarding

- [ ] **客戶加 bot 好友時收集實名資料**（姓名 / 電話 / 地址）
  - 用 LIFF 表單或 quick reply 引導客戶填寫
  - 寫入 `customers.phone` / `customers.address`（schema 已預留欄位，v1 留空）
  - 影響：出貨單 CSV 才有完整資料，目前那兩欄會是空
  - 觸發時機：follow event 接到後，bot 私訊客戶引導

## 技術維運

- [ ] **Wrangler 升級 v3 → v4**（目前 v3.114，v4 是 breaking change，等 v1 穩定後再升）
- [ ] **LINE Official Account 帳號名稱 typo**：目前是「橙竹築團購小幫手」（多個「竹」），到 LINE OA Manager 改成「橙築團購小幫手」

## 架構 / 多商家

- [ ] **第二位團媽 onboard（套版）**：schema 已支援 `merchant_id`，但 follow.ts 仍 hardcode `'qing'`（v1 是阿慶單商家，v2 要從 pending_orders 反查或從多 merchant 設定推導）
- [ ] **slugify 中文 merchant name**：目前中文會被轉成 `m_<hex>` 不太可讀（例如「橙築」→ `m_6a59...`）

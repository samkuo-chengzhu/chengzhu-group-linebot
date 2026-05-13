# LINE 團購自動收單系統 - Demo

橙築國際為團購主設計的 LINE Bot 互動示範頁面。

## 檔案

- `index.html` - 主頁面（含 demo widget + 對比表 + CTA）
- `deploy.ps1` - 一鍵部署到 GitHub Pages 的 PowerShell 腳本

---

## 部署選項

### 選項 A：GitHub Pages（推薦，1-2 分鐘）

PowerShell 開啟到本資料夾，跑：

```powershell
.\deploy.ps1
```

腳本會自動：
1. 創建本地 Git repo
2. 創建 GitHub repo `samkuo-chengzhu/chengzhu-linebot-demo`
3. Push 上去
4. 啟用 GitHub Pages
5. 把 URL 複製到剪貼簿並打開瀏覽器

最後拿到的網址：`https://samkuo-chengzhu.github.io/chengzhu-linebot-demo/`

**前置需求**：
- Windows PowerShell 5+（內建）
- Git
- GitHub CLI (`gh`)，已執行過 `gh auth login`

---

### 選項 B：Cloudflare Pages + demo.chengzhu.co（推薦正式版，5-10 分鐘）

跑完選項 A 之後，再做以下：

1. 進 Cloudflare Dashboard → **Workers & Pages** → **Create application** → **Pages** → **Connect to Git**
2. 選 `chengzhu-linebot-demo` repo
3. Build settings：全部留空（純 static HTML 不用 build）
4. **Save and Deploy** → 拿到 `chengzhu-linebot-demo.pages.dev` 網址
5. **Custom domains** → 加 `demo.chengzhu.co`（DNS 會自動設好，因為網域也在 Cloudflare）

最終網址：`https://demo.chengzhu.co`

---

### 選項 C：Wrangler CLI 直接部署（最快，不用 GitHub）

如果你不想透過 GitHub：

```powershell
npm install -g wrangler
wrangler login   # 一次性 OAuth 登入
wrangler pages deploy . --project-name=chengzhu-linebot-demo
```

立刻拿到 `https://chengzhu-linebot-demo.pages.dev` URL，後續綁 domain 同選項 B 第 5 步。

---

## 客製化（給未來其他客戶用）

替換 `index.html` 內：
- 商品名稱（茂谷柑、愛文芒果、巨峰葡萄）
- 客戶名稱（林媽媽、王太太、陳先生）
- 群組名稱（茂谷柑團購群）
- CTA email（`sam.kuo@chengzhu.co`）
- Hero 標題

5 分鐘可以為每個新客戶做一份客製 demo，存進你的 GitHub-Claude 模組庫。

---

## 給阿慶的訊息模板

```
阿慶哥您好，

剛剛討論的系統，我做了一個簡單的互動示範給您看：

👉 https://demo.chengzhu.co

點裡面的三個按鈕，會看到您客戶實際操作的流程：
1. 客戶在群組喊單
2. 收到正式確認卡片
3. 群組保持熱鬧

手機開也可以看。看完有任何想法歡迎告訴我，我們可以再聊細節。

橙築國際 Sam
```

---

橙築國際 chengzhu.co

# deploy.ps1
# 一鍵部署 LINE 團購 demo 到 GitHub Pages
# 用法: 把 index.html 放在同目錄，PowerShell 跑 .\deploy.ps1

$REPO = "chengzhu-linebot-demo"
$DESC = "LINE 團購自動收單系統互動示範｜橙築國際"

Write-Host ""
Write-Host "  橙築國際 - Demo 部署腳本" -ForegroundColor Yellow
Write-Host "  ===========================" -ForegroundColor Yellow
Write-Host ""

if (-not (Test-Path "./index.html")) {
    Write-Host "  [X] 找不到 index.html，請放在同一目錄" -ForegroundColor Red
    exit 1
}

if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
    Write-Host "  [X] 沒找到 gh CLI" -ForegroundColor Red
    Write-Host "      下載: https://cli.github.com/" -ForegroundColor Gray
    exit 1
}

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "  [X] 沒找到 git" -ForegroundColor Red
    exit 1
}

$user = gh api user --jq '.login' 2>$null
if (-not $user) {
    Write-Host "  [X] gh CLI 未登入" -ForegroundColor Red
    Write-Host "      請先執行: gh auth login" -ForegroundColor Gray
    exit 1
}

Write-Host "  [*] GitHub 帳號: $user" -ForegroundColor Cyan

if ($user -ne "samkuo-chengzhu") {
    Write-Host "  [!] 目前帳號不是 samkuo-chengzhu，繼續嗎? (y/N)" -ForegroundColor Yellow
    $confirm = Read-Host "      "
    if ($confirm -ne 'y' -and $confirm -ne 'Y') { exit 0 }
}

if (-not (Test-Path ".git")) {
    git init -b main 2>&1 | Out-Null
    Write-Host "  [*] Git 初始化" -ForegroundColor Cyan
}

@"
*.tmp
*.log
.DS_Store
Thumbs.db
.vscode/
node_modules/
"@ | Out-File -FilePath .gitignore -Encoding UTF8

git add . 2>&1 | Out-Null
$hasChanges = git status --porcelain
if ($hasChanges) {
    git commit -m "feat: LINE 團購自動收單系統互動 demo" 2>&1 | Out-Null
    Write-Host "  [*] Commit 完成" -ForegroundColor Cyan
}

gh repo view "$user/$REPO" 2>&1 | Out-Null
$repoExists = ($LASTEXITCODE -eq 0)

if ($repoExists) {
    Write-Host "  [!] Repo 已存在，強制更新中..." -ForegroundColor Yellow
    git remote remove origin 2>&1 | Out-Null
    git remote add origin "https://github.com/$user/$REPO.git"
    git push -u origin main --force 2>&1 | Out-Null
} else {
    Write-Host "  [*] 創建新 repo..." -ForegroundColor Cyan
    gh repo create "$user/$REPO" --public --source=. --push --description $DESC
}

Write-Host "  [*] 啟用 GitHub Pages..." -ForegroundColor Cyan
gh api -X POST "/repos/$user/$REPO/pages" -f "source[branch]=main" -f "source[path]=/" 2>&1 | Out-Null

$url = "https://$user.github.io/$REPO/"
$repoUrl = "https://github.com/$user/$REPO"

try { $url | Set-Clipboard } catch { }

Write-Host ""
Write-Host "  =====================================" -ForegroundColor Green
Write-Host "  部署成功！" -ForegroundColor Green
Write-Host "  =====================================" -ForegroundColor Green
Write-Host ""
Write-Host "  Demo URL:" -ForegroundColor White
Write-Host "  $url" -ForegroundColor Yellow
Write-Host ""
Write-Host "  Repo URL:" -ForegroundColor White
Write-Host "  $repoUrl" -ForegroundColor Cyan
Write-Host ""
Write-Host "  (約 1-2 分鐘後可訪問，URL 已複製到剪貼簿)" -ForegroundColor Gray
Write-Host ""

Start-Sleep -Seconds 3
Start-Process $url

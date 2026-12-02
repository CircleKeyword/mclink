<#
.SYNOPSIS
  MCLink 服务端一键部署（Windows）

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\mclink-server.ps1 -Dir C:\mclink -Port 8787

.EXAMPLE
  .\mclink-server.ps1 -Dir C:\mclink -Service
#>
param(
  [string]$Dir = "C:\mclink",
  [int]$Port = 8787,
  [switch]$Service,
  [string]$Branch = "main"
)

$ErrorActionPreference = "Stop"
$RepoZip = "https://github.com/CircleKeyword/mclink/archive/refs/heads/$Branch.zip"

function Info($m) { Write-Host "==> $m" -ForegroundColor Cyan }
function Ok($m)   { Write-Host "  OK $m" -ForegroundColor Green }
function Warn($m) { Write-Host "  !  $m" -ForegroundColor Yellow }
function Die($m)  { Write-Host "  X  $m" -ForegroundColor Red; exit 1 }

function Write-Text($path, $text) {
  $d = Split-Path -Parent $path
  if ($d -and -not (Test-Path $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null }
  [System.IO.File]::WriteAllText($path, $text, (New-Object System.Text.UTF8Encoding $false))
}

function Get-NodeMajor {
  try { return [int](& node -p "process.versions.node.split('.')[0]" 2>$null) } catch { return 0 }
}

Write-Host ""
Write-Host "  MCLink 服务端部署（Windows）" -ForegroundColor White
Write-Host "  ───────────────────────────"
Write-Host "  目录    $Dir"
Write-Host "  端口    $Port"
Write-Host ""

# ---------- Node ----------
$major = Get-NodeMajor
if ($major -lt 22) {
  Warn "当前 Node 版本不可用或低于 22（检测到: $major）"
  Info "下载 Node.js 22 LTS 安装包"
  $msi = Join-Path $env:TEMP "node-v22-x64.msi"
  try {
    Invoke-WebRequest -UseBasicParsing -TimeoutSec 600 `
      -Uri "https://npmmirror.com/mirrors/node/latest-v22.x/node-v22.16.0-x64.msi" -OutFile $msi
    Ok "已下载 $msi"
    Write-Host "  请手动双击安装（勾选 Add to PATH），装完重新运行本脚本。" -ForegroundColor Yellow
    Start-Process $msi
    exit 0
  } catch {
    Die "下载 Node 失败，请到 https://nodejs.org 装 22 LTS 后重跑"
  }
}
Ok "Node $(& node -v)"

# ---------- pnpm ----------
$pnpmOk = $false
try { & pnpm -v *> $null; $pnpmOk = $true } catch { $pnpmOk = $false }
if (-not $pnpmOk) {
  Info "启用 pnpm"
  try { & corepack enable 2>$null } catch {}
  try { & corepack prepare pnpm@11 --activate 2>$null } catch {}
  try { & npm i -g pnpm 2>$null } catch {}
  try { & pnpm -v *> $null; $pnpmOk = $true } catch { $pnpmOk = $false }
}
if (-not $pnpmOk) { Die "pnpm 不可用，请手动 npm i -g pnpm" }
Ok "pnpm $(& pnpm -v)"

# ---------- 源码 ----------
if (Test-Path (Join-Path $Dir "package.json")) {
  Info "目录里已有代码，跳过下载"
} else {
  Info "下载源码"
  $zip = Join-Path $env:TEMP "mclink-$Branch.zip"
  Invoke-WebRequest -UseBasicParsing -TimeoutSec 600 -Uri $RepoZip -OutFile $zip
  $tmp = Join-Path $env:TEMP "mclink-unzip"
  if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
  Expand-Archive -Path $zip -DestinationPath $tmp -Force
  $inner = Get-ChildItem $tmp -Directory | Select-Object -First 1
  if (-not $inner) { Die "解压后没找到源码目录" }
  if (Test-Path $Dir) { Remove-Item $Dir -Recurse -Force }
  New-Item -ItemType Directory -Path (Split-Path -Parent $Dir) -Force | Out-Null
  Move-Item $inner.FullName $Dir
  Ok "源码已放到 $Dir"
}

Push-Location $Dir
try {
  Info "安装依赖（第一次可能要几分钟）"
  & pnpm install --frozen-lockfile
  if ($LASTEXITCODE -ne 0) {
    Warn "frozen-lockfile 失败，回退普通 install"
    & pnpm install
    if ($LASTEXITCODE -ne 0) { Die "依赖安装失败" }
  }

  Info "构建 shared / server / web"
  & pnpm --filter @mclink/shared build; if ($LASTEXITCODE -ne 0) { Die "shared 构建失败" }
  & pnpm --filter @mclink/server build; if ($LASTEXITCODE -ne 0) { Die "server 构建失败" }
  & pnpm --filter @mclink/web build;    if ($LASTEXITCODE -ne 0) { Die "web 构建失败" }

  if (-not (Test-Path "packages\server\dist\index.js")) { Die "没有产出 packages\server\dist\index.js" }
  if (-not (Test-Path "packages\web\dist\index.html")) { Die "没有产出 packages\web\dist\index.html" }
  Ok "构建完成"

  $dataDir = Join-Path $Dir "data"
  New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
  Ok "数据目录 $dataDir"

  # ---------- 启动脚本 ----------
  $nodeExe = (Get-Command node).Source
  $cmd = @"
@echo off
chcp 65001 >nul
cd /d "$Dir"
set NODE_ENV=production
set MCLINK_DATA_DIR=$dataDir
set MCLINK_PORT=$Port
"$nodeExe" "$Dir\packages\server\dist\index.js"
"@
  Write-Text (Join-Path $Dir "start-mclink.cmd") $cmd
  Ok "start-mclink.cmd 已生成"

  # ---------- 服务 ----------
  if ($Service) {
    $nssm = Get-Command nssm -ErrorAction SilentlyContinue
    if (-not $nssm) {
      Warn "没找到 nssm，跳过注册服务；装 nssm 后可手动注册，或直接跑 start-mclink.cmd"
    } else {
      Info "注册 Windows 服务 MCLink"
      & nssm stop MCLink *> $null
      & nssm remove MCLink confirm *> $null
      & nssm install MCLink "$nodeExe" "$Dir\packages\server\dist\index.js" | Out-Null
      & nssm set MCLink AppDirectory "$Dir" | Out-Null
      & nssm set MCLink AppEnvironmentExtra "NODE_ENV=production" "MCLINK_DATA_DIR=$dataDir" "MCLINK_PORT=$Port" | Out-Null
      & nssm set MCLink Start SERVICE_AUTO_START | Out-Null
      & nssm start MCLink | Out-Null
      Ok "服务已启动（services.msc 里可看到 MCLink）"
    }
  } else {
    Info "启动服务端（前台，Ctrl+C 停止）"
    $env:NODE_ENV = "production"
    $env:MCLINK_DATA_DIR = $dataDir
    $env:MCLINK_PORT = "$Port"
    Write-Host ""
    Write-Host "  打开 http://127.0.0.1:$Port/setup 走部署向导" -ForegroundColor Cyan
    Write-Host "  也可以另开窗口跑 start-mclink.cmd 后台常驻" -ForegroundColor Cyan
    Write-Host ""
    & $nodeExe (Join-Path $Dir "packages\server\dist\index.js")
  }
}
finally {
  Pop-Location
}

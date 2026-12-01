# MCLink 一键部署脚本（Windows Server / Windows 10+）
#
#   .\deploy\install.ps1                 # 安装到当前仓库并生成启动脚本
#   .\deploy\install.ps1 -InstallDir D:\MCLink
#   .\deploy\install.ps1 -Service        # 额外注册为 Windows 服务（需要 NSSM）
#
param(
    [string]$InstallDir = (Split-Path -Parent $PSScriptRoot),
    [int]$Port = 8787,
    [switch]$Service
)

$ErrorActionPreference = 'Stop'

function Write-Step($message) { Write-Host "[mclink] $message" -ForegroundColor Cyan }
function Write-Warn($message) { Write-Host "[mclink] $message" -ForegroundColor Yellow }
function Fail($message) { Write-Host "[mclink] $message" -ForegroundColor Red; exit 1 }

Write-Step '检查运行环境'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Fail '未找到 node，请先安装 Node.js 22 或更高版本：https://nodejs.org/' }

$nodeMajor = [int](& node -p "process.versions.node.split('.')[0]")
if ($nodeMajor -lt 22) { Fail "需要 Node.js 22 或更高（当前 $(& node -v)）" }

$pnpm = Get-Command pnpm -ErrorAction SilentlyContinue
if (-not $pnpm) {
    Write-Warn '未找到 pnpm，尝试用 corepack 启用'
    try { & corepack enable | Out-Null } catch { Fail 'corepack 不可用，请手动执行：npm i -g pnpm' }
    $pnpm = Get-Command pnpm -ErrorAction SilentlyContinue
    if (-not $pnpm) { Fail 'pnpm 仍然不可用，请执行：npm i -g pnpm' }
}

Set-Location $InstallDir

Write-Step '安装依赖'
& pnpm install
if ($LASTEXITCODE -ne 0) { Fail '依赖安装失败' }

Write-Step '构建后端与网页（首次会比较慢）'
& pnpm --filter @mclink/shared build
& pnpm --filter @mclink/server build
& pnpm --filter @mclink/web build
if ($LASTEXITCODE -ne 0) { Fail '构建失败' }

$dataDir = Join-Path $InstallDir 'data'
New-Item -ItemType Directory -Force -Path $dataDir | Out-Null

$startScript = Join-Path $InstallDir 'start-mclink.cmd'
$serverEntry = Join-Path $InstallDir 'packages\server\dist\index.js'
$content = @"
@echo off
chcp 65001 >nul
set MCLINK_DATA_DIR=$dataDir
set MCLINK_PORT=$Port
set NODE_ENV=production
node "$serverEntry"
"@
[System.IO.File]::WriteAllText($startScript, $content, (New-Object System.Text.UTF8Encoding $false))
Write-Step "已生成启动脚本：$startScript"

if ($Service) {
    $nssm = Get-Command nssm -ErrorAction SilentlyContinue
    if (-not $nssm) {
        Write-Warn '未找到 nssm，跳过服务注册。安装后重试：winget install NSSM.NSSM'
    } else {
        Write-Step '注册 Windows 服务 MCLink'
        & nssm stop MCLink 2>$null | Out-Null
        & nssm remove MCLink confirm 2>$null | Out-Null
        & nssm install MCLink (Get-Command node).Source $serverEntry
        & nssm set MCLink AppDirectory $InstallDir
        & nssm set MCLink AppEnvironmentExtra "MCLINK_DATA_DIR=$dataDir" "MCLINK_PORT=$Port" "NODE_ENV=production"
        & nssm set MCLink Start SERVICE_AUTO_START
        & nssm start MCLink
        Write-Step '服务已启动：Get-Service MCLink'
    }
}

Write-Step "安装完成。首次打开 http://127.0.0.1:$Port/setup 完成部署向导"
Write-Step '向导里可以设置站点名称、启动器名称、管理员账号与服务器地址'
if (-not $Service) { Write-Warn '未注册服务，双击 start-mclink.cmd 即可启动（关掉窗口会停止）' }

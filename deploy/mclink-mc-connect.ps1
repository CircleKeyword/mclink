<#
.SYNOPSIS
  把 Minecraft 服务端接进 MCLink（Windows）

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\mclink-mc-connect.ps1 -Site https://mc.example.com -McDir D:\mc\server

.EXAMPLE
  .\mclink-mc-connect.ps1 -Site https://mc.example.com -McDir F:\server -ServerKey J-xxxx
#>
param(
  [Parameter(Mandatory = $true)][string]$Site,
  [string]$McDir = ".",
  [string]$ServerKey = "",
  [int]$Port = 0,
  [switch]$SkipPlugin,
  [switch]$SkipStart
)

$ErrorActionPreference = "Stop"
$Site = $Site.TrimEnd('/')

function Info($m) { Write-Host "==> $m" -ForegroundColor Cyan }
function Ok($m)   { Write-Host "  OK $m" -ForegroundColor Green }
function Warn($m) { Write-Host "  !  $m" -ForegroundColor Yellow }
function Die($m)  { Write-Host "  X  $m" -ForegroundColor Red; exit 1 }

function Get-Text($url) {
  try { return (Invoke-WebRequest -UseBasicParsing -TimeoutSec 25 -Uri $url).Content } catch { return $null }
}

function Save-File($url, $dest) {
  try {
    Invoke-WebRequest -UseBasicParsing -TimeoutSec 300 -Uri $url -OutFile $dest
    return $true
  } catch { return $false }
}

# 写文件统一走 .NET（默认 UTF-8 无 BOM），避免 Set-Content 带 BOM
function Write-Text($path, $text) {
  $dir = Split-Path -Parent $path
  if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  [System.IO.File]::WriteAllText($path, $text, (New-Object System.Text.UTF8Encoding $false))
}

Push-Location
try {
  if (-not (Test-Path $McDir)) { Die "目录不存在: $McDir" }
  Set-Location $McDir
  if (-not (Test-Path "server.properties")) {
    Die "$((Get-Location).Path) 里没有 server.properties，确认这是 MC 服务端根目录"
  }

  Write-Host ""
  Write-Host "  MCLink 接入 Minecraft 服务端（Windows）" -ForegroundColor White
  Write-Host "  ───────────────────────────────────"
  Write-Host "  站点    $Site"
  Write-Host "  目录    $((Get-Location).Path)"
  Write-Host ""

  # ---------- 备份 + 配置 ----------
  $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
  Copy-Item "server.properties" "server.properties.bak-$stamp" -ErrorAction SilentlyContinue
  Ok "已备份 server.properties.bak-$stamp"

  $lines = [System.IO.File]::ReadAllLines((Join-Path (Get-Location) "server.properties"))
  $map = @{ "online-mode" = "true"; "enforce-secure-profile" = "false" }
  if ($Port -gt 0) { $map["server-port"] = "$Port" }

  $out = New-Object System.Collections.Generic.List[string]
  foreach ($line in $lines) {
    $matched = $false
    foreach ($k in $map.Keys) {
      if ($line -match "^\s*#?\s*$([regex]::Escape($k))\s*=") {
        $out.Add("$k=$($map[$k])"); $matched = $true; break
      }
    }
    if (-not $matched) { $out.Add($line) }
  }
  foreach ($k in $map.Keys) {
    $seen = $false
    foreach ($l in $out) { if ($l -match "^\s*$([regex]::Escape($k))\s*=") { $seen = $true; break } }
    if (-not $seen) { $out.Add("$k=$($map[$k])") }
  }
  Write-Text (Join-Path (Get-Location) "server.properties") (($out -join "`r`n") + "`r`n")
  Ok "online-mode=true、enforce-secure-profile=false"

  # ---------- authlib-injector ----------
  Info "下载 authlib-injector"
  $authlib = Join-Path (Get-Location) "authlib-injector.jar"
  $metaUrls = @(
    "https://authlib-injector.yushi.moe/artifact/latest.json",
    "https://bmclapi2.bangbang93.com/mirrors/authlib-injector/artifact/latest.json"
  )
  $dl = $null
  foreach ($m in $metaUrls) {
    $body = Get-Text $m
    if ($body) {
      try { $dl = ($body | ConvertFrom-Json).download_url } catch { $dl = $null }
      if ($dl) { break }
    }
  }
  if ($dl) {
    if (Save-File $dl "$authlib.tmp") {
      $sz = (Get-Item "$authlib.tmp").Length
      if ($sz -lt 100000) { Remove-Item "$authlib.tmp" -Force; Die "authlib-injector 体积异常（$sz B）" }
      Move-Item -Force "$authlib.tmp" $authlib
      Ok "authlib-injector.jar 就位（$sz 字节）"
    } else {
      Warn "下载失败，请手动下载 authlib-injector.jar 放到当前目录"
    }
  } else {
    Warn "拿不到元数据，请手动下载 authlib-injector.jar 放到当前目录"
  }

  # ---------- 插件 ----------
  if (-not $SkipPlugin) {
    Info "下载 MCLink 插件"
    if (-not (Test-Path "plugins")) { New-Item -ItemType Directory -Path "plugins" | Out-Null }
    $jarUrl = $null
    $rel = Get-Text "https://api.github.com/repos/CircleKeyword/mclink/releases/latest"
    if ($rel) {
      try {
        $asset = ($rel | ConvertFrom-Json).assets | Where-Object { $_.name -like "MCLink-*.jar" } | Select-Object -First 1
        if ($asset) { $jarUrl = $asset.browser_download_url }
      } catch { $jarUrl = $null }
    }
    if ($jarUrl) {
      $name = Split-Path -Leaf $jarUrl
      if (Save-File $jarUrl (Join-Path "plugins" $name)) {
        Ok "插件已放入 plugins\$name"
      } else {
        Warn "插件下载失败，请到 Release 页手动下载"
      }
    } else {
      Warn "拿不到插件下载地址，请到 Release 页手动下载 MCLink-*.jar 放进 plugins\"
    }
  }

  # ---------- 插件配置 ----------
  if (Test-Path "plugins") {
    Info "写插件配置 plugins\MCLink\config.yml"
    $yml = @"
# MCLink 插件配置
# api-url 必须和玩家启动器里填的站点地址一致
api-url: "$Site"
# 服务器密钥：站点「管理 → 部署与接入」页可复制
server-key: "$ServerKey"
timeout-ms: 5000
cache-seconds: 300
fail-open: false
service-name: "本站"
kick-message:
  - "&c你还没有在本服注册"
  - ""
  - "&f请打开 &b$Site&f 注册账号"
  - "&f或用本服启动器登录后直接进服"
"@
    Write-Text (Join-Path (Get-Location) "plugins\MCLink\config.yml") $yml
    if (-not $ServerKey) { Warn "server-key 还是空的，去 $Site 管理面板复制后填进来" }
    Ok "配置已写入"
  }

  # ---------- 启动脚本 ----------
  if (-not $SkipStart) {
    Info "生成 start-mclink.cmd"
    $serverJar = "server.jar"
    if (-not (Test-Path $serverJar)) {
      $candidate = Get-ChildItem -Filter *.jar |
        Where-Object { $_.Name -notmatch "installer|authlib" } |
        Select-Object -First 1
      if ($candidate) { $serverJar = $candidate.Name }
    }
    $cmd = @"
@echo off
chcp 65001 >nul
cd /d "%~dp0"
java -Dfile.encoding=UTF-8 -javaagent:authlib-injector.jar=$Site/api/yggdrasil -Xms4G -Xmx4G -jar $serverJar nogui
pause
"@
    Write-Text (Join-Path (Get-Location) "start-mclink.cmd") $cmd
    Ok "start-mclink.cmd 已生成（按需改 -Xms/-Xmx，或指定 java 全路径）"
  }

  # ---------- 冲突检查 ----------
  Get-ChildItem "plugins" -Filter "AuthMe*.jar" -ErrorAction SilentlyContinue | ForEach-Object {
    Warn "发现 plugins\$($_.Name) —— 它和 MCLink 的认证会打架，建议删掉（plugins\AuthMe 数据目录可留着备份）"
  }

  Write-Host ""
  Write-Host "  ────────────────────────────────────────────"
  Write-Host "  接入完成" -ForegroundColor Green
  Write-Host ""
  Write-Host "  改了的文件"
  Write-Host "    server.properties        online-mode=true"
  Write-Host "    authlib-injector.jar     已就位"
  Write-Host "    plugins\MCLink\          插件配置"
  Write-Host "    start-mclink.cmd         带 -javaagent 的启动脚本"
  Write-Host ""
  Write-Host "  接下来"
  Write-Host "    1. 停掉旧服务，双击 start-mclink.cmd 启动"
  Write-Host "    2. 面板（MCSM 等）里改「启动命令」，在 -jar 前面加："
  Write-Host "         -javaagent:authlib-injector.jar=$Site/api/yggdrasil"
  Write-Host "    3. 让玩家先用游戏内原名在 $Site 注册，再进服"
  Write-Host "    4. 已有存档的老服，用 import-uuids 把老 UUID 导回（见 README）"
  Write-Host ""
}
finally {
  Pop-Location
}

#!/usr/bin/env bash
# MCLink 一键部署脚本（Linux / macOS）
#
#   bash deploy/install.sh              # 交互式安装到当前目录
#   MCLINK_DIR=/opt/mclink bash deploy/install.sh
#
# 做的事：检查 Node → 安装依赖 → 构建 → 写入 systemd 服务（可选）→ 提示下一步。
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALL_DIR="${MCLINK_DIR:-$REPO_ROOT}"
PORT="${MCLINK_PORT:-8787}"
SERVICE_NAME="mclink"
ENABLE_SYSTEMD="${MCLINK_SYSTEMD:-ask}"

say() { printf '\033[36m[mclink]\033[0m %s\n' "$1"; }
warn() { printf '\033[33m[mclink]\033[0m %s\n' "$1"; }
die() { printf '\033[31m[mclink]\033[0m %s\n' "$1" >&2; exit 1; }

need() {
  command -v "$1" >/dev/null 2>&1 || die "缺少命令 $1，请先安装"
}

say "检查运行环境"
need node

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  die "需要 Node.js 22 或更高版本（当前 $(node -v)）"
fi

if ! command -v pnpm >/dev/null 2>&1; then
  warn "未找到 pnpm，尝试用 corepack 启用"
  corepack enable >/dev/null 2>&1 || die "corepack 不可用，请手动安装 pnpm：npm i -g pnpm"
fi

cd "$INSTALL_DIR"

say "安装依赖"
pnpm install --frozen-lockfile 2>/dev/null || pnpm install

say "构建后端与网页（首次会比较慢）"
pnpm --filter @mclink/shared build
pnpm --filter @mclink/server build
pnpm --filter @mclink/web build

mkdir -p data

if [ "$ENABLE_SYSTEMD" = "ask" ]; then
  if [ -d /etc/systemd/system ] && [ "$(id -u)" -eq 0 ]; then
    read -r -p "是否创建 systemd 服务（开机自启）？[y/N] " answer
    case "$answer" in
      y|Y) ENABLE_SYSTEMD=yes ;;
      *) ENABLE_SYSTEMD=no ;;
    esac
  else
    ENABLE_SYSTEMD=no
  fi
fi

if [ "$ENABLE_SYSTEMD" = "yes" ]; then
  [ "$(id -u)" -eq 0 ] || die "创建 systemd 服务需要 root 权限"
  UNIT=/etc/systemd/system/${SERVICE_NAME}.service
  say "写入 $UNIT"
  cat > "$UNIT" <<EOF
[Unit]
Description=MCLink server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$INSTALL_DIR
Environment=NODE_ENV=production
Environment=MCLINK_DATA_DIR=$INSTALL_DIR/data
Environment=MCLINK_PORT=$PORT
ExecStart=$(command -v node) $INSTALL_DIR/packages/server/dist/index.js
Restart=always
RestartSec=5
User=root

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable --now "$SERVICE_NAME"
  say "服务已启动：systemctl status $SERVICE_NAME"
  say "查看日志：journalctl -u $SERVICE_NAME -f"
else
  say "跳过 systemd，可用以下命令前台运行："
  printf '\n  cd %s && MCLINK_DATA_DIR=%s/data MCLINK_PORT=%s node packages/server/dist/index.js\n\n' "$INSTALL_DIR" "$INSTALL_DIR" "$PORT"
fi

HOST_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
say "安装完成。首次打开 http://${HOST_IP:-127.0.0.1}:$PORT/setup 完成部署向导"
say "向导里可以设置站点名称、启动器名称、管理员账号与服务器地址"

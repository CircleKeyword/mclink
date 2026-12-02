#!/usr/bin/env bash
# MCLink 服务端一键部署（Linux）
#
#   sudo bash mclink-server.sh --domain mc.example.com
#   sudo bash mclink-server.sh --port 8787 --dir /opt/mclink
#
# 做的事：装 Node 22 → 拉代码 → 装依赖 → 构建 → systemd →（可选）nginx + 证书
set -euo pipefail

DIR="/opt/mclink"
PORT="8787"
DOMAIN=""
BRANCH="main"
REPO="https://github.com/CircleKeyword/mclink.git"
WITH_SERVICE="1"
WITH_NGINX="0"

C_RESET=$'\033[0m'; C_INFO=$'\033[36m'; C_OK=$'\033[32m'; C_WARN=$'\033[33m'; C_ERR=$'\033[31m'
info() { echo "${C_INFO}==>${C_RESET} $*"; }
ok()   { echo "${C_OK}  ✓${C_RESET} $*"; }
warn() { echo "${C_WARN}  !${C_RESET} $*"; }
die()  { echo "${C_ERR}  ✗${C_RESET} $*" >&2; exit 1; }

usage() {
  cat <<'EOF'
用法: bash mclink-server.sh [选项]

  --dir DIR        安装目录（默认 /opt/mclink）
  --port PORT      监听端口（默认 8787）
  --domain DOMAIN  域名，如 mc.example.com；给了就自动配 nginx + Let's Encrypt
  --branch BRANCH  分支（默认 main）
  --repo URL       仓库地址（默认 GitHub 官方仓库）
  --no-service     不注册 systemd，只构建完打印手动启动命令
  --no-nginx       即使给了 --domain 也不配反代
  -h, --help       显示帮助
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DIR="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --domain) DOMAIN="$2"; shift 2 ;;
    --branch) BRANCH="$2"; shift 2 ;;
    --repo) REPO="$2"; shift 2 ;;
    --no-service) WITH_SERVICE="0"; shift ;;
    --no-nginx) WITH_NGINX="1"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "未知参数: $1（用 --help 看用法）" ;;
  esac
done

[ "$(id -u)" -eq 0 ] || die "请用 root 运行：sudo bash $0 ..."

echo
echo "  MCLink 服务端部署"
echo "  ─────────────────"
echo "  目录    $DIR"
echo "  端口    $PORT"
echo "  分支    $BRANCH"
if [ -n "$DOMAIN" ]; then echo "  域名    $DOMAIN"; fi
echo

# ---------------------------------------------------------------- 系统依赖
info "检查系统依赖"
if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq >/dev/null 2>&1 || warn "apt-get update 失败，继续"
  APT_PKGS=""
  command -v git >/dev/null 2>&1 || APT_PKGS="$APT_PKGS git"
  command -v curl >/dev/null 2>&1 || APT_PKGS="$APT_PKGS curl"
  command -v tar >/dev/null 2>&1 || APT_PKGS="$APT_PKGS tar"
  if [ -n "$APT_PKGS" ]; then
    info "安装基础包:$APT_PKGS"
    apt-get install -y -qq $APT_PKGS >/dev/null 2>&1 || die "基础包安装失败（git/curl/tar）"
  fi
fi
for c in git curl tar; do command -v "$c" >/dev/null 2>&1 || die "缺少 $c，请先安装"; done
ok "git $(git --version | awk '{print $3}')"

# ---------------------------------------------------------------- Node 22
need_node=1
if command -v node >/dev/null 2>&1; then
  major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  if [ "$major" -ge 22 ] 2>/dev/null; then
    need_node=0
    ok "Node $(node -v) 已满足"
  else
    warn "Node $(node -v) 版本过低（需要 >= 22.13）"
  fi
fi

if [ "$need_node" -eq 1 ]; then
  info "安装 Node.js 22（NodeSource）"
  if command -v apt-get >/dev/null 2>&1; then
    curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh \
      || die "下载 NodeSource 脚本失败，请检查网络"
    bash /tmp/nodesource_setup.sh >/dev/null 2>&1 || die "NodeSource 脚本执行失败"
    apt-get install -y -qq nodejs >/dev/null 2>&1 || die "nodejs 安装失败"
  else
    die "非 apt 系统，请手动安装 Node.js >= 22.13 后重新运行"
  fi
  command -v node >/dev/null 2>&1 || die "node 仍不可用"
  ok "Node $(node -v)"
fi

# pnpm
if ! command -v pnpm >/dev/null 2>&1; then
  info "启用 pnpm（corepack）"
  corepack enable >/dev/null 2>&1 || npm i -g pnpm >/dev/null 2>&1 || true
  corepack prepare pnpm@11 --activate >/dev/null 2>&1 || true
fi
command -v pnpm >/dev/null 2>&1 || die "pnpm 不可用，请手动 npm i -g pnpm"
ok "pnpm $(pnpm -v)"

# ---------------------------------------------------------------- 代码
info "获取代码到 $DIR"
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" fetch --depth 1 origin "$BRANCH" >/dev/null 2>&1 || die "git fetch 失败"
  git -C "$DIR" checkout -B "$BRANCH" "origin/$BRANCH" >/dev/null 2>&1 || die "git checkout 失败"
  ok "已更新到 origin/$BRANCH"
else
  mkdir -p "$(dirname "$DIR")"
  rm -rf "$DIR.tmp"
  git clone --depth 1 --branch "$BRANCH" "$REPO" "$DIR.tmp" >/dev/null 2>&1 \
    || die "git clone 失败（检查网络或 --repo）"
  rm -rf "$DIR"
  mv "$DIR.tmp" "$DIR"
  ok "已克隆"
fi
cd "$DIR"

# ---------------------------------------------------------------- 构建
info "安装依赖（第一次可能要几分钟）"
if ! pnpm install --frozen-lockfile 2>/dev/null; then
  warn "frozen-lockfile 失败，回退普通 install"
  pnpm install || die "依赖安装失败"
fi

info "构建 shared / server / web"
pnpm --filter @mclink/shared build || die "shared 构建失败"
pnpm --filter @mclink/server build || die "server 构建失败"
pnpm --filter @mclink/web build || die "web 构建失败"
[ -f "$DIR/packages/server/dist/index.js" ] || die "没有产出 packages/server/dist/index.js"
[ -f "$DIR/packages/web/dist/index.html" ] || die "没有产出 packages/web/dist/index.html"
ok "构建完成"

mkdir -p "$DIR/data"
ok "数据目录 $DIR/data"

# ---------------------------------------------------------------- systemd
if [ "$WITH_SERVICE" -eq 1 ] && command -v systemctl >/dev/null 2>&1 && [ -d /etc/systemd/system ]; then
  info "注册 systemd 服务 mclink"
  cat >/etc/systemd/system/mclink.service <<EOF
[Unit]
Description=MCLink server
After=network.target

[Service]
Type=simple
WorkingDirectory=$DIR
Environment=NODE_ENV=production
Environment=MCLINK_DATA_DIR=$DIR/data
Environment=MCLINK_PORT=$PORT
ExecStart=$(command -v node) $DIR/packages/server/dist/index.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable mclink >/dev/null 2>&1 || true
  systemctl restart mclink
  sleep 2
  if systemctl is-active --quiet mclink; then
    ok "服务已启动（systemctl status mclink 查看）"
  else
    warn "服务没起来，看日志: journalctl -u mclink -n 80 --no-pager"
  fi
else
  warn "跳过 systemd；手动启动命令："
  echo "    MCLINK_DATA_DIR=$DIR/data MCLINK_PORT=$PORT node $DIR/packages/server/dist/index.js"
fi

# ---------------------------------------------------------------- nginx
PUBLIC="http://$(hostname -I 2>/dev/null | awk '{print $1}'):$PORT"
if [ -n "$DOMAIN" ] && [ "$WITH_NGINX" -eq 0 ]; then
  info "配置 nginx + HTTPS（$DOMAIN）"
  if ! command -v nginx >/dev/null 2>&1; then
    apt-get install -y -qq nginx >/dev/null 2>&1 || warn "nginx 安装失败，跳过反代"
  fi
  if command -v nginx >/dev/null 2>&1; then
    mkdir -p /var/www/certbot
    cat >/etc/nginx/sites-available/mclink <<EOF
server {
    listen 80;
    server_name $DOMAIN;

    location /.well-known/acme-challenge/ { root /var/www/certbot; }

    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 300s;
        client_max_body_size 8g;
    }
}
EOF
    ln -sf /etc/nginx/sites-available/mclink /etc/nginx/sites-enabled/mclink
    rm -f /etc/nginx/sites-enabled/default
    nginx -t >/dev/null 2>&1 && systemctl reload nginx || warn "nginx 配置检查失败"
    ok "nginx 已反代到 127.0.0.1:$PORT"

    if ! command -v certbot >/dev/null 2>&1; then
      apt-get install -y -qq certbot python3-certbot-nginx >/dev/null 2>&1 || warn "certbot 安装失败"
    fi
    if command -v certbot >/dev/null 2>&1; then
      info "申请证书（需要 $DOMAIN 已解析到本机、80 端口对外开放）"
      if certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos \
           --register-unsafely-without-email --redirect >/tmp/certbot.log 2>&1; then
        ok "证书就绪，https://$DOMAIN 可用"
        PUBLIC="https://$DOMAIN"
      else
        warn "证书申请失败，看 /tmp/certbot.log；http 反代已生效"
        PUBLIC="http://$DOMAIN"
      fi
    fi
  fi
fi

# ---------------------------------------------------------------- 完成
cat <<EOF

  ────────────────────────────────────────────
  部署完成

  打开   $PUBLIC/setup
  数据   $DIR/data
  日志   journalctl -u mclink -f

  下一步
    1. 在向导里填站点名、MC 服务器地址、管理员账号
    2. 管理面板 → 站点设置 → 邮件服务（可选，开了注册才要邮箱验证码）
    3. 给 MC 服务端跑 mclink-mc-connect.sh --site $PUBLIC

EOF

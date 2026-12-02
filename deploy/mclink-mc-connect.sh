#!/usr/bin/env bash
# 把 Minecraft 服务端接进 MCLink（Linux / macOS）
#
#   sudo bash mclink-mc-connect.sh --site https://mc.example.com --mc-dir /home/mc/server
#
# 做的事：备份配置 → 打开 online-mode → 下载 authlib-injector → 装 MCLink 插件
#         → 写 plugins/MCLink/config.yml → 生成 start-mclink.sh
set -euo pipefail

SITE=""
MC_DIR="."
SERVER_KEY=""
MC_PORT="25565"
SKIP_PLUGIN="0"
SKIP_START="0"
REPO="CircleKeyword/mclink"

C_RESET=$'\033[0m'; C_INFO=$'\033[36m'; C_OK=$'\033[32m'; C_WARN=$'\033[33m'; C_ERR=$'\033[31m'
info() { echo "${C_INFO}==>${C_RESET} $*"; }
ok()   { echo "${C_OK}  ✓${C_RESET} $*"; }
warn() { echo "${C_WARN}  !${C_RESET} $*"; }
die()  { echo "${C_ERR}  ✗${C_RESET} $*" >&2; exit 1; }

usage() {
  cat <<'EOF'
用法: bash mclink-mc-connect.sh --site URL [选项]

  --site URL        MCLink 站点地址，如 https://mc.example.com（必填）
  --mc-dir DIR      MC 服务端目录（默认当前目录，必须有 server.properties）
  --server-key KEY  服务器密钥；不填则到站点「部署与接入」页复制，或先跑完再手填
  --port PORT       MC 监听端口（默认沿用 server.properties，否则 25565）
  --skip-plugin     只改认证配置，不下载插件 jar
  --skip-start      不生成 start-mclink.sh
  -h, --help        显示帮助
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --site) SITE="${2%/}"; shift 2 ;;
    --mc-dir) MC_DIR="$2"; shift 2 ;;
    --server-key) SERVER_KEY="$2"; shift 2 ;;
    --port) MC_PORT="$2"; shift 2 ;;
    --skip-plugin) SKIP_PLUGIN="1"; shift ;;
    --skip-start) SKIP_START="1"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "未知参数: $1（用 --help 看用法）" ;;
  esac
done

[ -n "$SITE" ] || die "必须给 --site，例如 --site https://mc.example.com"
[ -d "$MC_DIR" ] || die "目录不存在: $MC_DIR"
cd "$MC_DIR"
[ -f server.properties ] || die "$MC_DIR 里没有 server.properties，确认这是 MC 服务端根目录"

for c in curl awk sed grep; do command -v "$c" >/dev/null 2>&1 || die "缺少 $c"; done

echo
echo "  MCLink 接入 Minecraft 服务端"
echo "  ───────────────────────────"
echo "  站点    $SITE"
echo "  目录    $(pwd)"
echo

# ---------------------------------------------------------------- 备份 + 配置
STAMP="$(date +%Y%m%d-%H%M%S)"
cp -n server.properties "server.properties.bak-$STAMP" 2>/dev/null || true
ok "已备份 server.properties → server.properties.bak-$STAMP"

set_prop() {
  local key="$1" val="$2" file="$3"
  if grep -qE "^[#[:space:]]*${key}=" "$file"; then
    sed -i.bak -E "s|^[#[:space:]]*${key}=.*|${key}=${val}|" "$file" && rm -f "$file.bak"
  else
    printf '\n%s=%s\n' "$key" "$val" >>"$file"
  fi
}

set_prop "online-mode" "true" server.properties
set_prop "enforce-secure-profile" "false" server.properties
ok "online-mode=true、enforce-secure-profile=false"

if [ "$MC_PORT" != "25565" ]; then
  set_prop "server-port" "$MC_PORT" server.properties
  ok "server-port=$MC_PORT"
fi

# ---------------------------------------------------------------- authlib-injector
info "下载 authlib-injector"
AUTHLIB="authlib-injector.jar"
AUTHLIB_URL=""
for meta in \
  "https://authlib-injector.yushi.moe/artifact/latest.json" \
  "https://bmclapi2.bangbang93.com/mirrors/authlib-injector/artifact/latest.json"; do
  body="$(curl -fsSL --max-time 20 "$meta" 2>/dev/null || true)"
  if [ -n "$body" ]; then
    AUTHLIB_URL="$(printf '%s' "$body" | grep -o '"download_url"[[:space:]]*:[[:space:]]*"[^"]*"' | head -1 | sed -E 's/.*"([^"]*)"$/\1/')"
    if [ -n "$AUTHLIB_URL" ]; then break; fi
  fi
done
if [ -n "$AUTHLIB_URL" ]; then
  curl -fsSL --max-time 300 "$AUTHLIB_URL" -o "${AUTHLIB}.tmp" || die "下载 authlib-injector 失败"
  sz=$(wc -c <"${AUTHLIB}.tmp" | tr -d ' ')
  [ "$sz" -gt 100000 ] || die "authlib-injector 体积异常（${sz}B），可能下载到了错误页"
  mv "${AUTHLIB}.tmp" "$AUTHLIB"
  ok "authlib-injector 就绪（$(printf '%s' "$AUTHLIB_URL" | sed -E 's|.*/||')，${sz} 字节）"
else
  warn "拿不到 authlib-injector 元数据，请手动下载放到 $(pwd)/$AUTHLIB"
fi

# ---------------------------------------------------------------- 插件
if [ "$SKIP_PLUGIN" -eq 0 ]; then
  info "下载 MCLink 插件"
  mkdir -p plugins
  JAR_URL=""
  rel="$(curl -fsSL --max-time 20 "https://api.github.com/repos/$REPO/releases/latest" 2>/dev/null || true)"
  if [ -n "$rel" ]; then
    JAR_URL="$(printf '%s' "$rel" | grep -o '"browser_download_url"[[:space:]]*:[[:space:]]*"[^"]*MCLink-[^"]*\.jar"' | head -1 | sed -E 's/.*"([^"]*)"$/\1/')"
  fi
  if [ -n "$JAR_URL" ]; then
    JAR_NAME="$(printf '%s' "$JAR_URL" | sed -E 's|.*/||')"
    curl -fsSL --max-time 300 "$JAR_URL" -o "plugins/$JAR_NAME" || die "下载插件失败"
    ok "插件已放入 plugins/$JAR_NAME"
  else
    warn "拿不到最新插件下载地址，请到 Release 页手动下载 MCLink-*.jar 放进 plugins/"
  fi
fi

# ---------------------------------------------------------------- 插件配置
if [ -d plugins ]; then
  info "写插件配置 plugins/MCLink/config.yml"
  mkdir -p plugins/MCLink
  cat >plugins/MCLink/config.yml <<EOF
# MCLink 插件配置
# api-url 必须和玩家启动器里填的站点地址一致
api-url: "$SITE"
# 服务器密钥：站点「管理 → 部署与接入」页可复制
server-key: "$SERVER_KEY"
timeout-ms: 5000
cache-seconds: 300
fail-open: false
service-name: "本站"
kick-message:
  - "&c你还没有在本服注册"
  - ""
  - "&f请打开 &b$SITE&f 注册账号"
  - "&f或用本服启动器登录后直接进服"
EOF
  [ -n "$SERVER_KEY" ] || warn "server-key 还是空的，去 $SITE 管理面板复制后填进来"
  ok "配置已写入"
fi

# ---------------------------------------------------------------- 启动脚本
if [ "$SKIP_START" -eq 0 ]; then
  info "生成 start-mclink.sh"
  JAVA_BIN="java"
  if [ -n "${JAVA_HOME:-}" ] && [ -x "$JAVA_HOME/bin/java" ]; then
    JAVA_BIN="$JAVA_HOME/bin/java"
  elif command -v java >/dev/null 2>&1; then
    JAVA_BIN="$(command -v java)"
  else
    warn "没找到 java，脚本里先用 java，记得改 JAVA"
  fi
  [ -f server.jar ] && JAR_NAME="server.jar" || JAR_NAME="$(ls -1 *.jar 2>/dev/null | grep -viE 'installer|authlib' | head -1 || echo server.jar)"

  cat >start-mclink.sh <<EOF
#!/usr/bin/env bash
# 由 mclink-mc-connect.sh 生成：带 Yggdrasil 注入的启动脚本
cd "\$(dirname "\$0")"
JAVA="\${JAVA:-$JAVA_BIN}"
exec "\$JAVA" \\
  -Dfile.encoding=UTF-8 \\
  -javaagent:authlib-injector.jar=$SITE/api/yggdrasil \\
  -Xms4G -Xmx4G \\
  -jar "$JAR_NAME" nogui
EOF
  chmod +x start-mclink.sh
  ok "start-mclink.sh 已生成（按需改 -Xms/-Xmx）"
fi

# ---------------------------------------------------------------- 检查冲突插件
for f in plugins/AuthMe*.jar plugins/AuthMe-*.jar; do
  [ -e "$f" ] || continue
  warn "发现 $f —— 它和 MCLink 的认证会打架，建议删掉（数据目录 plugins/AuthMe 可以留着备份）"
done

# ---------------------------------------------------------------- 完成
cat <<EOF

  ────────────────────────────────────────────
  接入完成

  改了的文件
    server.properties        online-mode=true
    authlib-injector.jar     已就位
    plugins/MCLink/          插件配置
    start-mclink.sh          带 -javaagent 的启动脚本

  接下来
    1. 停掉旧服务，用 ./start-mclink.sh 启动（或用面板启动，见下）
    2. 面板（Pterodactyl / MCSM 等）里改「启动命令」，在 -jar 前面加：
         -javaagent:authlib-injector.jar=$SITE/api/yggdrasil
    3. 让玩家先用游戏内原名在 $SITE 注册，再进服
    4. 已有存档的老服，用 import-uuids 把老 UUID 导回（见 README）

EOF

# 部署 MCLink

MCLink 是一个单进程的 Node.js 服务：网页、论坛、API、Yggdrasil 认证、整合包分发都在里面。
数据只有一个目录（默认 `data/`），备份就是打包这个目录。

```
data/
├── config.json     站点配置 + 密钥（服务器密钥、会话密钥）
├── mclink.db       SQLite：用户、会话、论坛、整合包索引、审计日志
├── packs/          整合包文件（按 slug/版本 分层）
└── tmp/            上传临时文件
```

## 三种方式

| 方式 | 适合 | 命令 |
| --- | --- | --- |
| 一键脚本（Linux） | 有 Node 22 的 VPS | `bash deploy/install.sh` |
| 一键脚本（Windows） | Windows Server / 家用机 | `.\deploy\install.ps1` |
| Docker Compose | 想要干净隔离 | `docker compose -f deploy/docker-compose.yml up -d --build` |

都装完之后打开 `http://<服务器>:8787/setup`，走一遍部署向导：
站点名称、公开地址、启动器名称、Minecraft 地址、管理员账号。
**启动器名称留空**时会按公开地址自动生成 `<域名> 启动器`。

## 手动部署

```bash
git clone https://github.com/mclink/mclink.git
cd mclink
corepack enable
pnpm install
pnpm build

export MCLINK_DATA_DIR=$PWD/data
export MCLINK_PORT=8787
node packages/server/dist/index.js
```

需要 Node.js 22.13+（后端用了内置的 `node:sqlite`，不需要编译原生模块）。

### 常用环境变量

| 变量 | 说明 |
| --- | --- |
| `MCLINK_DATA_DIR` | 数据目录，默认 `./data` |
| `MCLINK_PORT` / `MCLINK_HOST` | 监听端口/地址，默认 `8787` / `0.0.0.0` |
| `MCLINK_PUBLIC_URL` | 覆盖站点公开地址（如 `https://mc.example.com`） |
| `MCLINK_WEB_DIST` | 前端产物目录，默认自动找 `packages/web/dist` |
| `MCLINK_SERVER_KEY` | 覆盖服务器密钥（插件用它调 `/api/mc/verify`） |
| `MCLINK_LOG_LEVEL` | `debug` / `info` / `warn` / `error` |

## 命令行工具

```bash
node packages/server/dist/cli.js info     # 看当前配置、数据目录、服务器密钥
node packages/server/dist/cli.js setup    # 不开浏览器，直接在终端完成初始化
```

`info` 输出的服务器密钥就是要填进插件 `config.yml` 的 `server-key`。

## 反向代理与 HTTPS

见 [deploy/nginx.conf.example](nginx.conf.example)。两个必须注意的点：

1. `client_max_body_size` 要够大（整合包可能几百 MB）。
2. 站点的「站点公开地址」必须和外部访问地址完全一致，否则启动器里 Yggdrasil 的 `apiRoot` 会指错。

## 升级

```bash
git pull
pnpm install
pnpm build
systemctl restart mclink     # 或 docker compose restart
```

数据库结构变更会在启动时自动迁移；升级前建议先备份 `data/`。

## 备份

```bash
tar czf mclink-$(date +%F).tar.gz data/
```

Windows：

```powershell
Compress-Archive -Path data -DestinationPath "mclink-$(Get-Date -Format yyyy-MM-dd).zip"
```

## 多实例

每个实例用独立的 `MCLINK_DATA_DIR` 和端口即可，进程之间不共享状态。

## 常见问题

**启动器连不上 / 一直显示离线**
`MCLINK_PUBLIC_URL` 与实际访问地址不一致，或反代没传 `X-Forwarded-Proto`。

**整合包上传 413**
反代的 `client_max_body_size` 太小，或用了 Cloudflare 免费版（100 MB 限制）。

**玩家进服提示未注册**
插件 `config.yml` 的 `server-key` 填错了，或者 `api-url` 指向了别的实例。用 `/mclink check <玩家名>` 排查。

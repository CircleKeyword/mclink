# MCLink

**给 Minecraft 服务器用的一体化玩家入口**：启动器 + 论坛 + 账号中心 + 整合包分发 + 第三方认证。

我用DeepSeek写的一个小东西（
release放的是客户端

玩家只做一件事——打开启动器，填服务器地址，登录，点「启动游戏」。
剩下的（下载整合包、检查更新、注入登录、进服）都由 MCLink 完成。

> 未注册的玩家进服会被明确告知「去这里注册」并踢出，而不是看到一个莫名其妙的登录失败。

![启动器](docs/screenshots/launcher.png)

启动器里点「启动游戏」后的实际结果——Minecraft 1.20.1 + Fabric，账号通过本站 Yggdrasil 认证：

![游戏启动成功](docs/screenshots/game-launched.png)

Forge 同样开箱可用（1.20.1 + Forge 47.3.0，左下角是 Forge 版本信息）：

![Forge 启动成功](docs/screenshots/forge-launched.png)

## 功能

**启动器（Windows / Linux）**

- 左侧内嵌论坛，右侧整合包面板，Ant Design 风格，与网页端同一套账号
- 按 SHA-1 增量同步整合包：只下载变化的文件，清单外的旧文件自动清理
- 自带 Minecraft 启动核心：版本清单、库、资源文件、natives 全部自动下载（默认走 BMCLAPI 镜像）
- 支持 vanilla / Fabric / Quilt / Forge，自动挑选合适版本的 Java
- Forge 首次启动会自动跑官方安装器（带 SHA-1 校验，镜像坏包会回退到官方源）
- 登录用 OAuth2 授权码 + PKCE + 回环回调，浏览器登录一次，token 加密存在本地

**网页与论坛**

- 首页：服务器在线状态（真实 Query 协议）、推荐整合包、最新讨论
- 论坛：版块、主题、Markdown 发帖、置顶/锁定、软删除、分页
- 个人中心：角色名、邮箱、改密码、Yggdrasil 认证信息（供 HMCL / PCL2 等第三方启动器接入）
- 整合包中心：版本历史、文件清单（SHA-1 可复制）、逐个下载

**管理员**

- 可视化部署向导：站点名称、启动器名称、服务器地址、管理员账号，网页上点几下就完成
- 管理面板：用户管理、整合包上传（zip 拖进去就行）、站点设置、部署与接入信息、审计日志
- 上传 zip 自动安全解压、剥离唯一顶层目录、逐文件计算 SHA-1 生成清单

**认证**

- 自研 Yggdrasil 服务端，兼容 authlib-injector
- 服务端挂 `-javaagent:authlib-injector.jar=<站点>/api/yggdrasil`，`online-mode=true`
- 配套 Paper 插件：未注册玩家进服时提示注册地址并踢出
- UUID 与离线模式一致（`OfflinePlayer:<name>` 的 MD5 v3），不用担心老存档里的玩家数据对不上

![首页](docs/screenshots/home.png)

论坛与整合包详情：

| 论坛 | 整合包 |
| --- | --- |
| ![论坛](docs/screenshots/forum.png) | ![整合包详情](docs/screenshots/pack-detail.png) |

管理面板（整合包上传、版本发布）：

![管理面板](docs/screenshots/admin-packs.png)

## 快速开始

需要 Node.js 22.13+。数据库用内置的 `node:sqlite`，不需要编译任何原生模块。

```bash
git clone https://github.com/mclink/mclink.git
cd mclink
corepack enable
pnpm install
pnpm build
pnpm start
```

打开 <http://127.0.0.1:8787/setup>，跟着向导填：

1. 站点名称、站点公开地址（比如 `https://mc.example.com`）
2. Minecraft 服务器地址与端口、游戏版本、启动器名称（留空则按域名自动生成）
3. 管理员账号密码

完成后就能进论坛、上传整合包、在管理面板里看到部署信息。

一键部署脚本：

```bash
bash deploy/install.sh                                   # Linux / macOS
.\deploy\install.ps1 -Service                            # Windows（注册为服务）
docker compose -f deploy/docker-compose.yml up -d --build # Docker
```

详细说明见 [deploy/README.md](deploy/README.md)。

## 接入 Minecraft 服务器

1. 服务端装 [authlib-injector](https://github.com/yushijinhun/authlib-injector)，启动参数加
   `-javaagent:authlib-injector.jar=<站点地址>/api/yggdrasil`
2. `server.properties` 里 `online-mode=true`
3. 把 `packages/plugin` 编出来的 jar 丢进 `plugins/`，在 `config.yml` 里填站点地址与服务器密钥
   （管理面板 →「部署与接入」→ 服务器密钥）

管理面板的「部署与接入」页会把这几段配置直接拼好，复制粘贴即可。详见 [docs/PLUGIN.md](docs/PLUGIN.md)。

## 打包启动器

```bash
pnpm --filter @mclink/launcher build
pnpm --filter @mclink/launcher dist:win     # 或 dist:linux
```

产物在 `packages/launcher/release/`。仓库的 GitHub Actions 会在打 tag 时自动构建 Windows/Linux 安装包并挂到 Release。

## 仓库结构

```
packages/
├── shared/    共享类型与 zod 校验（前后端同一套）
├── server/    Fastify 5：网页/API/Yggdrasil/整合包分发（SQLite）
├── web/       React 18 + Ant Design 5 的网页与论坛
├── launcher/  Electron 启动器（主进程 + 渲染层）
└── plugin/    Paper 插件（未注册玩家提示 + 踢出）
deploy/        安装脚本、Dockerfile、systemd、nginx 示例
docs/          架构、API、整合包格式、插件、贡献指南
```

## 开发

```bash
pnpm dev:server     # 后端 http://127.0.0.1:8787
pnpm dev:web        # 网页 http://127.0.0.1:5173（自动代理到后端）
pnpm dev:launcher   # 启动器（Vite + Electron）
pnpm typecheck
pnpm test
```

首次跑 `pnpm dev:server` 会生成 `data/config.json` 与 `data/mclink.db`，然后访问 `/setup` 初始化。

## 文档

- [架构说明](docs/ARCHITECTURE.md)
- [HTTP API](docs/API.md)
- [整合包格式与增量更新](docs/PACKS.md)
- [服务端插件](docs/PLUGIN.md)
- [部署](deploy/README.md)
- [贡献指南](docs/CONTRIBUTING.md)

## 安全说明

- 密码用 scrypt 存储（N=16384, r=8, p=1），会话 token 只存 SHA-256
- 整合包解压时做 zip-slip 校验，拒绝 `..`、绝对路径、Windows 保留名
- 启动器本地 token 用 Electron `safeStorage` 加密
- 服务器密钥只出现在插件的 `config.yml` 里，管理面板只显示首尾各 4 位
- 部署到公网请务必上 HTTPS：启动器、OAuth 回调、authlib 都依赖正确的公开地址

## 发布到 GitHub

仓库里已经带了 CI 与 Release 工作流，推到 GitHub 就能用：

```bash
cd mclink
git init -b main
git add -A
git commit -m "feat: MCLink 首个版本"

# 用 GitHub CLI 建仓库并推送
gh repo create mclink --public --source=. --push

# 或者手动：先在网页上建空仓库，再
git remote add origin https://github.com/<你的用户名>/mclink.git
git push -u origin main
```

打 tag 会自动构建 Windows/Linux 安装包与插件 jar 并挂到 Release：

```bash
git tag v0.1.0
git push origin v0.1.0
```

注意 `pnpm-lock.yaml` 必须一起提交，CI 用的是 `--frozen-lockfile`。

## 许可

MIT，见 [LICENSE](LICENSE)。

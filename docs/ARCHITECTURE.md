# 架构说明

MCLink 是一个 pnpm workspace 单仓，五个包各管一件事。

```
packages/shared     类型 + zod 校验，前后端共用
packages/server     Fastify 5 单体后端（网页 API、Yggdrasil、整合包分发）
packages/web        React 18 + Ant Design 5 的网页与论坛
packages/launcher   Electron 启动器（主进程 + 渲染层）
packages/plugin     Paper 插件（未注册玩家提示 + 踢出）
```

## 一次完整流程

```
玩家打开启动器
   │  填服务器地址
   ▼
GET /api/public/config        拿到站点名、启动器名、整合包列表
   │
   │  点登录 → 打开系统浏览器
   ▼
GET /api/oauth/authorize?...  （未登录 → /login?next=...）
   │  授权后 302 回 http://127.0.0.1:<随机>/callback?code=...
   ▼
POST /api/oauth/token        code + PKCE verifier → access_token
   │
   ├─ GET /api/packs/:slug/manifest          比对本地 SHA-1，增量下载
   │
   └─ 点「启动游戏」
        POST /api/mc/token     Bearer → Yggdrasil 会话（accessToken/clientToken/uuid）
        GET  authlib-injector 下载并校验 → libraries/authlib-injector.jar
        下载客户端（版本 JSON、库、assets、natives）
        java -javaagent:authlib-injector.jar=<站点>/api/yggdrasil ...
```

游戏启动后，客户端带着 authlib 注入的 Yggdrasil 地址去登录，服务端（也挂了 authlib）反向调用本服务的
`/api/yggdrasil/sessionserver/session/minecraft/hasJoined` 校验身份，完成正版化登录。

未注册的人直接开原版客户端连服务器：插件在 `AsyncPlayerPreLoginEvent` 里调 `/api/mc/verify`，
发现查不到这个角色名，就带着注册地址把他踢出去。

## 后端分层

| 目录 | 职责 |
| --- | --- |
| `src/routes/*` | 只做 HTTP 层：取参数、校验、调 service、拼响应 |
| `src/services/*` | 业务逻辑与 SQL，不依赖 `request`/`reply` |
| `src/lib/*` | 通用工具：密码、错误、会话 cookie、上传、路径、日志 |
| `src/config.ts` | `data/config.json` 的读写与默认值 |
| `src/db.ts` | `node:sqlite` 连接、建表、迁移、seed |

约定：路由里不写 SQL，service 里不抛 HTTP 概念（用 `ApiError` 表达状态码）。

### 数据表

| 表 | 说明 |
| --- | --- |
| `users` | 账号、角色、状态、`mc_name`、`mc_uuid` |
| `sessions` | 不透明 token 的 SHA-256、过期时间、来源（web/api/oauth） |
| `oauth_clients` / `oauth_codes` | 启动器 OAuth 客户端与 5 分钟授权码 |
| `yggdrasil_tokens` | 游戏用 accessToken（7 天）、clientToken |
| `mc_joins` | `serverId + username → token`，2 分钟有效，供 `hasJoined` |
| `categories` / `threads` / `posts` | 论坛，帖子带楼层号与软删除 |
| `packs` / `pack_versions` | 整合包与版本，manifest JSON 存在版本行里 |
| `audit_log` | 管理操作留痕 |

UUID 用 `UUID.nameUUIDFromBytes("OfflinePlayer:" + name)` 的等价实现（MD5 + version 3 + variant 位），
和服务端离线模式的 UUID 一致，老存档里的玩家数据不会错位。

## 整合包分发

```
管理员上传 zip
  → 安全解压（zip-slip 校验、剥唯一顶层目录、忽略 __MACOSX/.DS_Store）
  → 逐文件 sha1
  → manifest JSON 存 DB
  → 文件落在 data/packs/<slug>/<version>/
  → 静态服务 /packs/files/<slug>/<version>/<path>
```

启动器按 manifest 比对本地 SHA-1：相同跳过、不同重下、清单外删除。完整格式见 [PACKS.md](PACKS.md)。

## 启动器主进程

| 文件 | 职责 |
| --- | --- |
| `main/index.ts` | 窗口、单实例、菜单、启动顺序 |
| `main/ipc.ts` | 所有 ipcMain 通道 + 论坛分区 cookie 注入 |
| `main/api.ts` | 调后端 HTTP（Bearer 或 x-server-key） |
| `main/oauth.ts` | PKCE + 127.0.0.1 回环接收授权码 |
| `main/pack.ts` | 整合包增量同步 |
| `main/minecraft.ts` | 版本清单、库、assets、natives、JVM 参数、启动进程 |
| `main/java.ts` | 探测本机 Java 并挑选符合大版本的那个 |
| `main/authlib.ts` | 下载并校验 authlib-injector |
| `main/config.ts` | settings.json 与加密后的账号文件 |

渲染层与主进程只通过 `src/shared/ipc.ts` 里声明的 `LauncherApi` 通信，preload 用 `contextBridge` 暴露
`window.mclink`，渲染层拿不到 Node 能力。

窗口里左侧是 `<webview src="{publicUrl}/forum" partition="persist:mclink-forum">`。
登录后主进程把 `mclink_session` cookie 写进这个分区，所以内嵌论坛天然是登录态。

## 前端

- `SessionProvider` 同时支持 Bearer token（网页登录）和 cookie（内嵌 webview），
  所以同一套页面既能当独立网站，也能被启动器嵌进去。
- 主题色来自后端 `branding.themeColor`，站点名/启动器名/logo 全由服务端下发，
  改配置不用重新构建前端。

## 扩展点

- 新的承载器（Forge / NeoForge）：在 `shared/types.ts` 的 `LoaderType` 里加枚举，
  `minecraft.ts` 里补一个 profile 合并分支。
- 新的认证方式：`services/yggdrasil.ts` 是唯一出口，换实现不影响路由层。
- 新的登录客户端：在 `oauth_clients` 里加一行，`redirect` 支持 `*` 通配。

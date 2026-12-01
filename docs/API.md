# HTTP API

统一前缀 `/api`。响应是 JSON；错误统一为：

```json
{ "error": "forbidden", "message": "需要管理员权限", "details": null }
```

认证两种方式，二选一：

- `Authorization: Bearer <token>`（启动器、第三方客户端）
- Cookie `mclink_session`（网页）

`/api/yggdrasil/*` 是例外：错误格式遵循 Yggdrasil 规范 `{error: "ForbiddenOperationException", errorMessage: "..."}`。

未完成部署向导时，除 `/api/setup/*`、`/api/public/*`、`/api/health` 外一律返回 409 `not_initialized`。

## 公开

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 存活检查 |
| GET | `/api/public/config` | 站点名、启动器名、主题色、整合包列表、特性开关 |
| GET | `/api/public/status` | Minecraft 服务器状态（协议级 Query，30 秒缓存） |
| GET | `/api/public/stats` | 注册玩家数、主题/帖子数、整合包数量与体积 |
| GET | `/api/setup/status` | 是否已初始化、建议的公开地址 |

## 部署

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/setup/complete` | 一次性初始化：站点信息 + 管理员账号 |
| POST | `/api/setup/init` | 已废弃，等同上一行的旧别名 |

## 账号

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/auth/register` | 注册（10 次/分钟/IP） |
| POST | `/api/auth/login` | 登录，返回 `{token, expiresAt, user}` |
| POST | `/api/auth/logout` | 退出 |
| GET | `/api/auth/me` | 当前用户，未登录返回 `{user: null}` |
| PATCH | `/api/auth/profile` | 改角色名/邮箱 |
| POST | `/api/auth/password` | 改密码 |

## OAuth（启动器登录）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/oauth/info` | 授权端点、token 端点、支持的 scope 与 PKCE 方法 |
| GET | `/api/oauth/authorize` | 授权；浏览器访问未登录时 302 到 `/login?next=...` |
| POST | `/api/oauth/token` | `grant_type=authorization_code` + `code_verifier` |

支持的 scope：`openid`、`profile`、`mc`、`forum`。

## 论坛

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/forum/categories` | 版块列表（含主题/帖子数） |
| GET | `/api/forum/threads` | `category`、`q`、`page`、`pageSize`、`authorId` |
| POST | `/api/forum/threads` | 发主题 |
| GET | `/api/forum/threads/:id` | 主题详情 + 分页帖子（`page`） |
| POST | `/api/forum/threads/:id/posts` | 回复 |
| PATCH | `/api/forum/threads/:id` | 置顶/锁定（管理员或版主） |
| DELETE | `/api/forum/threads/:id` | 删除主题（管理员或版主） |
| PATCH | `/api/forum/posts/:id` | 编辑（作者本人或管理员） |
| DELETE | `/api/forum/posts/:id` | 软删除 |
| GET | `/api/forum/stats` | 主题数、帖子数、成员数 |

## 整合包

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/packs` | 已发布整合包列表 |
| GET | `/api/packs/:slug` | 详情 + 版本历史（只含已发布版本） |
| GET | `/api/packs/:slug/manifest` | 最新版本清单；`?version=` 指定版本 |
| GET | `/packs/files/:slug/:version/*` | 整合包文件（静态） |

## Yggdrasil

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/yggdrasil` | 元信息（服务名、实现名、链接） |
| POST | `/api/yggdrasil/authserver/authenticate` | 账号密码换 token |
| POST | `/api/yggdrasil/authserver/refresh` | 续期（旧 token 作废） |
| POST | `/api/yggdrasil/authserver/validate` | 校验 token |
| POST | `/api/yggdrasil/authserver/invalidate` | 注销 token |
| POST | `/api/yggdrasil/sessionserver/session/minecraft/join` | 客户端进服时登记（2 分钟有效） |
| GET | `/api/yggdrasil/sessionserver/session/minecraft/hasJoined` | 服务端校验，未找到返回 **204** |
| GET | `/api/yggdrasil/sessionserver/session/minecraft/profile/:uuid` | 玩家档案 |

## 游戏客户端辅助

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/mc/verify` | 插件用；需 `x-server-key`；`{username}` → `{registered, uuid, registeredAt}` |
| POST | `/api/mc/token` | 已登录用户换 Yggdrasil 会话给启动器 |
| GET | `/api/mc/server` | 服务器状态 |

## 管理（全部要求 admin）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/admin/overview` | 概览统计 + 最近操作 |
| GET | `/api/admin/users` | 用户列表（`q`、分页） |
| PATCH | `/api/admin/users/:id` | 改角色/状态/角色名/重置密码 |
| DELETE | `/api/admin/users/:id` | 删除用户 |
| GET | `/api/admin/packs` | 全部整合包（含未发布版本） |
| POST | `/api/admin/packs` | multipart 上传：创建整合包 + 首个版本 |
| POST | `/api/admin/packs/:slug/versions` | multipart 上传新版本 |
| PATCH | `/api/admin/packs/:slug` | 改名称/简介/配置 |
| DELETE | `/api/admin/packs/:slug` | 删除整合包 |
| PATCH | `/api/admin/packs/versions/:id` | 发布/设为最新 |
| DELETE | `/api/admin/packs/versions/:id` | 删除版本 |
| GET / PUT | `/api/admin/settings` | 站点设置（`{settings: {...}}`） |
| GET | `/api/admin/deployment` | 部署信息（数据目录、公开地址、密钥掩码） |
| GET | `/api/admin/audit` | 审计日志 |

上传整合包的 multipart 字段：`file`（zip）、`slug`、`name`、`version`、`description`、`minecraft`、
`loaderType`（`vanilla`/`fabric`/`quilt`）、`loaderVersion`、`javaMajor`、`notes`、`publish`、`makeLatest`。

## 其他

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/downloads/authlib-injector.jar` | 若管理员把 jar 放在 `data/downloads/` 则直接下发 |

## 速率限制

- 全局 1200 次/分钟/IP（本机回环地址不受限）
- 登录、注册各 10 次/分钟/IP

超限返回 429 `{error: "rate_limited"}`。

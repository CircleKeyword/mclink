# 服务端插件

插件只做一件事：**在玩家进服前确认这个角色名在 MCLink 注册过；没注册就告诉他去哪注册，然后踢掉。**

它不处理注册、不存密码、不生成 UUID——这些都在 MCLink 服务端完成。

## 安装

1. 服务端装好 [authlib-injector](https://github.com/yushijinhun/authlib-injector)，启动参数加：

   ```
   -javaagent:authlib-injector.jar=https://mc.example.com/api/yggdrasil
   ```

2. `server.properties` 里 `online-mode=true`（必须是 true，否则服务端不做身份校验）

3. 把 `MCLink-0.1.0.jar` 放进 `plugins/`，重启后在 `plugins/MCLink/config.yml` 里填：

   ```yaml
   api-url: https://mc.example.com      # 站点公开地址
   server-key: 从管理面板「部署与接入」复制
   ```

4. 执行 `/mclink reload` 应用配置。

第一次启动会生成 `config.yml`，`server-key` 是空的——填上之前验证接口会返回 401。

## 工作原理

```
玩家连入
  ↓
AsyncPlayerPreLoginEvent（LOWEST 优先级）
  ↓
POST {api-url}/api/mc/verify   headers: x-server-key
  body: {"username": "Notch"}
  ↓
{ "registered": true,  "uuid": "...", "registeredAt": "..." }   → 放行
{ "registered": false, "uuid": null }                            → 提示 + 踢出
```

结果会缓存：已注册的按 `cache-seconds` 缓存，未注册的只缓存 15 秒（这样刚注册完的玩家能马上进服）。

## 配置项

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `api-url` | `http://127.0.0.1:8787` | MCLink 站点地址，不要带尾斜杠 |
| `server-key` | 空 | 管理面板里的服务器密钥 |
| `timeout-ms` | `5000` | 单次请求超时 |
| `cache-seconds` | `300` | 已注册玩家结果缓存时长 |
| `fail-open` | `false` | 认证服务挂掉时是否放行（默认拒绝） |
| `service-name` | `本站` | 提示里显示的站点名 |
| `kick-message` | 见下 | 支持 `&` 颜色码与占位符 |

默认踢出提示：

```yaml
kick-message:
  - '&c你还没有在这里注册账号'
  - ''
  - '&7请打开启动器注册，或在浏览器访问：'
  - '&b{site}'
  - ''
  - '&7注册后重新连接即可进入服务器'
```

占位符：`{site}` 站点地址、`{launcher}` 启动器名、`{player}` 玩家名、`{service}` 站点名。

## 命令

| 命令 | 说明 |
| --- | --- |
| `/mclink reload` | 重载配置并清缓存 |
| `/mclink check <玩家名>` | 查这个角色名注册过没有 |

权限：`mclink.admin`（默认给 OP）。

## fail-open 怎么选

- `false`（默认）：认证服务连不上就不让进，安全。
- `true`：认证服务挂了也放行。适合已经有其它白名单机制、更在乎可用性的场景。

服务重启期间玩家被挡在外面通常只是一两秒的事，所以默认选了 `false`。

## 排查

**所有人进服都被踢**
→ `server-key` 填错（控制台会打印「服务器密钥不正确」），或 `api-url` 指向了别的实例。

**`/mclink check` 说没注册，但玩家确实注册了**
→ 检查玩家注册时填的角色名与游戏里用的名字是否一致（大小写不敏感，但不允许空格）。

**多人同时进服时很慢**
→ 提高 `cache-seconds`；插件默认会并发请求，不会串行阻塞。

## 自己编译

```bash
cd packages/plugin
mvn clean package
# 产物 target/MCLink-0.1.0.jar
```

需要 JDK 17+。仓库的 CI 会自动编译并把 jar 传到 Release。

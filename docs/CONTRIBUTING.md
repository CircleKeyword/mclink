# 贡献指南

欢迎提 issue 和 PR。这个项目的目标是：**服主部署一次，玩家只用启动器就能进服。**

## 环境

- Node.js 22.13+
- pnpm 10+（`corepack enable` 就有）
- JDK 17+（只在改插件时需要）
- Git

不需要装数据库，后端用 Node 内置的 `node:sqlite`。

## 本地跑起来

```bash
git clone https://github.com/mclink/mclink.git
cd mclink
pnpm install
pnpm build

# 三个终端分别跑
pnpm dev:server     # http://127.0.0.1:8787
pnpm dev:web        # http://127.0.0.1:5173
pnpm dev:launcher   # 启动器（会连 5173 的渲染层）
```

第一次打开 `http://127.0.0.1:8787/setup` 完成初始化。开发期数据在 `data/`，可以直接删掉重来。

注意：如果环境里有 `ELECTRON_RUN_AS_NODE=1`，Electron 会以纯 Node 模式启动并报错。先 `unset` 掉：

```powershell
Remove-Item Env:ELECTRON_RUN_AS_NODE
```

```bash
unset ELECTRON_RUN_AS_NODE
```

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `pnpm typecheck` | 全部包的类型检查 |
| `pnpm test` | 后端单元测试（`node:test`） |
| `pnpm build` | 构建 shared → server → web |
| `pnpm --filter @mclink/launcher dist:win` | 打 Windows 安装包 |
| `cd packages/plugin && mvn package` | 编译插件 |

## 代码约定

- TypeScript 严格模式，`noUncheckedIndexedAccess` 开着。不要用 `as any` 绕过类型。
- ESM (`"type": "module"`)，相对导入要带 `.js` 后缀。
- 路由层不写 SQL，业务逻辑放 `packages/server/src/services/`。
- 前端只用 Ant Design 组件，不引别的 UI 库。
- 中文文案直接写在代码里，不做多语言（这个项目面向中文服主）。

## 提交 PR

1. Fork，从 `main` 拉分支：`feat/xxx`、`fix/xxx`、`docs/xxx`
2. 改动涉及接口时同步更新 `docs/API.md`；涉及配置时同步更新 `docs/` 与 `config.yml`
3. 提交前跑一遍：

   ```bash
   pnpm typecheck
   pnpm build
   ```

4. PR 描述里说明：改了什么、为什么、怎么验证的（截图更好）

## 可以贡献的方向

- Forge / NeoForge 承载器支持（`shared/types.ts` 加枚举，`launcher/src/main/minecraft.ts` 加 profile 分支）
- 整合包上传的分片与断点续传
- 皮肤站（Yggdrasil `textures` 签名）
- 英文文档
- 更多反向代理示例（Caddy、Traefik）

## 报告问题

请附上：

- 操作系统与 Node 版本
- 复现步骤
- 相关日志（`MCLINK_LOG_LEVEL=debug`）
- 如果是启动器问题，附 `%APPDATA%\@mclink\launcher\settings.json`（删掉敏感字段）

## 许可

提交的代码按 MIT 授权。

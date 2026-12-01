# 整合包格式与增量更新

MCLink 不发明打包格式：**你平时怎么整理 `.minecraft`，就怎么打 zip**。

## 上传时服务器做什么

```
你上传 mypack.zip
  ├─ 拒绝路径穿越（..、绝对路径、盘符、Windows 保留名）
  ├─ 忽略 __MACOSX/、.DS_Store、Thumbs.db、desktop.ini
  ├─ 如果所有文件都在同一个顶层目录里，自动剥掉这一层
  ├─ 逐文件算 SHA-1
  └─ 生成 manifest 存进数据库
```

剥顶层目录的意思是：`mypack/mods/a.jar` 会变成 `mods/a.jar`，
所以打 zip 时用「压缩文件夹」还是「压缩里面的内容」都可以。

## 目录约定

整合包根目录直接对应游戏实例目录（`.minecraft`）：

```
mods/            模组
config/          配置
resourcepacks/   资源包
shaderpacks/     光影
options.txt      按键与画面设置
servers.dat      服务器列表
```

启动器的 `cwd` 就是这个目录，所以相对路径的配置都能正常工作。

## Manifest

```jsonc
{
  "schemaVersion": 1,
  "pack": {
    "slug": "survival-plus",
    "name": "生存增强整合包",
    "version": "1.4.0",
    "minecraft": "1.20.1",
    "loader": { "type": "fabric", "version": "0.15.11" },
    "javaMajor": 17
  },
  "files": [
    {
      "path": "mods/example-1.2.3.jar",
      "size": 1048576,
      "sha1": "af4f53ff5acc0815b1c3ab7ee41239388d5c46c4",
      "url": "/packs/files/survival-plus/1.4.0/mods/example-1.2.3.jar"
    }
  ],
  "createdAt": "2026-12-01T04:22:09.317Z"
}
```

单个文件上限 512 MB，整包上限 8 GB。

## 更新算法（启动器侧）

```
本地状态 = packs/<slug>/mclink-pack.json { slug, version, installedAt, path }

1. 取远端 manifest（latest 或指定版本）
2. 遍历 files：
     本地文件存在且 sha1 相同 → 跳过
     否则下载 .part → 校验 sha1 → 原子改名
3. 遍历本地目录里的文件：
     不在远端清单里 → 删除
     空目录 → 清理
4. 写新的 mclink-pack.json
```

因为按内容校验而不是按版本号，**中断后重新点一次「下载」就是断点续传**，
不需要额外逻辑。

## 版本管理

- 每个整合包可以有多个版本，`latest` 指向玩家默认拿到的那个
- 版本可以「发布」或「草稿」：草稿不会出现在网页与启动器里
- 上传新版本时勾选「设为最新版本」，老玩家下次打开启动器就会看到更新

## 网页端手动安装

不想用启动器？在整合包详情页点「逐一下载全部文件」，按清单里的相对路径放进 `.minecraft` 即可。
文件表里的 SHA-1 可以复制出来自己校验。

## 常见问题

**mods 里出现了 `mypack/mods/xxx` 这样的嵌套**
说明 zip 里套了两层目录，MCLink 只剥一层。重新打包，把内容直接放在压缩包根目录。

**玩家更新后进不去游戏，提示缺少模组**
检查新版本的 zip 里是否漏了文件；也可以在管理面板把 `latest` 切回上一个版本。

**上传很慢 / 超时**
反代的 `client_max_body_size` 与超时时间要放开，见 [deploy/nginx.conf.example](../deploy/nginx.conf.example)。

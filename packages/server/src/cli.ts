import { stdin, stdout } from 'node:process';
import { existsSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { resolveDataDir, getConfig, updateConfig, defaultLauncherName } from './config.js';
import { initDb } from './db.js';
import { ensureDataDirs } from './lib/paths.js';
import { createUser, countUsers, findUserByMcName, updateUserFields } from './services/users.js';
import { ensureDefaultClients } from './services/oauth.js';
import { normalizeUuid } from './lib/crypto.js';
import { logger } from './lib/logger.js';

async function ask(rl: ReturnType<typeof createInterface>, question: string, fallback = ''): Promise<string> {
  const suffix = fallback ? ` (${fallback})` : '';
  const answer = (await rl.question(`${question}${suffix}: `)).trim();
  return answer || fallback;
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'info';

  initDb(resolveDataDir());
  ensureDataDirs();
  ensureDefaultClients();

  if (command === 'info') {
    const config = getConfig();
    // eslint-disable-next-line no-console
    console.log(
      [
        `数据目录: ${resolveDataDir()}`,
        `站点名称: ${config.site.name}`,
        `公开地址: ${config.site.publicUrl}`,
        `启动器名称: ${config.branding.launcherName}`,
        `Minecraft: ${config.minecraft.host}:${config.minecraft.port} (${config.minecraft.version})`,
        `服务器密钥: ${config.secrets.serverKey}`,
        `已初始化: ${config.initialized ? '是' : '否'}`,
        `用户数量: ${countUsers()}`,
      ].join('\n'),
    );
    return;
  }

  if (command === 'import-uuids') {
    const filePath = process.argv[3];
    if (!filePath) {
      console.log('用法: mclink import-uuids <usercache.json 或任意 name->uuid 的 JSON>');
      console.log('作用：把老服务器玩家的 UUID 按游戏名写回 MCLink 账号，保留世界存档无需改名。');
      return;
    }
    if (!existsSync(filePath)) throw new Error(`文件不存在: ${filePath}`);
    const raw = JSON.parse(readFileSync(filePath, 'utf8')) as unknown;
    // 兼容 usercache.json（[{name,uuid}]）与 {name:uuid} 两种格式
    const entries: Array<{ name: string; uuid: string }> = Array.isArray(raw)
      ? (raw as Array<Record<string, unknown>>).map((item) => ({ name: String(item.name ?? ''), uuid: String(item.uuid ?? '') }))
      : Object.entries(raw as Record<string, unknown>).map(([name, uuid]) => ({ name, uuid: String(uuid) }));

    let applied = 0;
    const missing: string[] = [];
    for (const entry of entries) {
      if (!entry.name) continue;
      const user = findUserByMcName(entry.name);
      if (!user) {
        missing.push(entry.name);
        continue;
      }
      updateUserFields(user.id, { mcUuid: normalizeUuid(entry.uuid) });
      applied += 1;
      console.log(`  ${entry.name} -> ${normalizeUuid(entry.uuid)}`);
    }
    console.log(`\n已更新 ${applied} 个账号的 UUID。`);
    if (missing.length > 0) {
      console.log(`以下 ${missing.length} 个玩家还没有注册账号（会以未注册身份被踢，请让玩家先注册同名账号）：`);
      console.log(`  ${missing.join(', ')}`);
    }
    return;
  }

  if (command !== 'setup') {
    // eslint-disable-next-line no-console
    console.log('用法: mclink <info|setup|import-uuids>');
    return;
  }

  const rl = createInterface({ input: stdin, output: stdout });
  try {
    const current = getConfig();
    // eslint-disable-next-line no-console
    console.log('== MCLink 初始化向导 ==\n');

    const siteName = await ask(rl, '站点 / 论坛名称', current.site.name);
    const publicUrl = await ask(rl, '公开访问地址（含 http:// 或 https://）', current.site.publicUrl);
    const launcherName = await ask(
      rl,
      '启动器名称（留空则根据服务器地址自动生成）',
      current.branding.launcherName,
    );
    const mcHost = await ask(rl, 'Minecraft 服务器地址', current.minecraft.host);
    const mcPortRaw = await ask(rl, 'Minecraft 服务器端口', String(current.minecraft.port));
    const mcVersion = await ask(rl, 'Minecraft 版本', current.minecraft.version);
    const adminUsername = await ask(rl, '管理员账号（3-16 位字母数字下划线）', 'admin');
    const adminPassword = await ask(rl, '管理员密码（至少 8 位）', '');
    if (adminPassword.length < 8) throw new Error('管理员密码至少 8 位');

    const mcPort = Number(mcPortRaw);
    if (!Number.isFinite(mcPort) || mcPort < 1 || mcPort > 65535) throw new Error('端口不合法');

    const host = new URL(publicUrl).host;

    createUser({ username: adminUsername, password: adminPassword, role: 'admin', mcName: adminUsername });
    updateConfig((config) => ({
      ...config,
      initialized: true,
      site: { ...config.site, name: siteName, publicUrl: publicUrl.replace(/\/+$/, '') },
      minecraft: { host: mcHost, port: mcPort, version: mcVersion },
      branding: { launcherName: launcherName || defaultLauncherName(host) },
    }));

    // eslint-disable-next-line no-console
    console.log(`\n初始化完成。打开 ${publicUrl}/login 使用 ${adminUsername} 登录。`);
  } finally {
    rl.close();
  }
}

main().catch((error) => {
  logger.error('命令执行失败', error instanceof Error ? error.message : error);
  process.exit(1);
});

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Branding } from '@mclink/shared';

export interface AppConfig {
  schemaVersion: number;
  /** 部署向导是否已完成 */
  initialized: boolean;
  site: {
    name: string;
    description: string;
    publicUrl: string;
    themeColor: string;
    logoUrl: string;
    welcomeText: string;
  };
  minecraft: {
    host: string;
    port: number;
    version: string;
  };
  branding: {
    /** 启动器名称；为空时按服务器地址派生 */
    launcherName: string;
  };
  features: {
    registration: boolean;
    forum: boolean;
  };
  mail: {
    /** 是否启用邮箱验证码 */
    enabled: boolean;
    /** SMTP 主机 */
    host: string;
    /** SMTP 端口（465=SSL / 587=STARTTLS） */
    port: number;
    /** true=SSL(465)，false=STARTTLS(587) */
    secure: boolean;
    /** 登录账号（通常是完整邮箱） */
    user: string;
    /** 授权码 / 密码 */
    pass: string;
    /** 发件人地址，留空用 user */
    from: string;
  };
  launcher: {
    latestVersion: string;
    downloads: {
      windows: string;
      linux: string;
    };
  };
  secrets: {
    session: string;
    serverKey: string;
  };
  server: {
    host: string;
    port: number;
  };
  license: string;
}

const DEFAULT_PORT = 8787;

export function resolveDataDir(): string {
  if (process.env.MCLINK_DATA_DIR) return path.resolve(process.env.MCLINK_DATA_DIR);
  return path.resolve(process.cwd(), 'data');
}

export function resolveWebDist(): string | null {
  if (process.env.MCLINK_WEB_DIST) {
    const p = path.resolve(process.env.MCLINK_WEB_DIST);
    return fs.existsSync(path.join(p, 'index.html')) ? p : null;
  }
  // packages/server/dist -> packages/web/dist
  const candidates = [
    path.resolve(import.meta.dirname, '../../web/dist'),
    path.resolve(import.meta.dirname, '../public'),
    path.resolve(process.cwd(), 'public'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'index.html'))) return candidate;
  }
  return null;
}

/** 未设置 launcherName 时按服务器地址派生：`mc.example.com 启动器` */
export function defaultLauncherName(host: string): string {
  const clean = host.replace(/^https?:\/\//, '').replace(/:\d+$/, '').trim();
  return `${clean || 'Minecraft'} 启动器`;
}

export function brandingFor(config: AppConfig): Branding {
  return {
    launcherName: config.branding.launcherName || defaultLauncherName(config.minecraft.host),
    siteName: config.site.name,
    themeColor: config.site.themeColor,
    logoUrl: config.site.logoUrl,
    welcomeText: config.site.welcomeText,
  };
}

export function createDefaultConfig(): AppConfig {
  const port = Number(process.env.MCLINK_PORT ?? DEFAULT_PORT);
  const host = process.env.MCLINK_HOST ?? '0.0.0.0';
  const mcHost = process.env.MCLINK_MC_HOST ?? 'mc.example.com';
  return {
    schemaVersion: 1,
    initialized: false,
    site: {
      name: '我的 Minecraft 服务器',
      description: '欢迎来到我们的服务器！',
      publicUrl: process.env.MCLINK_PUBLIC_URL ?? `http://localhost:${port}`,
      themeColor: '#1677ff',
      logoUrl: '',
      welcomeText: '注册账号后即可使用启动器一键进入服务器。',
    },
    minecraft: {
      host: mcHost,
      port: Number(process.env.MCLINK_MC_PORT ?? 25565),
      version: '',
    },
    branding: {
      launcherName: defaultLauncherName(mcHost),
    },
    features: {
      registration: true,
      forum: true,
    },
    mail: {
      enabled: false,
      host: '',
      port: 465,
      secure: true,
      user: '',
      pass: '',
      from: '',
    },
    launcher: {
      latestVersion: '0.1.0',
      downloads: {
        windows: '',
        linux: '',
      },
    },
    secrets: {
      session: randomBytes(32).toString('base64url'),
      serverKey: randomBytes(24).toString('base64url'),
    },
    server: { host, port },
    license: 'MIT',
  };
}

function configPath(dataDir = resolveDataDir()): string {
  return path.join(dataDir, 'config.json');
}

export function configExists(dataDir = resolveDataDir()): boolean {
  return fs.existsSync(configPath(dataDir));
}

export function saveConfig(config: AppConfig, dataDir = resolveDataDir()): void {
  fs.mkdirSync(dataDir, { recursive: true });
  const target = configPath(dataDir);
  const tmp = `${target}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, target);
}

function normalize(config: AppConfig): AppConfig {
  const base = createDefaultConfig();
  const merged: AppConfig = {
    ...base,
    ...config,
    schemaVersion: 1,
    site: { ...base.site, ...config.site },
    minecraft: { ...base.minecraft, ...config.minecraft },
    branding: { ...base.branding, ...config.branding },
    features: { ...base.features, ...config.features },
    mail: { ...base.mail, ...config.mail },
    launcher: {
      ...base.launcher,
      ...config.launcher,
      downloads: { ...base.launcher.downloads, ...config.launcher?.downloads },
    },
    secrets: {
      session: config.secrets?.session || base.secrets.session,
      serverKey: config.secrets?.serverKey || base.secrets.serverKey,
    },
    server: { ...base.server, ...config.server },
  };
  // 环境变量覆盖（便于 Docker / systemd 注入）
  if (process.env.MCLINK_PORT) merged.server.port = Number(process.env.MCLINK_PORT);
  if (process.env.MCLINK_HOST) merged.server.host = process.env.MCLINK_HOST;
  if (process.env.MCLINK_PUBLIC_URL) merged.site.publicUrl = process.env.MCLINK_PUBLIC_URL;
  if (process.env.MCLINK_MC_HOST) merged.minecraft.host = process.env.MCLINK_MC_HOST;
  if (process.env.MCLINK_MC_PORT) merged.minecraft.port = Number(process.env.MCLINK_MC_PORT);
  if (process.env.MCLINK_SERVER_KEY) merged.secrets.serverKey = process.env.MCLINK_SERVER_KEY;
  return merged;
}

/** 读取配置；不存在则创建默认配置并落盘 */
export function loadConfig(dataDir = resolveDataDir()): AppConfig {
  const file = configPath(dataDir);
  if (!fs.existsSync(file)) {
    const created = createDefaultConfig();
    saveConfig(created, dataDir);
    return normalize(created);
  }
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<AppConfig>;
  const config = normalize(raw as AppConfig);
  if (JSON.stringify(raw) !== JSON.stringify(config)) saveConfig(config, dataDir);
  return config;
}

let cached: AppConfig | null = null;

export function getConfig(): AppConfig {
  if (!cached) cached = loadConfig();
  return cached;
}

export function replaceConfig(next: AppConfig): AppConfig {
  cached = normalize(next);
  saveConfig(cached);
  return cached;
}

export function updateConfig(patch: (config: AppConfig) => AppConfig | void): AppConfig {
  const config = getConfig();
  const next = patch(config);
  return replaceConfig(next ?? config);
}

export function isInitialized(): boolean {
  return getConfig().initialized;
}

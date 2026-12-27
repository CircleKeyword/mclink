import { app, safeStorage } from 'electron';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import type { AccountInfo, LauncherSettings } from '../shared/ipc.js';

const DEFAULT_SETTINGS: Omit<LauncherSettings, 'installDir'> = {
  serverUrl: null,
  maxMemoryMb: 4096,
  minMemoryMb: 1024,
  javaPath: null,
  minimizeOnLaunch: true,
  lastPackSlug: null,
};

export function defaultInstallDir(): string {
  const documents = app.getPath('documents');
  return path.join(documents, 'MCLink');
}

function settingsFile(): string {
  return path.join(app.getPath('userData'), 'settings.json');
}

function accountFile(): string {
  return path.join(app.getPath('userData'), 'account.dat');
}

export function loadSettings(): LauncherSettings {
  const base: LauncherSettings = { ...DEFAULT_SETTINGS, installDir: defaultInstallDir() };
  try {
    const file = settingsFile();
    if (!existsSync(file)) return base;
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<LauncherSettings>;
    return {
      ...base,
      ...raw,
      installDir: raw.installDir && raw.installDir.length > 0 ? raw.installDir : base.installDir,
      maxMemoryMb: clampMemory(raw.maxMemoryMb ?? base.maxMemoryMb),
      minMemoryMb: clampMemory(raw.minMemoryMb ?? base.minMemoryMb),
    };
  } catch {
    return base;
  }
}

function clampMemory(value: number): number {
  if (!Number.isFinite(value)) return 2048;
  return Math.min(Math.max(Math.round(value), 512), 65536);
}

function writeAtomic(file: string, content: string, mode?: number): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, content, mode ? { encoding: 'utf8', mode } : 'utf8');
  renameSync(tmp, file);
}

export function saveSettings(settings: LauncherSettings): void {
  writeAtomic(settingsFile(), JSON.stringify(settings, null, 2));
}

export function ensureInstallDir(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** 令牌优先用系统钥匙串加密（Windows DPAPI / Linux libsecret），不可用时退回明文存储 */
export function saveAccount(account: AccountInfo | null): void {
  const file = accountFile();
  if (!account) {
    writeAtomic(file, '', 0o600);
    return;
  }
  const payload = JSON.stringify(account);
  if (safeStorage.isEncryptionAvailable()) {
    writeAtomic(file, `enc:${safeStorage.encryptString(payload).toString('base64')}`, 0o600);
    return;
  }
  writeAtomic(file, `raw:${payload}`, 0o600);
}

export function loadAccount(): AccountInfo | null {
  try {
    const file = accountFile();
    if (!existsSync(file)) return null;
    const content = readFileSync(file, 'utf8');
    if (content.startsWith('enc:')) {
      if (!safeStorage.isEncryptionAvailable()) return null;
      const json = safeStorage.decryptString(Buffer.from(content.slice(4), 'base64'));
      return JSON.parse(json) as AccountInfo;
    }
    if (content.startsWith('raw:')) return JSON.parse(content.slice(4)) as AccountInfo;
    return null;
  } catch {
    return null;
  }
}

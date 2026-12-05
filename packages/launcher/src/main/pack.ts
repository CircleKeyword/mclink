import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isSafeRelativePath, type PackManifest } from '@mclink/shared';
import type { LocalPackState, SyncProgress, SyncResult } from '../shared/ipc.js';
import { ServerApi } from './api.js';
import { downloadFile, ensureDir, matchesSha1 } from './download.js';

const STATE_FILE = 'mclink-pack.json';

/** 校验阶段并发数：小文件多，SHA-1 主要吃磁盘 IO */
const VERIFY_CONCURRENCY = 12;
/** 小文件下载并发数：跨境链路单连接易被丢包限速，多连接叠加能明显提速 */
const DOWNLOAD_CONCURRENCY = 8;
/** 大文件（>=16MB）单独用低并发：几个 60~85MB 的 jar 若和几千个小文件抢 8 条连接，
 *  每条只能分到几百 KB/s，单文件要下好几分钟，一旦链路抖动就白下。低并发反而更快。 */
const BIG_FILE_BYTES = 16 * 1024 * 1024;
const BIG_FILE_CONCURRENCY = 3;

/** 简单的并发池：固定 worker 数量从队列里取任务 */
async function runPool<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const size = Math.max(1, Math.min(limit, items.length));
  const runners: Promise<void>[] = [];
  for (let index = 0; index < size; index += 1) {
    runners.push(
      (async () => {
        while (true) {
          const current = cursor;
          cursor += 1;
          if (current >= items.length) return;
          const item = items[current];
          if (item === undefined) return;
          await worker(item, current);
        }
      })(),
    );
  }
  await Promise.all(runners);
}

export interface SyncOptions {
  slug: string;
  version?: string;
  installDir: string;
  onProgress?: (progress: SyncProgress) => void;
}

export function packDir(installDir: string, slug: string): string {
  return path.join(installDir, 'packs', slug);
}

function statePath(installDir: string, slug: string): string {
  return path.join(packDir(installDir, slug), STATE_FILE);
}

export function listLocalPacks(installDir: string): LocalPackState[] {
  const root = path.join(installDir, 'packs');
  if (!existsSync(root)) return [];
  const result: LocalPackState[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = path.join(root, entry.name, STATE_FILE);
    if (!existsSync(file)) continue;
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as LocalPackState;
      result.push({ ...raw, slug: raw.slug || entry.name });
    } catch {
      /* 忽略损坏的元数据 */
    }
  }
  return result;
}

export function readLocalPack(installDir: string, slug: string): LocalPackState | null {
  const file = statePath(installDir, slug);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as LocalPackState;
  } catch {
    return null;
  }
}

/** 按 manifest 做增量同步：sha1 不同的文件重新下载，清单外文件删除 */
export async function syncPack(api: ServerApi, options: SyncOptions): Promise<SyncResult> {
  const { slug, installDir, onProgress } = options;
  const emit = (progress: SyncProgress) => onProgress?.(progress);
  const target = packDir(installDir, slug);

  emit({
    phase: 'manifest',
    slug,
    version: options.version ?? '',
    current: 0,
    total: 0,
    fileName: '',
    bytesDone: 0,
    bytesTotal: 0,
    message: '正在获取整合包清单…',
  });

  const manifest: PackManifest = await api.getPackManifest(slug, options.version);
  const version = manifest.pack.version;
  ensureDir(target);

  const files = manifest.files;
  const expected = new Set<string>();
  /** 校验后仍需下载的文件 */
  const pending: PackManifest['files'][number][] = [];

  // 1) 并发校验：本地 sha1 命中就跳过，不一致或缺失的进下载队列
  let verified = 0;
  await runPool(files, VERIFY_CONCURRENCY, async (file) => {
    if (!isSafeRelativePath(file.path)) {
      throw new Error(`整合包包含不安全的路径：${file.path}`);
    }
    const relative = file.path.replace(/\\/g, '/');
    expected.add(relative);
    const ok = await matchesSha1(path.join(target, relative), file.sha1);
    verified += 1;
    if (!ok) pending.push(file);
    emit({
      phase: 'verify',
      slug,
      version,
      current: verified,
      total: files.length,
      fileName: ok ? '' : relative,
      bytesDone: 0,
      bytesTotal: 0,
      message: `校验 ${verified}/${files.length}${pending.length > 0 ? `（待下载 ${pending.length}）` : ''}`,
    });
  });

  // 2) 并发下载：先用 8 条连接把几千个小文件清掉，再单独用 3 条连接啃大文件。
  //    总进度按字节数汇总。
  let downloaded = 0;
  let finishedFiles = 0;
  let finishedBytes = 0;
  const totalBytes = pending.reduce((sum, file) => sum + Math.max(0, file.size), 0);
  const activeBytes = new Map<string, number>();
  const bytesSnapshot = () => finishedBytes + [...activeBytes.values()].reduce((sum, value) => sum + value, 0);

  const downloadOne = async (file: PackManifest['files'][number]): Promise<void> => {
    const relative = file.path.replace(/\\/g, '/');
    const localPath = path.join(target, relative);
    emit({
      phase: 'download',
      slug,
      version,
      current: finishedFiles,
      total: pending.length,
      fileName: relative,
      bytesDone: bytesSnapshot(),
      bytesTotal: totalBytes,
      message: `下载 ${finishedFiles}/${pending.length}`,
    });
    await downloadFile(api.absolute(file.url), localPath, {
      sha1: file.sha1,
      size: file.size,
      onProgress: (done) => {
        activeBytes.set(relative, done);
        emit({
          phase: 'download',
          slug,
          version,
          current: finishedFiles,
          total: pending.length,
          fileName: relative,
          bytesDone: bytesSnapshot(),
          bytesTotal: totalBytes,
          message: `下载 ${finishedFiles}/${pending.length}`,
        });
      },
    });
    activeBytes.delete(relative);
    finishedBytes += Math.max(0, file.size);
    finishedFiles += 1;
    downloaded += 1;
    emit({
      phase: 'download',
      slug,
      version,
      current: finishedFiles,
      total: pending.length,
      fileName: relative,
      bytesDone: bytesSnapshot(),
      bytesTotal: totalBytes,
      message: `下载 ${finishedFiles}/${pending.length}`,
    });
  };

  const bigFiles = pending.filter((file) => file.size >= BIG_FILE_BYTES);
  const smallFiles = pending.filter((file) => file.size < BIG_FILE_BYTES);

  await runPool(smallFiles, DOWNLOAD_CONCURRENCY, downloadOne);
  await runPool(bigFiles, BIG_FILE_CONCURRENCY, downloadOne);

  emit({
    phase: 'cleanup',
    slug,
    version,
    current: manifest.files.length,
    total: manifest.files.length,
    fileName: '',
    bytesDone: 0,
    bytesTotal: 0,
    message: '清理旧版本残留文件…',
  });
  const removed = removeStale(target, expected, readLocalPack(installDir, slug)?.files ?? []);

  const state: LocalPackState = {
    slug,
    version,
    installedAt: new Date().toISOString(),
    path: target,
    files: manifest.files.map((file) => file.path.replace(/\\/g, '/')),
  };
  writeFileSync(statePath(installDir, slug), JSON.stringify(state, null, 2), 'utf8');

  emit({
    phase: 'done',
    slug,
    version,
    current: manifest.files.length,
    total: manifest.files.length,
    fileName: '',
    bytesDone: 0,
    bytesTotal: 0,
    message: `已同步 ${manifest.files.length} 个文件`,
  });

  return {
    slug,
    version,
    files: manifest.files.length,
    downloaded,
    removed,
    path: target,
  };
}

/**
 * 只清理「上一个版本清单里有、新版本清单里没有」的文件。
 * 实例目录同时也是游戏目录，里面有 logs/、saves/、.fabric/、options.txt 等运行期产物，
 * 一律不碰；正在被游戏占用的文件删不掉也跳过。
 */
function removeStale(root: string, expected: Set<string>, previousFiles: readonly string[]): number {
  let removed = 0;
  const dirsToPrune = new Set<string>();

  for (const raw of previousFiles) {
    const relative = raw.replace(/\\/g, '/');
    if (expected.has(relative)) continue;
    if (!isSafeRelativePath(relative)) continue;
    const absolute = path.join(root, relative);
    try {
      rmSync(absolute, { force: true });
      removed += 1;
      const parent = path.dirname(relative);
      if (parent && parent !== '.') dirsToPrune.add(parent);
    } catch {
      /* 文件被占用，留着不影响游戏 */
    }
  }

  // 由深到浅清理空目录，不越过实例根目录
  const sorted = [...dirsToPrune].sort((a, b) => b.split('/').length - a.split('/').length);
  for (const relative of sorted) {
    let current = relative;
    while (current && current !== '.') {
      const absolute = path.join(root, current);
      try {
        if (existsSync(absolute) && readdirSync(absolute).length === 0) rmSync(absolute, { recursive: false });
        else break;
      } catch {
        break;
      }
      current = path.dirname(current);
      if (current === '.') break;
    }
  }

  return removed;
}

export function packTotalSize(dir: string): number {
  let total = 0;
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const target = path.join(current, entry.name);
      if (entry.isDirectory()) walk(target);
      else total += statSync(target).size;
    }
  };
  if (existsSync(dir)) walk(dir);
  return total;
}

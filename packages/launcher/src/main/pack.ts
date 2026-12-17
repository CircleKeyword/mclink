import { existsSync, readdirSync, readFileSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isSafeRelativePath, type PackManifest } from '@mclink/shared';
import type { LocalPackState, SyncProgress, SyncResult } from '../shared/ipc.js';
import { ServerApi } from './api.js';
import { downloadFile, downloadFileByChunks, DownloadIntegrityError, ensureDir, matchesSha1, RangeDownloadUnavailableError } from './download.js';

const STATE_FILE = 'mclink-pack.json';

/** 校验阶段并发数：小文件多，SHA-1 主要吃磁盘 IO */
const VERIFY_CONCURRENCY = 12;
/** 小文件下载并发数：跨境链路单连接易被丢包限速，多连接叠加能明显提速 */
const DOWNLOAD_CONCURRENCY = 8;
/** 大文件（>=16MB）单独用低并发：几个 60~85MB 的 jar 若和几千个小文件抢 8 条连接，
 *  每条只能分到几百 KB/s，单文件要下好几分钟，一旦链路抖动就白下。低并发反而更快。 */
const BIG_FILE_BYTES = 16 * 1024 * 1024;
/** 分块大小：4 MB，一块失败只重下这一块 */
const CHUNK_SIZE = 4 * 1024 * 1024;
// 大文件一律单连接：2026-12 有玩家报告「大小一模一样、sha1 却对不上」，
// 三个大文件全中、小的全过。多路复用代理（加速器/机场）在大流量下会回填错位，
// 字节数不变但内容乱掉，重试多少次都一样。并发降到 1 能绕开这类中间层。
const BIG_FILE_CONCURRENCY = 1;
/** 连续这么多个文件都失败就认为网络断了，直接中止，免得 4000 个文件挨个超时 */
const MAX_CONSECUTIVE_FAILURES = 20;

function diskFreeBytes(dir: string): number | null {
  try {
    const stats = statfsSync(dir);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
}

function formatMb(bytes: number): string {
  return `${Math.round(bytes / 1048576)} MB`;
}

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
const activeSyncs = new Set<string>();

export async function syncPack(api: ServerApi, options: SyncOptions): Promise<SyncResult> {
  const { slug, installDir, onProgress } = options;
  const lockKey = path.resolve(packDir(installDir, slug)).toLowerCase();
  if (activeSyncs.has(lockKey)) throw new Error(`整合包 ${slug} 正在同步，请稍后再试`);
  activeSyncs.add(lockKey);
  try {
    return await syncPackLocked(api, options);
  } finally {
    activeSyncs.delete(lockKey);
  }
}

async function syncPackLocked(api: ServerApi, options: SyncOptions): Promise<SyncResult> {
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
    const ok = await matchesSha1(path.join(target, relative), file.sha1, file.size);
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
  /** 下载失败的文件（不中断整体同步，结束时统一汇报） */
  const failures: { path: string; error: string }[] = [];
  let consecutiveFailures = 0;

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
    try {
      const downloadUrl = api.absolute(file.url);
      const progress = (done: number) => {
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
      };
      const options = { sha1: file.sha1, size: file.size, onProgress: (done: number) => progress(done) };
      const chunked = async (chunkSize: number) => {
        const plan = await api.getFileChunks(slug, version, relative, chunkSize);
        await downloadFileByChunks(downloadUrl, localPath, {
          ...options,
          plan: { size: plan.size, chunkSize: plan.chunkSize, hashes: plan.chunks },
        });
      };
      const canFallBack = (error: unknown) => error instanceof RangeDownloadUnavailableError ||
        (error instanceof Error && /\b404\b|没有这个接口/.test(error.message));
      if (file.size >= BIG_FILE_BYTES) {
        try {
          await chunked(CHUNK_SIZE);
        } catch (error) {
          if (!canFallBack(error)) throw error;
          await downloadFile(downloadUrl, localPath, options);
        }
      } else {
        try {
          await downloadFile(downloadUrl, localPath, { ...options, recoverByChunks: true });
        } catch (error) {
          if (!(error instanceof DownloadIntegrityError) || file.size <= 0) throw error;
          try {
            await chunked(1024 * 1024);
          } catch (chunkError) {
            if (!canFallBack(chunkError)) throw chunkError;
            await downloadFile(downloadUrl, localPath, options);
          }
        }
      }
    } catch (error) {
      activeBytes.delete(relative);
      consecutiveFailures += 1;
      const reason = error instanceof Error ? error.message : String(error);
      failures.push({ path: relative, error: reason });
      emit({
        phase: 'download',
        slug,
        version,
        current: finishedFiles,
        total: pending.length,
        fileName: relative,
        bytesDone: bytesSnapshot(),
        bytesTotal: totalBytes,
        message: `失败 ${failures.length} 个（${relative}）`,
      });
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        throw new Error(
          `连续 ${consecutiveFailures} 个文件都失败了，网络可能已经断开：${reason}`,
        );
      }
      return;
    }
    consecutiveFailures = 0;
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

  // 开下载前先看磁盘：753MB 的包落在只剩几百 MB 的盘上必然失败，
  // 而失败报告的是 sha1 不匹配，很容易被当成网络问题。
  // 余量按「本批要下的量 + 15%（至少 128MB）」算：只更新几个小文件时不该被要求留几百 MB。
  const freeBytes = diskFreeBytes(target);
  const reserve = Math.max(128 * 1024 * 1024, totalBytes * 0.15);
  if (freeBytes !== null && totalBytes > 0 && freeBytes < totalBytes + reserve) {
    throw new Error(
      `磁盘剩余空间不足：这个整合包还需要下载约 ${formatMb(totalBytes)}，` +
        `而 ${path.parse(target).root} 只剩 ${formatMb(freeBytes)}。请先清理磁盘再重试。`,
    );
  }

  await runPool(smallFiles, DOWNLOAD_CONCURRENCY, downloadOne);
  await runPool(bigFiles, BIG_FILE_CONCURRENCY, downloadOne);

  if (failures.length > 0) {
    const detail = failures
      .slice(0, 3)
      .map((item) => `${item.path}（${item.error}）`)
      .join('；');
    const free = diskFreeBytes(target);
    throw new Error(
      `${failures.length} 个文件没有下载成功：${detail}` +
        (failures.length > 3 ? ` 等 ${failures.length} 个` : '') +
        (free !== null ? `｜${path.parse(target).root} 剩余 ${formatMb(free)}` : '') +
        '。再点一次「更新」会跳过已完成的文件接着下。',
    );
  }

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

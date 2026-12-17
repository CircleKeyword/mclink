import { createHash } from 'node:crypto';
import {
  closeSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  renameSync,
  readSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';

export function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
}

export function fileSha1(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha1');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

export async function matchesSha1(filePath: string, sha1: string | undefined, expectedSize?: number): Promise<boolean> {
  if (!sha1) {
    if (!existsSync(filePath)) return false;
    const actualSize = statSync(filePath).size;
    return actualSize > 0 && (expectedSize === undefined || actualSize === expectedSize);
  }
  if (!existsSync(filePath)) return false;
  try {
    if (expectedSize !== undefined && statSync(filePath).size !== expectedSize) return false;
    const actual = await fileSha1(filePath);
    return actual.toLowerCase() === sha1.toLowerCase();
  } catch {
    return false;
  }
}

export interface DownloadOptions {
  sha1?: string;
  size?: number;
  retries?: number;
  /** Let pack sync recover immediately via verified ranges, retaining complete blocks. */
  recoverByChunks?: boolean;
  /** 多久没有收到新数据就判定为断流并中止（毫秒），默认 90 秒 */
  idleTimeoutMs?: number;
  onProgress?: (bytesDone: number, bytesTotal: number) => void;
}

const activeAborts = new Set<AbortController>();

/** 取消所有进行中的下载。窗口关闭/应用退出时调用，避免继续向已销毁的 webContents 推送进度。 */
export function cancelAllDownloads(): void {
  for (const controller of activeAborts) {
    controller.abort(new Error('下载已取消'));
  }
  activeAborts.clear();
}

/** 下载到临时文件，校验 sha1 后原子替换目标文件；失败自动重试。
 *  注意：不能用 AbortSignal.timeout() 给整个响应设总超时——大文件（几十到几百 MB）
 *  在慢速网络上合法地需要好几分钟，总超时会中途掐断 body，导致 sha1 永远对不上。
 *  这里改成「空闲超时」：只有连续 idleTimeoutMs 没有收到新数据才中止。 */
/** 尽力删除临时文件：Windows 上文件可能仍被上一次的写流/杀软短暂占用，重试几次 */
async function removeQuietly(file: string): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    try {
      if (existsSync(file)) unlinkSync(file);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

export class DownloadIntegrityError extends Error {}

function integrityMismatch(dest: string, options: DownloadOptions, actual: string, size: number): DownloadIntegrityError {
  return new DownloadIntegrityError(
    `文件校验失败（SHA-1 不匹配）：${path.basename(dest)} — ` +
      `期望 ${options.sha1?.slice(0, 12)}…/${options.size ?? '?'} 字节，实际 ${actual.slice(0, 12)}…/${size} 字节`,
  );
}

export async function downloadFile(url: string, dest: string, options: DownloadOptions = {}): Promise<void> {
  // 跨境链路会随机丢包/被中间设备 RST，大文件尤其容易撞上；多给几次机会比一次性失败好
  const retries = options.retries ?? 5;
  ensureDir(path.dirname(dest));
  const tmp = `${dest}.part`;
  const idleMs = options.idleTimeoutMs ?? 90_000;
  let lastError: unknown = null;
  /** 校验失败后为 true：下一次尝试必须丢掉 .part 从头下载，不能再续传坏内容 */
  let forceClean = false;

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    activeAborts.add(controller);
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    const clearIdle = () => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
    };
    const resetIdle = () => {
      clearIdle();
      idleTimer = setTimeout(() => {
        controller.abort(new Error(`下载超时：${Math.round(idleMs / 1000)} 秒没有收到新数据`));
      }, idleMs);
    };
    let out: ReturnType<typeof createWriteStream> | null = null;
    try {
      // 断点续传：.part 已存在且没有超过预期大小时，从断点继续（用 Range 请求）
      let startAt = 0;
      if (forceClean) {
        // 上一次校验失败，残留内容确定是坏的：必须整文件重来，否则会一直续传坏前缀
        await removeQuietly(tmp);
      } else if (existsSync(tmp)) {
        const partSize = statSync(tmp).size;
        if (options.size && partSize > options.size) {
          await removeQuietly(tmp); // 临时文件异常，重来
        } else {
          startAt = partSize;
        }
      }

      // 上次其实已经下完但没来得及改名：直接校验
      if (options.size && startAt === options.size) {
        const actual = await fileSha1(tmp);
        if (!options.sha1 || actual.toLowerCase() === options.sha1.toLowerCase()) {
          if (existsSync(dest)) unlinkSync(dest);
          renameSync(tmp, dest);
          return;
        }
        if (options.recoverByChunks) throw integrityMismatch(dest, options, actual, startAt);
        await removeQuietly(tmp); // 内容坏了，重来
        startAt = 0;
        forceClean = true;
      }

      // 发 Range 前再核对一次大小：若 .part 在统计后又被写大（上一次写流还在收尾），
      // Range 起点与追加位置就对不上，会产生重复字节导致内容损坏。丢弃重下最稳。
      if (startAt > 0) {
        const nowSize = existsSync(tmp) ? statSync(tmp).size : 0;
        if (nowSize !== startAt) {
          await removeQuietly(tmp);
          startAt = 0;
          forceClean = true;
        }
      }

      resetIdle();
      const headers: Record<string, string> = { 'Accept-Encoding': 'identity' };
      if (forceClean) headers['Cache-Control'] = 'no-cache, no-transform';
      if (startAt > 0) headers.Range = `bytes=${startAt}-`;
      const response = await fetch(url, { signal: controller.signal, headers });
      if (!response.ok || !response.body) {
        throw new Error(`下载失败（HTTP ${response.status}）：${url}`);
      }
      if (response.status !== 206) {
        startAt = 0; // 服务器忽略了 Range，从头写
      }
      let total = options.size ?? 0;
      const contentRange = response.headers.get('content-range');
      if (response.status === 206) {
        const rangeMatch = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(contentRange ?? '');
        const start = Number(rangeMatch?.[1]);
        const end = Number(rangeMatch?.[2]);
        const rangeTotal = rangeMatch?.[3];
        const invalidRange =
          !rangeMatch ||
          start !== startAt ||
          end < startAt ||
          (rangeTotal !== '*' && total > 0 && Number(rangeTotal) !== total) ||
          (rangeTotal !== '*' && end >= Number(rangeTotal));
        if (invalidRange) {
          await response.body.cancel();
          await removeQuietly(tmp);
          startAt = 0;
          forceClean = true;
          throw new Error(`续传响应 Content-Range 无效：${contentRange ?? '缺失'}`);
        }
      }
      if (contentRange) {
        const match = /\/(\d+)$/.exec(contentRange);
        if (match) total = Number(match[1]);
      } else {
        total = startAt + Number(response.headers.get('content-length') ?? 0);
      }

      let done = startAt;
      const body = Readable.fromWeb(response.body as unknown as NodeWebReadableStream);
      out = createWriteStream(tmp, { flags: startAt > 0 ? 'a' : 'w' });
      options.onProgress?.(done, total);
      // 并发下载时每个 chunk 都上报会把 IPC 打爆，节流到 100ms 一次
      let lastEmit = 0;
      const emitProgress = (force = false) => {
        const now = Date.now();
        if (!force && now - lastEmit < 100) return;
        lastEmit = now;
        options.onProgress?.(done, total);
      };
      body.on('data', (chunk: Buffer) => {
        done += chunk.length;
        resetIdle();
        emitProgress();
      });
      await pipeline(body, out);
      emitProgress(true);
      clearIdle();
      // 兜底：body 若被中间层"优雅"截断（没有触发 error），收到的字节数会少于预期。
      if (total > 0 && done !== total) {
        throw new Error(`下载不完整（收到 ${done} / 应为 ${total} 字节）：${url}`);
      }
      if (options.sha1) {
        const actual = await fileSha1(tmp);
        if (actual.toLowerCase() !== options.sha1.toLowerCase()) {
          throw integrityMismatch(dest, options, actual, statSync(tmp).size);
        }
      }
      if (existsSync(dest)) unlinkSync(dest);
      renameSync(tmp, dest);
      return;
    } catch (error) {
      lastError = error;
      clearIdle();
      out?.destroy();
      // 保留 .part 供下次续传；只有校验失败（内容确定是坏的）才清掉，且下次必须从头下
      if (error instanceof DownloadIntegrityError) {
        if (options.recoverByChunks) throw error;
        await removeQuietly(tmp);
        forceClean = true;
      }
      if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    } finally {
      activeAborts.delete(controller);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export class RangeDownloadUnavailableError extends Error {}

const CHUNK_TIMEOUT_MS = 120_000;
const CHUNK_ATTEMPTS = 3;

export interface ChunkPlan {
  size: number;
  chunkSize: number;
  /** 每一块的 sha1，由服务端 /chunks 接口给出 */
  hashes: string[];
}

/** 分块下载：每块收完就地校验，只重下被改坏的那几 MB。
 *  用于「整文件长度正确、内容不对」的场景——网络中间层（游戏加速器、透明代理、
 *  带内容改写能力的安全软件）会稳定地改掉其中几段，整文件重下多少次都是同一个坏结果，
 *  但按块下就能定位到具体偏移，并且大概率能靠重下拿回正确字节。 */
export async function downloadFileByChunks(
  url: string,
  dest: string,
  options: DownloadOptions & { plan: ChunkPlan },
): Promise<void> {
  const { plan } = options;
  if (!Number.isSafeInteger(plan.size) || plan.size <= 0 || !Number.isSafeInteger(plan.chunkSize) || plan.chunkSize <= 0) {
    throw new Error('分块清单中的文件大小或块大小无效');
  }
  if (options.size !== undefined && plan.size !== options.size) {
    throw new Error('分块清单与整合包清单的文件大小不一致');
  }
  const expectedChunks = Math.ceil(plan.size / plan.chunkSize);
  if (plan.hashes.length !== expectedChunks || plan.hashes.some((hash) => !/^[a-f0-9]{40}$/i.test(hash))) {
    throw new Error('分块清单数量或 SHA-1 格式无效');
  }
  const tmp = `${dest}.part`;
  ensureDir(path.dirname(dest));
  const existingSize = existsSync(tmp) ? statSync(tmp).size : 0;
  if (existingSize > plan.size) await removeQuietly(tmp);
  const reusable = new Set<number>();
  const checkFd = existsSync(tmp) ? openSync(tmp, 'r') : null;
  try {
    if (checkFd !== null) {
      for (let index = 0; index < plan.hashes.length; index += 1) {
        const start = index * plan.chunkSize;
        const length = Math.min(plan.chunkSize, plan.size - start);
        if (existingSize < start + length) continue;
        const buffer = Buffer.allocUnsafe(length);
        const bytesRead = readSync(checkFd, buffer, 0, length, start);
        const expectedHash = plan.hashes[index]?.toLowerCase();
        if (bytesRead === length && expectedHash && createHash('sha1').update(buffer).digest('hex') === expectedHash) {
          reusable.add(index);
        }
      }
    }
  } finally {
    if (checkFd !== null) closeSync(checkFd);
  }
  const fd = openSync(tmp, existsSync(tmp) ? 'r+' : 'w');
  let done = 0;
  try {
    for (let index = 0; index < plan.hashes.length; index += 1) {
      const start = index * plan.chunkSize;
      const end = Math.min(start + plan.chunkSize, plan.size) - 1;
      const length = end - start + 1;
      if (reusable.has(index)) {
        done += length;
        options.onProgress?.(done, plan.size);
        continue;
      }
      const expected = (plan.hashes[index] ?? '').toLowerCase();
      let buffer: Buffer | null = null;
      let lastMessage = '';
      for (let attempt = 1; attempt <= CHUNK_ATTEMPTS; attempt += 1) {
        try {
          const response = await fetch(url, {
            headers: { Range: `bytes=${start}-${end}`, 'Accept-Encoding': 'identity', 'Cache-Control': 'no-cache, no-transform' },
            signal: AbortSignal.timeout(CHUNK_TIMEOUT_MS),
          });
          if (response.status !== 206) {
            await response.body?.cancel().catch(() => {});
            if (response.status === 200 || response.status === 416) {
              throw new RangeDownloadUnavailableError(`服务器未返回请求的分段（HTTP ${response.status}）`);
            }
            throw new Error(`分段下载失败（HTTP ${response.status}）`);
          }
          const contentRange = response.headers.get('content-range');
          if (contentRange !== `bytes ${start}-${end}/${plan.size}`) {
            await response.body?.cancel().catch(() => {});
            throw new Error(`分段响应 Content-Range 不匹配：${contentRange ?? '缺失'}`);
          }
          const bytes = Buffer.from(await response.arrayBuffer());
          if (bytes.length !== length) {
            throw new Error(`只收到 ${bytes.length} 字节，应为 ${length}`);
          }
          const actual = createHash('sha1').update(bytes).digest('hex');
          if (expected && actual !== expected) {
            throw new Error(`校验不一致（期望 ${expected.slice(0, 12)}…，实际 ${actual.slice(0, 12)}…）`);
          }
          buffer = bytes;
          break;
        } catch (error) {
          if (error instanceof RangeDownloadUnavailableError) throw error;
          lastMessage = error instanceof Error ? error.message : String(error);
        }
      }
      if (!buffer) {
        throw new Error(`文件第 ${index + 1} 块重试 ${CHUNK_ATTEMPTS} 次仍失败（偏移 ${start} 字节）：${lastMessage}。` +
          '已校验的分块保留，下次同步可继续。');
      }
      writeSync(fd, buffer, 0, buffer.length, start);
      done += buffer.length;
      options.onProgress?.(done, plan.size);
    }
  } finally {
    closeSync(fd);
  }

  const finalSize = statSync(tmp).size;
  if (finalSize !== plan.size || (options.size !== undefined && finalSize !== options.size)) {
    await removeQuietly(tmp);
    throw new Error(`分块文件大小不匹配：实际 ${finalSize} 字节，应为 ${options.size ?? plan.size} 字节`);
  }
  const actual = await fileSha1(tmp);
  if (options.sha1 && actual.toLowerCase() !== options.sha1.toLowerCase()) {
    await removeQuietly(tmp);
    throw new Error(
      `每块都校验通过，但拼起来的整文件 sha1 不对（期望 ${options.sha1.slice(0, 12)}…，实际 ${actual.slice(0, 12)}…）。` +
        `多半是磁盘写坏了，换一个安装目录再试。`,
    );
  }
  await removeQuietly(dest);
  renameSync(tmp, dest);
}

export async function readJson<T>(url: string, timeoutMs = 60_000): Promise<T> {
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    /* 保持原样 */
  }
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const name = (error as Error).name;
    if (name === 'TimeoutError' || name === 'AbortError') {
      throw new Error(`${host} 在 ${Math.round(timeoutMs / 1000)} 秒内没有响应（网络不通或被限速）`);
    }
    throw new Error(`连接 ${host} 失败：${(error as Error).message}`);
  }
  if (!response.ok) throw new Error(`${host} 返回 HTTP ${response.status}`);
  try {
    return (await response.json()) as T;
  } catch (error) {
    throw new Error(`${host} 返回的内容不是有效 JSON：${(error as Error).message}`);
  }
}

export async function fileExists(filePath: string): Promise<boolean> {
  try {
    const info = await stat(filePath);
    return info.isFile();
  } catch {
    return false;
  }
}

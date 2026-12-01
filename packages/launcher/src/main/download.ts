import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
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

export async function matchesSha1(filePath: string, sha1: string | undefined): Promise<boolean> {
  if (!sha1) return existsSync(filePath) && statSync(filePath).size > 0;
  if (!existsSync(filePath)) return false;
  try {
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
export async function downloadFile(url: string, dest: string, options: DownloadOptions = {}): Promise<void> {
  const retries = options.retries ?? 3;
  ensureDir(path.dirname(dest));
  const tmp = `${dest}.part`;
  const idleMs = options.idleTimeoutMs ?? 90_000;
  let lastError: unknown = null;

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
      if (existsSync(tmp)) {
        const partSize = statSync(tmp).size;
        if (options.size && partSize > options.size) {
          unlinkSync(tmp); // 临时文件异常，重来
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
        unlinkSync(tmp); // 内容坏了，重来
        startAt = 0;
      }

      resetIdle();
      const headers: Record<string, string> = {};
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
      await new Promise<void>((resolve, reject) => {
        body.on('data', (chunk: Buffer) => {
          done += chunk.length;
          resetIdle();
          emitProgress();
        });
        body.on('error', reject);
        out?.on('error', reject);
        out?.on('finish', () => {
          emitProgress(true);
          resolve();
        });
        body.pipe(out!);
      });
      clearIdle();
      // 兜底：body 若被中间层"优雅"截断（没有触发 error），收到的字节数会少于预期。
      if (total > 0 && done !== total) {
        throw new Error(`下载不完整（收到 ${done} / 应为 ${total} 字节）：${url}`);
      }
      if (options.sha1) {
        const actual = await fileSha1(tmp);
        if (actual.toLowerCase() !== options.sha1.toLowerCase()) {
          throw new Error(`文件校验失败（sha1 不匹配）：${url}`);
        }
      }
      if (existsSync(dest)) unlinkSync(dest);
      renameSync(tmp, dest);
      return;
    } catch (error) {
      lastError = error;
      clearIdle();
      out?.destroy();
      // 保留 .part 供下次续传；只有校验失败（内容确定是坏的）才清掉
      if (error instanceof Error && error.message.includes('sha1 不匹配') && existsSync(tmp)) {
        try {
          unlinkSync(tmp);
        } catch {
          /* ignore */
        }
      }
      if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, 600 * attempt));
    } finally {
      activeAborts.delete(controller);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function readJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`请求失败（HTTP ${response.status}）：${url}`);
  return (await response.json()) as T;
}

export async function fileExists(filePath: string): Promise<boolean> {
  try {
    const info = await stat(filePath);
    return info.isFile();
  } catch {
    return false;
  }
}

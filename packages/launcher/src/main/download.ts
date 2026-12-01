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
  onProgress?: (bytesDone: number, bytesTotal: number) => void;
}

/** 下载到临时文件，校验 sha1 后原子替换目标文件；失败自动重试 */
export async function downloadFile(url: string, dest: string, options: DownloadOptions = {}): Promise<void> {
  const retries = options.retries ?? 3;
  ensureDir(path.dirname(dest));
  const tmp = `${dest}.part`;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      if (existsSync(tmp)) unlinkSync(tmp);
      const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!response.ok || !response.body) {
        throw new Error(`下载失败（HTTP ${response.status}）：${url}`);
      }
      const total = Number(response.headers.get('content-length') ?? options.size ?? 0);
      let done = 0;
      const body = Readable.fromWeb(response.body as unknown as NodeWebReadableStream);
      const out = createWriteStream(tmp);
      options.onProgress?.(0, total);
      await new Promise<void>((resolve, reject) => {
        body.on('data', (chunk: Buffer) => {
          done += chunk.length;
          options.onProgress?.(done, total);
        });
        body.on('error', reject);
        out.on('error', reject);
        out.on('finish', () => resolve());
        body.pipe(out);
      });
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
      if (existsSync(tmp)) {
        try {
          unlinkSync(tmp);
        } catch {
          /* ignore */
        }
      }
      if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, 600 * attempt));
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

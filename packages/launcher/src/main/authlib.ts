import { createHash } from 'node:crypto';
import { createReadStream, existsSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { downloadFile, ensureDir, readJson } from './download.js';

const METADATA_SOURCES = [
  'https://authlib-injector.yushi.moe/artifact/latest.json',
  'https://bmclapi2.bangbang93.com/mirrors/authlib-injector/artifact/latest.json',
];

interface ArtifactMeta {
  version?: string;
  download_url?: string;
  checksums?: { sha256?: string };
}

export function authlibPath(installDir: string): string {
  return path.join(installDir, 'libraries', 'authlib-injector.jar');
}

export async function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/** 确保 authlib-injector.jar 存在，缺失或损坏时自动下载 */
export async function ensureAuthlibInjector(installDir: string, onStatus?: (message: string) => void): Promise<string> {
  const target = authlibPath(installDir);
  ensureDir(path.dirname(target));

  if (existsSync(target) && statSync(target).size > 100_000) {
    return target;
  }

  const staging = `${target}.download`;
  let lastError: unknown = null;
  for (const source of METADATA_SOURCES) {
    try {
      rmSync(staging, { force: true });
      onStatus?.('正在获取 authlib-injector 版本信息…');
      const meta = await readJson<ArtifactMeta>(source);
      if (!meta.download_url) throw new Error('版本信息缺少下载地址');
      onStatus?.(`正在下载 authlib-injector ${meta.version ?? ''}…`);
      await downloadFile(meta.download_url, staging);
      if (meta.checksums?.sha256) {
        const actual = await sha256File(staging);
        if (actual.toLowerCase() !== meta.checksums.sha256.toLowerCase()) {
          throw new Error('authlib-injector 校验失败');
        }
      }
      if (statSync(staging).size < 100_000) throw new Error('下载到的 authlib-injector 文件不完整');
      rmSync(target, { force: true });
      renameSync(staging, target);
      return target;
    } catch (error) {
      rmSync(staging, { force: true });
      lastError = error;
    }
  }
  throw new Error(
    `无法下载 authlib-injector：${lastError instanceof Error ? lastError.message : String(lastError)}。` +
      '可以手动把 authlib-injector.jar 放到 libraries 目录，然后重试。',
  );
}

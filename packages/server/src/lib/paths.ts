import fs from 'node:fs';
import path from 'node:path';
import { isSafeRelativePath } from '@mclink/shared';
import { resolveDataDir } from '../config.js';
import { badRequest } from './errors.js';

export function getDataDir(): string {
  return resolveDataDir();
}

export function packsRoot(): string {
  return path.join(getDataDir(), 'packs');
}

export function tmpRoot(): string {
  return path.join(getDataDir(), 'tmp');
}

export function texturesRoot(): string {
  return path.join(getDataDir(), 'textures');
}

export function packDir(slug: string): string {
  return path.join(packsRoot(), slug);
}

export function versionDir(slug: string, version: string): string {
  return path.join(packDir(slug), version);
}

export function ensureDataDirs(): void {
  fs.mkdirSync(packsRoot(), { recursive: true });
  fs.mkdirSync(tmpRoot(), { recursive: true });
  fs.mkdirSync(texturesRoot(), { recursive: true });
}

/** 把相对路径解析到 root 内部，任何越界都直接拒绝 */
export function resolveInside(root: string, relative: string): string {
  if (!isSafeRelativePath(relative)) throw badRequest(`非法路径：${relative}`);
  const target = path.resolve(root, relative);
  const rootWithSep = path.resolve(root) + path.sep;
  if (target !== path.resolve(root) && !target.startsWith(rootWithSep)) {
    throw badRequest(`路径越界：${relative}`);
  }
  return target;
}

/** 生成整合包内文件的下载地址（相对 API 根） */
export function packFileUrl(slug: string, version: string, relativePath: string): string {
  const encoded = relativePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `/packs/files/${encodeURIComponent(slug)}/${encodeURIComponent(version)}/${encoded}`;
}

/** 递归遍历目录，返回全部文件的相对 posix 路径 */
export function walkFiles(root: string, prefix = ''): string[] {
  const result: string[] = [];
  const entries = fs.readdirSync(path.join(root, prefix), { withFileTypes: true });
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) result.push(...walkFiles(root, relative));
    else if (entry.isFile()) result.push(relative);
  }
  return result;
}

import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import {
  MAX_PACK_BYTES,
  type LoaderType,
  type PackDetail,
  type PackFile,
  type PackManifest,
  type PackSummary,
  type PackVersionInfo,
  SCHEMA_VERSION,
  isSafeRelativePath,
} from '@mclink/shared';
import { all, get, run, tx } from '../db.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { packFileUrl, packDir, resolveInside, tmpRoot, versionDir, walkFiles } from '../lib/paths.js';
import { randomToken, sha1Hex } from '../lib/crypto.js';

export interface PackRow {
  id: number;
  slug: string;
  name: string;
  description: string;
  minecraft: string;
  loader_type: LoaderType;
  loader_version: string | null;
  java_major: number;
  latest_version_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface PackVersionRow {
  id: number;
  pack_id: number;
  version: string;
  notes: string;
  manifest: string;
  file_count: number;
  total_size: number;
  published: number;
  created_at: string;
}

export function getPackBySlug(slug: string): PackRow | undefined {
  return get<PackRow>('SELECT * FROM packs WHERE slug = ?', slug);
}

export function getPackById(id: number): PackRow | undefined {
  return get<PackRow>('SELECT * FROM packs WHERE id = ?', id);
}

export function getVersionRow(packId: number, version: string): PackVersionRow | undefined {
  return get<PackVersionRow>('SELECT * FROM pack_versions WHERE pack_id = ? AND version = ?', packId, version);
}

function latestRow(pack: PackRow): PackVersionRow | undefined {
  if (!pack.latest_version_id) return undefined;
  return get<PackVersionRow>('SELECT * FROM pack_versions WHERE id = ?', pack.latest_version_id);
}

export function toSummary(pack: PackRow): PackSummary {
  const latest = latestRow(pack);
  return {
    slug: pack.slug,
    name: pack.name,
    description: pack.description,
    minecraft: pack.minecraft,
    loader: { type: pack.loader_type, version: pack.loader_version },
    javaMajor: pack.java_major,
    latestVersion: latest?.version ?? null,
    fileCount: latest?.file_count ?? 0,
    totalSize: latest?.total_size ?? 0,
    updatedAt: latest?.created_at ?? pack.updated_at,
  };
}

export function toVersionInfo(row: PackVersionRow, latestId: number | null): PackVersionInfo {
  return {
    id: row.id,
    version: row.version,
    notes: row.notes,
    published: row.published === 1,
    latest: row.id === latestId,
    fileCount: row.file_count,
    totalSize: row.total_size,
    createdAt: row.created_at,
  };
}

export function listPacks(): PackSummary[] {
  const rows = all<PackRow>('SELECT * FROM packs ORDER BY updated_at DESC');
  return rows.map(toSummary);
}

export function listPublishedPacks(): PackSummary[] {
  return listPacks().filter((pack) => pack.latestVersion !== null);
}

export function getPackDetail(slug: string): PackDetail {
  const pack = getPackBySlug(slug);
  if (!pack) throw notFound('整合包不存在');
  const versions = all<PackVersionRow>(
    'SELECT * FROM pack_versions WHERE pack_id = ? ORDER BY created_at DESC',
    pack.id,
  );
  return {
    ...toSummary(pack),
    versions: versions.map((row) => toVersionInfo(row, pack.latest_version_id)),
  };
}

export function createPack(input: {
  slug: string;
  name: string;
  description?: string;
  minecraft: string;
  loaderType: LoaderType;
  loaderVersion?: string | null;
  javaMajor?: number;
}): PackRow {
  if (getPackBySlug(input.slug)) throw conflict('该整合包标识已存在');
  const now = new Date().toISOString();
  const result = run(
    `INSERT INTO packs (slug, name, description, minecraft, loader_type, loader_version, java_major, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    input.slug,
    input.name.trim(),
    input.description?.trim() ?? '',
    input.minecraft.trim(),
    input.loaderType,
    input.loaderVersion?.trim() || null,
    input.javaMajor ?? 17,
    now,
    now,
  );
  const pack = getPackById(result.lastInsertRowid);
  if (!pack) throw new Error('整合包创建失败');
  return pack;
}

export function updatePack(
  id: number,
  patch: Partial<{
    name: string;
    description: string;
    minecraft: string;
    loaderType: LoaderType;
    loaderVersion: string | null;
    javaMajor: number;
  }>,
): PackRow {
  const pack = getPackById(id);
  if (!pack) throw notFound('整合包不存在');
  run(
    `UPDATE packs SET name = ?, description = ?, minecraft = ?, loader_type = ?, loader_version = ?, java_major = ?, updated_at = ?
     WHERE id = ?`,
    patch.name?.trim() ?? pack.name,
    patch.description?.trim() ?? pack.description,
    patch.minecraft?.trim() ?? pack.minecraft,
    patch.loaderType ?? pack.loader_type,
    patch.loaderVersion === undefined ? pack.loader_version : patch.loaderVersion,
    patch.javaMajor ?? pack.java_major,
    new Date().toISOString(),
    id,
  );
  const updated = getPackById(id);
  if (!updated) throw notFound('整合包不存在');
  return updated;
}

export function deletePack(id: number): void {
  const pack = getPackById(id);
  if (!pack) throw notFound('整合包不存在');
  run('DELETE FROM packs WHERE id = ?', id);
  fs.rmSync(packDir(pack.slug), { recursive: true, force: true });
}

/**
 * 分块哈希：给启动器做「块级校验 + 坏块重下」用。
 * 玩家的加速器/代理有时会改写整段数据（长度不变、内容不同），整文件重下也救不回来；
 * 有了块哈希，启动器只重下坏掉的那几 MB，并且能报出具体偏移。
 */
const CHUNK_CACHE = new Map<string, { key: string; hashes: string[] }>();
const CHUNK_CACHE_LIMIT = 200;

export interface FileChunks {
  path: string;
  size: number;
  chunkSize: number;
  chunks: string[];
}

export function getFileChunks(
  slug: string,
  version: string | null,
  filePath: string,
  chunkSize: number,
): FileChunks {
  const manifest = getManifest(slug, version);
  const file = manifest.files.find((item) => item.path === filePath);
  if (!file) throw notFound('整合包里没有这个文件');
  const dir = versionDir(slug, manifest.pack.version);
  const abs = resolveInside(dir, filePath);
  if (!fs.existsSync(abs)) throw notFound('该文件在服务器上已丢失');
  const stat = fs.statSync(abs);
  if (stat.size !== file.size) throw conflict('服务器上的文件大小与清单不一致，请重新上传该版本');

  const cacheKey = `${slug}|${manifest.pack.version}|${filePath}|${chunkSize}`;
  const stamp = `${stat.size}|${stat.mtimeMs}`;
  const cached = CHUNK_CACHE.get(cacheKey);
  if (cached && cached.key === stamp) {
    return { path: filePath, size: stat.size, chunkSize, chunks: cached.hashes };
  }

  const buffers: string[] = [];
  const fd = fs.openSync(abs, 'r');
  try {
    for (let offset = 0; offset < stat.size; offset += chunkSize) {
      const length = Math.min(chunkSize, stat.size - offset);
      const buffer = Buffer.allocUnsafe(length);
      const read = fs.readSync(fd, buffer, 0, length, offset);
      buffers.push(sha1Hex(buffer.subarray(0, read)));
    }
  } finally {
    fs.closeSync(fd);
  }

  if (CHUNK_CACHE.size >= CHUNK_CACHE_LIMIT) {
    const oldest = CHUNK_CACHE.keys().next().value;
    if (oldest !== undefined) CHUNK_CACHE.delete(oldest);
  }
  CHUNK_CACHE.set(cacheKey, { key: stamp, hashes: buffers });
  return { path: filePath, size: stat.size, chunkSize, chunks: buffers };
}

export function getManifest(slug: string, version: string | null): PackManifest {
  const pack = getPackBySlug(slug);
  if (!pack) throw notFound('整合包不存在');
  let row: PackVersionRow | undefined;
  if (!version || version === 'latest') {
    row = latestRow(pack);
  } else {
    row = getVersionRow(pack.id, version);
  }
  if (!row) throw notFound('该整合包版本不存在');
  if (row.published !== 1) throw notFound('该版本尚未发布');
  const manifest = JSON.parse(row.manifest) as PackManifest;
  // 版本快照里存的是发布当刻的加载器版本。后台改了整合包的 Forge/Fabric 版本后，
  // 旧快照会一直把 null 或过期版本发给客户端（客户端拿 null 就得去联网探测，国内常常超时）。
  // 所以这里用 packs 表里的当前值覆盖，让后台改动立刻生效。
  return {
    ...manifest,
    pack: {
      ...manifest.pack,
      loader: { type: pack.loader_type, version: pack.loader_version },
    },
  };
}

const IGNORED_TOP_LEVEL = new Set(['__MACOSX']);
const IGNORED_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);
// 语义顶层目录：这些本来就是整合包根目录下的标准结构，
// 打 zip 时如果只压了 mods/ 文件夹，不能被当成"整包套壳"剥掉
const SEMANTIC_TOP_LEVEL = new Set([
  'mods',
  'config',
  'resourcepacks',
  'shaderpacks',
  'saves',
  'data',
  'defaultconfigs',
]);

export interface CreateVersionInput {
  packId: number;
  zipPath: string;
  version: string;
  notes?: string;
  publish?: boolean;
  makeLatest?: boolean;
}

export function createVersionFromZip(input: CreateVersionInput): PackVersionInfo {
  const pack = getPackById(input.packId);
  if (!pack) throw notFound('整合包不存在');

  const version = input.version.trim();
  if (!/^[0-9A-Za-z._-]{1,32}$/.test(version)) {
    throw badRequest('版本号只能包含字母、数字、点、下划线与短横线（最多 32 位）');
  }
  if (getVersionRow(pack.id, version)) throw conflict('该版本号已存在');

  const tempDir = path.join(tmpRoot(), `import-${randomToken(8)}`);
  fs.mkdirSync(tempDir, { recursive: true });

  try {
    const zip = new AdmZip(input.zipPath);
    const entries = zip.getEntries().filter((entry) => {
      if (entry.isDirectory) return false;
      const segments = entry.entryName.split('/');
      if (IGNORED_TOP_LEVEL.has(segments[0] ?? '')) return false;
      if (IGNORED_FILES.has(segments[segments.length - 1] ?? '')) return false;
      return true;
    });
    if (entries.length === 0) throw badRequest('压缩包是空的');

    const names = entries.map((entry) => entry.entryName.replace(/\\/g, '/'));
    for (const name of names) {
      if (!isSafeRelativePath(name)) throw badRequest(`压缩包内包含不安全路径：${name}`);
    }
    // 统一剥掉唯一的顶层目录（最常见的“整个文件夹打包”情况）；
    // 但 mods/、config/ 这类语义目录本身就是整合包结构，不能剥
    const firstSegments = new Set(names.map((name) => name.split('/')[0]));
    const onlyTop = [...firstSegments][0] ?? '';
    const stripPrefix = firstSegments.size === 1 && names.some((name) => name.includes('/')) && !SEMANTIC_TOP_LEVEL.has(onlyTop)
      ? onlyTop
      : '';

    let total = 0;
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      const rawName = names[i];
      if (!entry || !rawName) continue;
      const relative = stripPrefix ? rawName.slice(stripPrefix.length + 1) : rawName;
      if (!relative || !isSafeRelativePath(relative)) throw badRequest(`压缩包内包含不安全路径：${rawName}`);
      const data = entry.getData();
      total += data.length;
      if (total > MAX_PACK_BYTES) throw badRequest('整合包超过 8 GB 上限');
      const target = resolveInside(tempDir, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, data);
    }

    const files: PackFile[] = walkFiles(tempDir).map((relative) => {
      const absolute = resolveInside(tempDir, relative);
      const data = fs.readFileSync(absolute);
      return {
        path: relative,
        size: data.length,
        sha1: sha1Hex(data),
        url: packFileUrl(pack.slug, version, relative),
      };
    });
    files.sort((a, b) => a.path.localeCompare(b.path));

    const manifest: PackManifest = {
      schemaVersion: SCHEMA_VERSION,
      pack: {
        slug: pack.slug,
        name: pack.name,
        version,
        minecraft: pack.minecraft,
        loader: { type: pack.loader_type, version: pack.loader_version },
        javaMajor: pack.java_major,
      },
      files,
      createdAt: new Date().toISOString(),
    };

    const destination = versionDir(pack.slug, version);
    fs.rmSync(destination, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.renameSync(tempDir, destination);

    const now = new Date().toISOString();
    const inserted = tx(() => {
      const result = run(
        `INSERT INTO pack_versions (pack_id, version, notes, manifest, file_count, total_size, published, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        pack.id,
        version,
        input.notes?.trim() ?? '',
        JSON.stringify(manifest),
        files.length,
        total,
        input.publish === false ? 0 : 1,
        now,
      );
      if (input.publish !== false && input.makeLatest !== false) {
        run('UPDATE packs SET latest_version_id = ?, updated_at = ? WHERE id = ?', result.lastInsertRowid, now, pack.id);
      } else {
        run('UPDATE packs SET updated_at = ? WHERE id = ?', now, pack.id);
      }
      return result.lastInsertRowid;
    });

    const row = get<PackVersionRow>('SELECT * FROM pack_versions WHERE id = ?', inserted);
    if (!row) throw new Error('版本写入失败');
    const refreshed = getPackById(pack.id);
    return toVersionInfo(row, refreshed?.latest_version_id ?? null);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

export function setVersionFlags(
  versionId: number,
  flags: { published?: boolean; latest?: boolean },
): PackVersionInfo {
  const row = get<PackVersionRow>('SELECT * FROM pack_versions WHERE id = ?', versionId);
  if (!row) throw notFound('版本不存在');
  const pack = getPackById(row.pack_id);
  if (!pack) throw notFound('整合包不存在');

  if (flags.published !== undefined) {
    run('UPDATE pack_versions SET published = ? WHERE id = ?', flags.published ? 1 : 0, versionId);
  }
  if (flags.latest === true) {
    const publishedAfter = flags.published ?? row.published === 1;
    if (!publishedAfter) throw badRequest('未发布的版本不能设为最新版本');
    run('UPDATE packs SET latest_version_id = ?, updated_at = ? WHERE id = ?', versionId, new Date().toISOString(), pack.id);
  }
  if (flags.latest === false && pack.latest_version_id === versionId) {
    const fallback = get<PackVersionRow>(
      'SELECT * FROM pack_versions WHERE pack_id = ? AND published = 1 AND id <> ? ORDER BY created_at DESC LIMIT 1',
      pack.id,
      versionId,
    );
    run(
      'UPDATE packs SET latest_version_id = ?, updated_at = ? WHERE id = ?',
      fallback?.id ?? null,
      new Date().toISOString(),
      pack.id,
    );
  }

  const refreshedRow = get<PackVersionRow>('SELECT * FROM pack_versions WHERE id = ?', versionId);
  const refreshedPack = getPackById(pack.id);
  if (!refreshedRow) throw notFound('版本不存在');
  return toVersionInfo(refreshedRow, refreshedPack?.latest_version_id ?? null);
}

export function deleteVersion(versionId: number): void {
  const row = get<PackVersionRow>('SELECT * FROM pack_versions WHERE id = ?', versionId);
  if (!row) throw notFound('版本不存在');
  const pack = getPackById(row.pack_id);
  if (!pack) throw notFound('整合包不存在');
  run('DELETE FROM pack_versions WHERE id = ?', versionId);
  fs.rmSync(versionDir(pack.slug, row.version), { recursive: true, force: true });
  if (pack.latest_version_id === versionId) {
    const fallback = get<PackVersionRow>(
      'SELECT * FROM pack_versions WHERE pack_id = ? AND published = 1 ORDER BY created_at DESC LIMIT 1',
      pack.id,
    );
    run(
      'UPDATE packs SET latest_version_id = ?, updated_at = ? WHERE id = ?',
      fallback?.id ?? null,
      new Date().toISOString(),
      pack.id,
    );
  }
}

export function totalPackSize(): number {
  const row = get<{ s: number | null }>('SELECT SUM(total_size) AS s FROM pack_versions WHERE published = 1');
  return row?.s ?? 0;
}

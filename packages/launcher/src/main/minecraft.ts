import AdmZip from 'adm-zip';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { LoaderType } from '@mclink/shared';
import type { LaunchProgress } from '../shared/ipc.js';
import { downloadFile, ensureDir, fileSha1, readJson } from './download.js';
import { resolveJava } from './java.js';

const BMCLAPI = 'https://bmclapi2.bangbang93.com';

export interface Rule {
  action: 'allow' | 'disallow';
  os?: { name?: string; arch?: string; version?: string };
  features?: Record<string, boolean>;
}

export interface LibraryEntry {
  name: string;
  downloads?: {
    artifact?: { path: string; url: string; sha1?: string; size?: number };
    classifiers?: Record<string, { path: string; url: string; sha1?: string; size?: number }>;
  };
  natives?: Record<string, string>;
  rules?: Rule[];
  extract?: { exclude?: string[] };
  url?: string;
}

export interface VersionJson {
  id: string;
  type?: string;
  mainClass: string;
  assets?: string;
  assetIndex?: { id: string; url: string; sha1?: string; size?: number; totalSize?: number; virtual?: boolean; map_to_resources?: boolean };
  downloads?: { client?: { url: string; sha1?: string; size?: number } };
  libraries: LibraryEntry[];
  minecraftArguments?: string;
  arguments?: { game?: Array<string | { rules?: Rule[]; value: string | string[] }>; jvm?: Array<string | { rules?: Rule[]; value: string | string[] }> };
  javaVersion?: { majorVersion?: number };
  complianceLevel?: number;
}

interface VersionManifest {
  latest: { release: string; snapshot: string };
  versions: Array<{ id: string; type: string; url: string; sha1?: string; releaseTime: string }>;
}

export interface LaunchOptions {
  installDir: string;
  packDir: string;
  minecraft: string;
  loader: { type: LoaderType; version: string };
  javaMajor: number;
  javaPath: string | null;
  memory: { min: number; max: number };
  account: { name: string; uuid: string };
  accessToken: string;
  clientToken: string;
  apiRoot: string;
  authlibPath: string;
  onProgress?: (progress: LaunchProgress) => void;
  onLog?: (line: string) => void;
}

function osName(): 'windows' | 'osx' | 'linux' {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'osx';
  return 'linux';
}

function osArch(): string {
  if (process.arch === 'x64') return 'x64';
  if (process.arch === 'arm64') return 'arm64';
  return 'x86';
}

export function mirrorUrl(url: string): string {
  if (!/^https?:\/\//i.test(url)) return url;
  return url
    .replace('https://launchermeta.mojang.com', BMCLAPI)
    .replace('https://piston-meta.mojang.com', BMCLAPI)
    .replace('https://launcher.mojang.com', BMCLAPI)
    .replace('https://piston-data.mojang.com', BMCLAPI)
    .replace('https://resources.download.minecraft.net', `${BMCLAPI}/assets`)
    .replace('https://libraries.minecraft.net', `${BMCLAPI}/maven`)
    .replace('https://maven.fabricmc.net', `${BMCLAPI}/maven`)
    .replace('https://maven.quiltmc.org/repository/release', `${BMCLAPI}/maven`)
    // Forge 的库和安装器都挂在自家 maven 上，BMCLAPI 有镜像
    .replace('https://maven.minecraftforge.net', `${BMCLAPI}/maven`)
    .replace('https://files.minecraftforge.net/maven', `${BMCLAPI}/maven`);
}

function ruleMatches(rule: Rule): boolean {
  if (rule.os) {
    if (rule.os.name && rule.os.name !== osName()) return false;
    if (rule.os.arch && rule.os.arch !== osArch()) return false;
  }
  if (rule.features) {
    // 我们不带任何可选特性（demo / custom resolution 等）
    for (const value of Object.values(rule.features)) {
      if (value) return false;
    }
  }
  return true;
}

function allowedByRules(rules: Rule[] | undefined): boolean {
  if (!rules || rules.length === 0) return true;
  let allowed = false;
  for (const rule of rules) {
    if (!ruleMatches(rule)) continue;
    allowed = rule.action === 'allow';
  }
  return allowed;
}

function nativesClassifier(library: LibraryEntry): string | null {
  if (!library.natives) return null;
  const key = osName() === 'windows' ? 'windows' : osName() === 'osx' ? 'osx' : 'linux';
  return library.natives[key]?.replace('${arch}', osArch() === 'x64' ? '64' : '32') ?? null;
}

function libraryPathFromName(name: string): string {
  const [group, artifact, version, classifier] = name.split(':');
  const segments = group?.split('.') ?? [];
  const file = classifier ? `${artifact}-${version}-${classifier}.jar` : `${artifact}-${version}.jar`;
  return [...segments, artifact, version, file].join('/');
}

function libraryUrl(library: LibraryEntry): string {
  if (library.downloads?.artifact?.url) return mirrorUrl(library.downloads.artifact.url);
  const relative = (library.downloads?.artifact?.path ?? libraryPathFromName(library.name)).replace(/\\/g, '/');
  const base = (library.url ?? 'https://libraries.minecraft.net/').replace(/\/+$/, '');
  return mirrorUrl(`${base}/${relative}`);
}

export interface PreparedGame {
  versionJson: VersionJson;
  classpath: string[];
  nativesDir: string;
  assetsDir: string;
  assetsIndexId: string;
  mainClass: string;
  extraJvmArgs: string[];
  clientJar: string;
  /** 写进 -DignoreList / --version 的版本名：forge 是 1.20.1-forge-47.3.0 */
  versionName: string;
}

function emit(options: LaunchOptions, phase: LaunchProgress['phase'], percent: number, message: string): void {
  options.onProgress?.({ phase, percent: Math.max(0, Math.min(100, Math.round(percent))), message });
}

async function getVersionJson(options: LaunchOptions, versionId: string): Promise<{ json: VersionJson; source: VersionManifest }> {
  const cacheDir = path.join(options.installDir, 'cache');
  ensureDir(cacheDir);
  const manifestFile = path.join(cacheDir, 'version_manifest_v2.json');

  let manifest: VersionManifest | null = null;
  try {
    manifest = await readJson<VersionManifest>(`${BMCLAPI}/mc/game/version_manifest_v2.json`);
    writeFileSync(manifestFile, JSON.stringify(manifest), 'utf8');
  } catch {
    if (existsSync(manifestFile)) {
      manifest = JSON.parse(await import('node:fs').then((fs) => fs.readFileSync(manifestFile, 'utf8'))) as VersionManifest;
    }
  }
  if (!manifest) throw new Error('无法获取 Minecraft 版本清单，请检查网络后重试');

  const entry = manifest.versions.find((item) => item.id === versionId);
  if (!entry) throw new Error(`整合包指定的游戏版本 ${versionId} 不存在`);

  const json = await readJson<VersionJson>(mirrorUrl(entry.url));
  return { json, source: manifest };
}

async function downloadLibraries(options: LaunchOptions, libraries: LibraryEntry[], nativesDir: string): Promise<string[]> {
  const libRoot = path.join(options.installDir, 'libraries');
  ensureDir(libRoot);
  ensureDir(nativesDir);
  const classpath: string[] = [];
  const seen = new Set<string>();
  const applicable = libraries.filter((library) => allowedByRules(library.rules));

  for (let index = 0; index < applicable.length; index += 1) {
    const library = applicable[index]!;
    const relative = (library.downloads?.artifact?.path ?? libraryPathFromName(library.name)).replace(/\\/g, '/');
    const name = library.name;
    if (seen.has(relative)) continue;
    seen.add(relative);

    const target = path.join(libRoot, relative);
    const url = libraryUrl(library);
    try {
      await downloadFile(url, target, { sha1: library.downloads?.artifact?.sha1 });
      classpath.push(target);
    } catch (error) {
      options.onLog?.(`[MCLink] 跳过库 ${name}：${error instanceof Error ? error.message : String(error)}\n`);
    }

    const classifier = nativesClassifier(library);
    if (classifier) {
      const natives = library.downloads?.classifiers?.[classifier];
      if (natives?.path) {
        const nativesFile = path.join(libRoot, natives.path);
        await downloadFile(mirrorUrl(natives.url), nativesFile, { sha1: natives.sha1 });
        extractNatives(nativesFile, nativesDir);
      }
    } else if (/:(natives-[a-z0-9]+)$/i.test(name) && existsSync(target)) {
      // 1.19 之后 LWJGL natives 以独立 classifier 依赖形式出现
      extractNatives(target, nativesDir);
    }

    if (index % 8 === 0) {
      emit(options, 'libraries', (index / Math.max(applicable.length, 1)) * 45, `准备运行库 ${index + 1}/${applicable.length}`);
    }
  }
  return classpath;
}

function extractNatives(jarPath: string, nativesDir: string): void {
  try {
    const zip = new AdmZip(jarPath);
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      const name = entry.entryName;
      if (name.startsWith('META-INF/')) continue;
      if (name.includes('/')) continue;
      if (/\.(dll|so|dylib|jnilib)$/i.test(name) || /^(lib|lwjgl|jinput|glfw|openal|opengl)/i.test(name)) {
        const target = path.join(nativesDir, path.basename(name));
        if (!existsSync(target)) writeFileSync(target, entry.getData());
      }
    }
  } catch {
    /* 某些 jar 不包含本地库，忽略 */
  }
}

async function downloadAssets(options: LaunchOptions, versionJson: VersionJson): Promise<{ dir: string; id: string }> {
  const assetsRoot = path.join(options.installDir, 'assets');
  const indexId = versionJson.assetIndex?.id ?? versionJson.assets ?? versionJson.id;
  const indexDir = path.join(assetsRoot, 'indexes');
  const objectsDir = path.join(assetsRoot, 'objects');
  ensureDir(indexDir);
  ensureDir(objectsDir);

  const indexFile = path.join(indexDir, `${indexId}.json`);
  if (!versionJson.assetIndex?.url) {
    return { dir: assetsRoot, id: indexId };
  }
  await downloadFile(mirrorUrl(versionJson.assetIndex.url), indexFile, { sha1: versionJson.assetIndex.sha1 });

  const index = JSON.parse(await import('node:fs').then((fs) => fs.readFileSync(indexFile, 'utf8'))) as {
    objects: Record<string, { hash: string; size: number }>;
    virtual?: boolean;
    map_to_resources?: boolean;
  };

  const entries = Object.entries(index.objects ?? {});
  const total = Math.max(entries.length, 1);
  let done = 0;
  let failed = 0;

  const handle = async ([name, object]: (typeof entries)[number]): Promise<void> => {
    const hash = object.hash;
    const sub = hash.slice(0, 2);
    const target = path.join(objectsDir, sub, hash);
    if (!existsSync(target)) {
      await downloadFile(`${BMCLAPI}/assets/${sub}/${hash}`, target, { sha1: hash, size: object.size });
    }
    if (index.virtual || index.map_to_resources) {
      const virtualDir = path.join(assetsRoot, index.virtual ? 'virtual' : 'resources', indexId);
      const virtualTarget = path.join(virtualDir, name);
      ensureDir(path.dirname(virtualTarget));
      if (!existsSync(virtualTarget)) {
        await import('node:fs').then((fs) => fs.copyFileSync(target, virtualTarget));
      }
    }
    done += 1;
    if (done % 60 === 0 || done === entries.length) {
      emit(options, 'assets', 45 + (done / total) * 40, `下载资源文件 ${done}/${entries.length}`);
    }
  };

  // 资源文件多而小，串行下载会非常慢；这里开 8 个并发。
  // 单个文件失败不中断整次启动，收集起来最后统一重试一遍。
  const retry: Array<(typeof entries)[number]> = [];
  await runPool(entries, 8, async (entry) => {
    try {
      await handle(entry);
    } catch {
      retry.push(entry);
      failed += 1;
    }
  });

  for (let pass = 1; pass <= 2 && retry.length > 0; pass += 1) {
    const pending = retry.splice(0, retry.length);
    emit(options, 'assets', 85, `重试 ${pending.length} 个未完成的资源文件（第 ${pass} 次）…`);
    for (const entry of pending) {
      try {
        await handle(entry);
        failed -= 1;
      } catch {
        retry.push(entry);
      }
    }
  }

  if (retry.length > 0) {
    const sample = retry.slice(0, 3).map(([name]) => name).join(', ');
    throw new Error(`有 ${retry.length} 个资源文件下载失败（网络不稳定），例如 ${sample}。请检查网络后重试。`);
  }
  void failed;
  return { dir: assetsRoot, id: indexId };
}

/** 有限的并发池：按 limit 个一组跑完所有任务 */
async function runPool<T>(items: T[], limit: number, worker: (item: T, index: number) => Promise<void>): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      const item = items[index];
      if (item === undefined) continue;
      await worker(item, index);
    }
  });
  await Promise.all(runners);
}

async function loadFabricProfile(minecraft: string, loaderVersion: string): Promise<VersionJson> {  const meta = await readJson<VersionJson>(`https://meta.fabricmc.net/v2/versions/loader/${minecraft}/${loaderVersion}/profile/json`);
  // fabric 的库地址指向 maven.fabricmc.net，统一走镜像
  meta.libraries = (meta.libraries ?? []).map((library) => ({
    ...library,
    url: library.url ? mirrorUrl(library.url) : library.url,
    downloads: library.downloads?.artifact
      ? {
          artifact: {
            ...library.downloads.artifact,
            url: mirrorUrl(library.downloads.artifact.url),
          },
        }
      : library.downloads,
  }));
  return meta;
}

const FORGE_MAVEN = 'https://maven.minecraftforge.net';

/** Forge 的版本目录名形如 1.20.1-forge-47.3.0 */
function forgeVersionId(minecraft: string, forgeVersion: string): string {
  return `${minecraft}-forge-${forgeVersion}`;
}

/**
 * Forge 没有像 Fabric 那样的「合并好的 client profile」接口：
 * 必须先把 installer 下下来，用 `--installClient <dir>` 装进整合包目录，
 * 它会写出 versions/<id>/<id>.json（带 inheritsFrom）和 libraries。
 */
async function loadForgeProfile(
  options: LaunchOptions,
  minecraft: string,
  forgeVersion: string,
  vanilla: VersionJson,
): Promise<VersionJson> {
  const id = forgeVersionId(minecraft, forgeVersion);
  const jsonPath = path.join(options.installDir, 'versions', id, `${id}.json`);
  if (!existsSync(jsonPath)) {
    const cacheDir = path.join(options.installDir, 'cache');
    ensureDir(cacheDir);
    const installerPath = path.join(cacheDir, `forge-${minecraft}-${forgeVersion}-installer.jar`);
    const officialUrl = `${FORGE_MAVEN}/net/minecraftforge/forge/${minecraft}-${forgeVersion}/forge-${minecraft}-${forgeVersion}-installer.jar`;
    await ensureForgeInstaller(options, officialUrl, installerPath);

    // 安装器要求目录里有 launcher_profiles.json，否则会拒绝安装
    const profilesPath = path.join(options.installDir, 'launcher_profiles.json');
    if (!existsSync(profilesPath)) {
      writeFileSync(
        profilesPath,
        JSON.stringify({ profiles: {}, settings: {}, version: 3 }, null, 2),
        'utf8',
      );
    }

    emit(options, 'prepare', 7, '安装 Forge（首次需要一两分钟）…');
    const java = await resolveJava(Math.max(options.javaMajor, 8), options.javaPath);
    await runInstaller(java.path, installerPath, options.installDir, options);
  }

  if (!existsSync(jsonPath)) {
    throw new Error(`Forge 安装没有生成 ${id}.json，请检查 Java 版本与网络后重试`);
  }
  const child = JSON.parse(readFileSync(jsonPath, 'utf8')) as VersionJson & { inheritsFrom?: string };
  return mergeInherited(child, vanilla);
}

/**
 * 安装器必须和官方 sha1 一致才能用：镜像偶发会给出「长度相同但内容不同」的坏包，
 * 表现就是安装到 data/client.lzma 时报 java.util.zip.ZipException: invalid block type。
 */
async function ensureForgeInstaller(options: LaunchOptions, officialUrl: string, installerPath: string): Promise<void> {
  let expected: string | null = null;
  try {
    const text = await downloadText(`${officialUrl}.sha1`);
    expected = text.trim().split(/\s+/)[0]?.toLowerCase() ?? null;
  } catch {
    expected = null;
  }

  if (expected && existsSync(installerPath)) {
    const actual = await fileSha1(installerPath);
    if (actual === expected) return;
    rmSync(installerPath, { force: true });
  } else if (!expected && existsSync(installerPath)) {
    return;
  }

  emit(options, 'prepare', 6, '下载 Forge 安装器…');
  try {
    await downloadFile(officialUrl, installerPath, {
      sha1: expected ?? undefined,
      onProgress: (done, total) => {
        if (total > 0) emit(options, 'prepare', 6, `下载 Forge 安装器 ${Math.round((done / total) * 100)}%`);
      },
    });
  } catch (error) {
    options.onLog?.(`[MCLink] 官方源下载 Forge 安装器失败（${(error as Error).message}），改用镜像\n`);
    rmSync(installerPath, { force: true });
    await downloadFile(mirrorUrl(officialUrl), installerPath, {});
  }
}

function runInstaller(  javaPath: string,
  installerPath: string,
  targetDir: string,
  options: LaunchOptions,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(javaPath, ['-jar', installerPath, '--installClient', targetDir], {
      cwd: targetDir,
      windowsHide: true,
    });
    let output = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
      if (output.length > 20000) output = output.slice(-10000);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Forge 安装器退出码 ${code}：${output.trim().split('\n').slice(-6).join(' | ')}`));
    });
  });
}

/** 按 inheritsFrom 语义合并：子版本覆盖父版本，库按 name 去重（子优先），参数前后拼接。 */
function mergeInherited(child: VersionJson, parent: VersionJson): VersionJson {
  const libraries = new Map<string, LibraryEntry>();
  for (const library of parent.libraries ?? []) libraries.set(library.name, library);
  for (const library of child.libraries ?? []) libraries.set(library.name, library);

  return {
    ...parent,
    ...child,
    mainClass: child.mainClass || parent.mainClass,
    assets: child.assets ?? parent.assets,
    assetIndex: child.assetIndex ?? parent.assetIndex,
    downloads: child.downloads ?? parent.downloads,
    javaVersion: child.javaVersion ?? parent.javaVersion,
    libraries: [...libraries.values()],
    arguments: {
      game: [...(parent.arguments?.game ?? []), ...(child.arguments?.game ?? [])],
      jvm: [...(parent.arguments?.jvm ?? []), ...(child.arguments?.jvm ?? [])],
    },
  };
}

export async function prepareGame(options: LaunchOptions): Promise<PreparedGame> {
  emit(options, 'prepare', 1, '读取游戏版本信息…');
  const { json: vanilla } = await getVersionJson(options, options.minecraft);

  const versionDir = path.join(options.installDir, 'versions', options.minecraft);
  const nativesDir = path.join(versionDir, 'natives');
  ensureDir(versionDir);
  ensureDir(nativesDir);

  let versionJson: VersionJson = vanilla;
  let extraJvmArgs: string[] = [];
  let mainClass = vanilla.mainClass;
  let versionName = `${options.minecraft}-${options.loader.type}`;

  if (options.loader.type !== 'vanilla') {
    emit(options, 'prepare', 5, `获取 ${options.loader.type} 加载器配置…`);
    const loaderVersion = options.loader.version || (await latestLoaderVersion(options.loader.type, options.minecraft));

    if (options.loader.type === 'forge') {
      versionJson = await loadForgeProfile(options, options.minecraft, loaderVersion, vanilla);
      mainClass = versionJson.mainClass || mainClass;
      versionName = forgeVersionId(options.minecraft, loaderVersion);
    } else {
      const profile = await loadFabricProfile(options.minecraft, loaderVersion);
      mainClass = profile.mainClass || mainClass;
      versionJson = {
        ...vanilla,
        libraries: [...vanilla.libraries, ...profile.libraries],
        arguments: {
          game: vanilla.arguments?.game ?? [],
          jvm: [...(vanilla.arguments?.jvm ?? []), ...(profile.arguments?.jvm ?? [])],
        },
        mainClass,
      };
      extraJvmArgs = ['-DFabricMcEmu= net.minecraft.client.main.Main'];
      if (options.loader.type === 'quilt') {
        extraJvmArgs.push('-Dloader.quiltSide=client');
      }
    }
  }

  emit(options, 'prepare', 8, '下载客户端主程序…');
  const clientJar = path.join(versionDir, `${options.minecraft}.jar`);
  if (vanilla.downloads?.client?.url) {
    await downloadFile(mirrorUrl(vanilla.downloads.client.url), clientJar, {
      sha1: vanilla.downloads.client.sha1,
      size: vanilla.downloads.client.size,
    });
  }

  const classpath = await downloadLibraries(options, versionJson.libraries, nativesDir);
  // Forge 的 patched client jar（自动模块名 minecraft）已经在 libraries 里，
  // 再把 vanilla jar 加进 classpath 会让模块层出现两份同名包（_1._20._1 与 minecraft 冲突）。
  if (options.loader.type !== 'forge') classpath.push(clientJar);

  emit(options, 'assets', 45, '准备游戏资源…');
  const assets = await downloadAssets(options, vanilla);

  return {
    versionJson,
    classpath,
    nativesDir,
    assetsDir: assets.dir,
    assetsIndexId: assets.id,
    mainClass,
    extraJvmArgs,
    clientJar,
    versionName,
  };
}

async function latestLoaderVersion(type: LoaderType, minecraft: string): Promise<string> {
  if (type === 'vanilla') return '';
  if (type === 'forge') {
    const xml = await downloadText(`${FORGE_MAVEN}/net/minecraftforge/forge/maven-metadata.xml`);
    const versions = [...xml.matchAll(/<version>([^<]+)<\/version>/g)]
      .map((match) => match[1] ?? '')
      .filter((value) => value.startsWith(`${minecraft}-`) && !value.includes('-forge-'));
    const last = versions.at(-1);
    if (!last) throw new Error(`没有找到 ${minecraft} 可用的 Forge 版本`);
    return last.slice(minecraft.length + 1);
  }
  const list = await readJson<Array<{ version?: string; loader?: { version?: string } }>>(
    `https://meta.fabricmc.net/v2/versions/loader/${minecraft}`,
  );
  const first = list.find((item) => item.loader?.version)?.loader?.version ?? list[0]?.version;
  if (!first) throw new Error(`没有找到 ${minecraft} 可用的 ${type} 加载器版本`);
  return first;
}

async function downloadText(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`请求 ${url} 失败：HTTP ${response.status}`);
  return await response.text();
}

function replacePlaceholders(value: string, mapping: Record<string, string>): string {
  return value.replace(/\$\{([a-zA-Z_]+)\}/g, (match, key: string) => mapping[key] ?? match);
}

function collectArgs(
  entries: Array<string | { rules?: Rule[]; value: string | string[] }> | undefined,
  mapping: Record<string, string>,
): string[] {
  const result: string[] = [];
  for (const entry of entries ?? []) {
    if (typeof entry === 'string') {
      result.push(replacePlaceholders(entry, mapping));
      continue;
    }
    if (!allowedByRules(entry.rules)) continue;
    const values = Array.isArray(entry.value) ? entry.value : [entry.value];
    for (const value of values) {
      const replaced = replacePlaceholders(value, mapping);
      // 未解析的占位符（例如 ${auth_xuid} 在我们这里没有值）直接丢弃整项
      if (/\$\{[a-zA-Z_]+\}/.test(replaced)) continue;
      result.push(replaced);
    }
  }
  return result;
}

export interface RunningGame {
  process: ChildProcess;
  pid: number;
}

function isNewClasspathFormat(versionJson: VersionJson): boolean {
  const jvm = versionJson.arguments?.jvm ?? [];
  return jvm.some((entry) => (typeof entry === 'string' ? entry.includes('${classpath}') : false));
}

export async function launchGame(options: LaunchOptions): Promise<RunningGame> {
  const prepared = await prepareGame(options);

  emit(options, 'jvm', 88, '查找 Java 运行时…');
  const java = await resolveJava(options.javaMajor, options.javaPath);

  const classpathSeparator = process.platform === 'win32' ? ';' : ':';
  const mapping: Record<string, string> = {
    auth_player_name: options.account.name,
    version_name: prepared.versionName,
    game_directory: options.packDir,
    assets_root: prepared.assetsDir,
    game_assets: path.join(prepared.assetsDir, 'virtual', prepared.assetsIndexId),
    assets_index_name: prepared.assetsIndexId,
    auth_uuid: options.account.uuid.replace(/-/g, ''),
    auth_access_token: options.accessToken,
    auth_session: options.accessToken,
    clientid: options.clientToken,
    user_type: 'mojang',
    version_type: prepared.versionJson.type ?? 'release',
    user_properties: '{}',
    natives_directory: prepared.nativesDir,
    launcher_name: 'MCLink',
    launcher_version: '0.1.0',
    classpath: prepared.classpath.join(classpathSeparator),
    classpath_separator: classpathSeparator,
    library_directory: path.join(options.installDir, 'libraries'),
  };

  const jvmArgs: string[] = [
    `-Xms${options.memory.min}M`,
    `-Xmx${options.memory.max}M`,
    `-Djava.library.path=${prepared.nativesDir}`,
    `-Dminecraft.launcher.brand=MCLink`,
    `-Dminecraft.launcher.version=0.1.0`,
    `-Dfile.encoding=UTF-8`,
    `-javaagent:${options.authlibPath}=${options.apiRoot}`,
    ...prepared.extraJvmArgs,
  ];

  if (isNewClasspathFormat(prepared.versionJson)) {
    jvmArgs.push(...collectArgs(prepared.versionJson.arguments?.jvm, mapping));
  } else {
    jvmArgs.push('-Djava.library.path=' + prepared.nativesDir, '-cp', prepared.classpath.join(classpathSeparator));
  }

  const gameArgs = prepared.versionJson.arguments?.game
    ? collectArgs(prepared.versionJson.arguments.game, mapping)
    : (prepared.versionJson.minecraftArguments ?? '')
        .split(' ')
        .filter(Boolean)
        .map((part) => replacePlaceholders(part, mapping));

  const command = [...jvmArgs, prepared.mainClass, ...gameArgs];
  ensureDir(options.packDir);
  emit(options, 'jvm', 95, `启动游戏（Java ${java.major}）…`);

  const child = spawn(java.path, command, {
    cwd: options.packDir,
    env: { ...process.env },
    windowsHide: false,
  });

  child.stdout?.on('data', (chunk: Buffer) => options.onLog?.(chunk.toString('utf8')));
  child.stderr?.on('data', (chunk: Buffer) => options.onLog?.(chunk.toString('utf8')));
  child.on('error', (error) => options.onLog?.(`[MCLink] 启动失败：${error.message}\n`));

  emit(options, 'running', 100, '游戏已启动');
  return { process: child, pid: child.pid ?? 0 };
}

export function cleanNatives(dir: string): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    try {
      rmSync(path.join(dir, entry), { force: true });
    } catch {
      /* 文件被占用时忽略 */
    }
  }
}

export { mkdirSync };

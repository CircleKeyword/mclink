import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type { JavaInfo } from '../shared/ipc.js';
import { detectJava } from './java.js';
import { logEvent } from './log.js';

const execFileAsync = promisify(execFile);
const JAVA_BIN = process.platform === 'win32' ? 'java.exe' : 'java';

const ADOPTIUM_MIRRORS = [
  'https://mirrors.cernet.edu.cn/Adoptium',
  'https://mirrors.tuna.tsinghua.edu.cn/Adoptium',
];

interface AdoptiumPackage {
  name: string;
  link: string;
  checksum: string;
  size: number;
}

interface AdoptiumAsset {
  binary?: {
    package?: AdoptiumPackage;
  };
}

function adoptiumOs(): string {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'mac';
  return 'linux';
}

function adoptiumArch(): string {
  if (process.arch === 'arm64') return 'aarch64';
  if (process.arch === 'x64') return 'x64';
  throw new Error(`暂不支持为当前架构自动下载 Java：${process.platform}/${process.arch}`);
}

export function managedJavaRoot(installDir: string, major: number): string {
  return path.join(installDir, 'runtimes', `java-${major}`);
}

function findJavaBinInDir(root: string, depth = 4): string | null {
  if (!existsSync(root) || depth < 0) return null;
  const direct = path.join(root, 'bin', JAVA_BIN);
  if (existsSync(direct) && statSync(direct).isFile()) return direct;
  const macHome = path.join(root, 'Contents', 'Home', 'bin', JAVA_BIN);
  if (existsSync(macHome) && statSync(macHome).isFile()) return macHome;
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const found = findJavaBinInDir(path.join(root, entry.name), depth - 1);
    if (found) return found;
  }
  return null;
}

export async function findManagedJava(installDir: string, requiredMajor: number): Promise<JavaInfo | null> {
  const exactBin = findJavaBinInDir(managedJavaRoot(installDir, requiredMajor));
  if (exactBin) {
    const probed = await detectJava(exactBin);
    if (probed && probed.major >= requiredMajor) return probed;
  }
  const runtimesDir = path.join(installDir, 'runtimes');
  if (!existsSync(runtimesDir)) return null;
  const candidates: JavaInfo[] = [];
  for (const entry of readdirSync(runtimesDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith('java-')) continue;
    const bin = findJavaBinInDir(path.join(runtimesDir, entry.name));
    if (!bin) continue;
    const probed = await detectJava(bin);
    if (probed && probed.major >= requiredMajor) candidates.push(probed);
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.major - b.major);
  return candidates[0] ?? null;
}

async function fetchLatestTemurinPackage(major: number, osName: string, arch: string): Promise<AdoptiumPackage> {
  const url = `https://api.adoptium.net/v3/assets/latest/${major}/hotspot?architecture=${arch}&image_type=jre&os=${osName}&vendor=eclipse`;
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`查询 Temurin Java ${major} 失败（HTTP ${response.status}）`);
  }
  const assets = (await response.json()) as AdoptiumAsset[];
  const pkg = assets?.[0]?.binary?.package;
  if (!pkg?.link || !pkg?.name || !pkg?.checksum) {
    throw new Error(`Adoptium 未返回 ${osName}/${arch} 的 Java ${major} JRE 下载信息`);
  }
  return pkg;
}

async function downloadWithSha256(
  url: string,
  destPath: string,
  expectedSha256: string,
  expectedSize: number,
  onProgress?: (percent: number, message: string) => void,
  label = '',
): Promise<void> {
  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok || !response.body) {
    throw new Error(`HTTP ${response.status}`);
  }
  const total = Number(response.headers.get('content-length')) || expectedSize || 0;
  let downloaded = 0;
  const hash = createHash('sha256');
  const nodeStream = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>);
  nodeStream.on('data', (chunk: Buffer) => {
    downloaded += chunk.length;
    hash.update(chunk);
    if (total > 0 && onProgress) {
      const pct = Math.min(85, Math.round((downloaded / total) * 85));
      const mbDone = (downloaded / (1024 * 1024)).toFixed(1);
      const mbTotal = (total / (1024 * 1024)).toFixed(1);
      onProgress(pct, `下载 Java 运行时（${label} ${mbDone}/${mbTotal} MB）…`);
    }
  });
  await pipeline(nodeStream, createWriteStream(destPath));
  const actual = hash.digest('hex').toLowerCase();
  if (actual !== expectedSha256.toLowerCase()) {
    rmSync(destPath, { force: true });
    throw new Error(`SHA-256 校验失败（期望 ${expectedSha256.slice(0, 12)}…，实际 ${actual.slice(0, 12)}…）`);
  }
}

async function extractArchive(archivePath: string, extractDir: string): Promise<void> {
  mkdirSync(extractDir, { recursive: true });
  if (archivePath.toLowerCase().endsWith('.zip')) {
    const escapedSrc = archivePath.replace(/'/g, "''");
    const escapedDst = extractDir.replace(/'/g, "''");
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${escapedSrc}' -DestinationPath '${escapedDst}' -Force`],
      { timeout: 120_000 },
    );
  } else {
    await execFileAsync('tar', ['-xzf', archivePath, '-C', extractDir], { timeout: 120_000 });
  }
}

/**
 * 自动从镜像站（MirrorZ / 清华 TUNA）或 Adoptium 官方源下载并校验 Eclipse Temurin JRE，
 * 解压至 `<installDir>/runtimes/java-<major>/` 后返回可用 JavaInfo。
 */
export async function ensureManagedJava(
  major: number,
  installDir: string,
  onProgress?: (percent: number, message: string) => void,
): Promise<JavaInfo> {
  const existing = await findManagedJava(installDir, major);
  if (existing) return existing;

  const osName = adoptiumOs();
  const arch = adoptiumArch();
  onProgress?.(2, `正在查询 Java ${major} 运行时…`);
  const pkg = await fetchLatestTemurinPackage(major, osName, arch);

  const candidates = [
    ...ADOPTIUM_MIRRORS.map((mirror) => ({
      label: new URL(mirror).hostname,
      url: `${mirror}/${major}/jre/${arch}/${osName}/${encodeURIComponent(pkg.name)}`,
    })),
    { label: 'Adoptium 官方', url: pkg.link },
  ];

  const runtimesDir = path.join(installDir, 'runtimes');
  const tmpDir = path.join(runtimesDir, `.tmp-java-${major}-${Date.now()}`);
  const archivePath = path.join(tmpDir, pkg.name);
  const extractDir = path.join(tmpDir, 'extracted');
  const targetDir = managedJavaRoot(installDir, major);

  mkdirSync(tmpDir, { recursive: true });
  try {
    let downloaded = false;
    let lastError: unknown = null;
    for (const candidate of candidates) {
      try {
        logEvent('java', '尝试下载 Temurin JRE', { major, source: candidate.label, file: pkg.name });
        await downloadWithSha256(candidate.url, archivePath, pkg.checksum, pkg.size, onProgress, candidate.label);
        downloaded = true;
        break;
      } catch (error) {
        lastError = error;
        logEvent('java', 'Java 源下载失败，切换下一源', {
          major,
          source: candidate.label,
          reason: error instanceof Error ? error.message : String(error),
        });
        rmSync(archivePath, { force: true });
      }
    }
    if (!downloaded) {
      throw new Error(
        `自动下载 Java ${major} 失败：${lastError instanceof Error ? lastError.message : String(lastError)}`,
      );
    }

    onProgress?.(88, `解压 Java ${major} 运行时…`);
    await extractArchive(archivePath, extractDir);

    const extractedBin = findJavaBinInDir(extractDir);
    if (!extractedBin) {
      throw new Error(`解压 Java ${major} 后未找到 ${JAVA_BIN}`);
    }
    // archive 通常带一层顶层目录（如 jdk-17.0.x+y-jre）
    const relBin = path.relative(extractDir, extractedBin);
    const topDirName = relBin.split(path.sep)[0];
    const sourceRoot =
      topDirName && topDirName !== 'bin' && topDirName !== 'Contents'
        ? path.join(extractDir, topDirName)
        : extractDir;

    rmSync(targetDir, { recursive: true, force: true });
    mkdirSync(path.dirname(targetDir), { recursive: true });
    renameSync(sourceRoot, targetDir);

    const finalBin = findJavaBinInDir(targetDir);
    if (!finalBin) throw new Error(`安装 Java ${major} 后未找到 ${JAVA_BIN}`);
    if (process.platform !== 'win32') {
      try {
        chmodSync(finalBin, 0o755);
      } catch {
        /* ignore */
      }
    }

    const probed = await detectJava(finalBin);
    if (!probed) throw new Error(`下载的 Java ${major} 无法正常运行：${finalBin}`);
    onProgress?.(94, `已就绪：Java ${probed.major}（${probed.version}）`);
    logEvent('java', '自动安装 Temurin JRE 完成', { major: probed.major, version: probed.version, path: probed.path });
    return probed;
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

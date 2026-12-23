import { execFile } from 'node:child_process';
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { JavaInfo } from '../shared/ipc.js';

const run = promisify(execFile);

const JAVA_BIN = process.platform === 'win32' ? 'java.exe' : 'java';

function canonicalPath(filePath: string): string {
  try {
    return realpathSync(filePath);
  } catch {
    return path.resolve(filePath);
  }
}

function isFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isDirectory(dirPath: string): boolean {
  try {
    return statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

/** 将用户输入的 java 可执行文件或 JDK/JRE/bin 目录规范化为 java 可执行文件路径 */
function normalizeJavaBin(input: string): string {
  const cleaned = input.trim().replace(/^["']|["']$/g, '');
  if (!cleaned) return '';
  if (isFile(cleaned)) return cleaned;
  if (isDirectory(cleaned)) {
    const inBin = path.join(cleaned, 'bin', JAVA_BIN);
    if (isFile(inBin)) return inBin;
    const direct = path.join(cleaned, JAVA_BIN);
    if (isFile(direct)) return direct;
  }
  return cleaned;
}

function listSubdirs(root: string): string[] {
  if (!root || !existsSync(root)) return [];
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
      .map((entry) => path.join(root, entry.name))
      .filter(isDirectory);
  } catch {
    return [];
  }
}

function candidateDirs(): string[] {
  const dirs: string[] = [];
  if (process.env.JAVA_HOME) dirs.push(process.env.JAVA_HOME);
  if (process.env.JRE_HOME) dirs.push(process.env.JRE_HOME);

  if (process.platform === 'win32') {
    const programFiles = process.env.ProgramFiles ?? 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
    const vendors = ['Java', 'Eclipse Adoptium', 'Microsoft', 'Amazon Corretto', 'Zulu', 'BellSoft'];
    const roots = [
      ...vendors.map((vendor) => path.join(programFiles, vendor)),
      ...vendors.map((vendor) => path.join(programFilesX86, vendor)),
      path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Eclipse Adoptium'),
      path.join(os.homedir(), '.jdks'),
      path.join(os.homedir(), '.gradle', 'jdks'),
    ];
    for (const root of roots) {
      dirs.push(...listSubdirs(root));
    }
  } else if (process.platform === 'darwin') {
    for (const root of [
      '/Library/Java/JavaVirtualMachines',
      path.join(os.homedir(), 'Library', 'Java', 'JavaVirtualMachines'),
    ]) {
      for (const dir of listSubdirs(root)) {
        dirs.push(path.join(dir, 'Contents', 'Home'));
      }
    }
    for (const root of ['/opt/homebrew/opt', '/usr/local/opt']) {
      for (const dir of listSubdirs(root)) {
        if (/^openjdk/i.test(path.basename(dir))) dirs.push(dir);
      }
    }
    dirs.push(...listSubdirs(path.join(os.homedir(), '.jdks')));
    dirs.push(...listSubdirs(path.join(os.homedir(), '.gradle', 'jdks')));
    dirs.push(...listSubdirs(path.join(os.homedir(), '.sdkman', 'candidates', 'java')));
  } else {
    for (const root of [
      '/usr/lib/jvm',
      '/usr/local/lib/jvm',
      '/usr/java',
      path.join(os.homedir(), '.jdks'),
      path.join(os.homedir(), '.gradle', 'jdks'),
      path.join(os.homedir(), '.sdkman', 'candidates', 'java'),
    ]) {
      dirs.push(...listSubdirs(root));
    }
    for (const dir of listSubdirs('/opt')) {
      if (isFile(path.join(dir, 'bin', JAVA_BIN))) dirs.push(dir);
    }
    dirs.push('/usr');
  }
  return dirs;
}

/** 从 java -version 的版本字符串中解析大版本号（兼容 1.8.0_x、17.0.x、21+35、25-ea 等格式） */
export function parseJavaMajor(raw: string): number {
  const match = /^(?:1\.)?(\d+)/.exec(raw.trim());
  if (!match?.[1]) return 0;
  const major = Number(match[1]);
  return Number.isFinite(major) ? major : 0;
}

async function probe(javaPath: string): Promise<JavaInfo | null> {
  const binPath = normalizeJavaBin(javaPath);
  if (!binPath || !isFile(binPath)) return null;
  try {
    const { stderr, stdout } = await run(binPath, ['-version'], { timeout: 15_000 });
    const text = `${stderr}\n${stdout}`;
    const match = /version "([^"]+)"/.exec(text) ?? /(?:openjdk|java)\s+version\s+(\S+)/i.exec(text);
    if (!match?.[1]) return null;
    const raw = match[1];
    return { path: canonicalPath(binPath), major: parseJavaMajor(raw), version: raw };
  } catch {
    return null;
  }
}

async function findPathJavaBins(): Promise<string[]> {
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const args = process.platform === 'win32' ? [JAVA_BIN] : ['-a', JAVA_BIN];
    const { stdout } = await run(cmd, args, { timeout: 10_000 });
    return stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    if (process.platform === 'win32') return [];
    try {
      const { stdout } = await run('which', [JAVA_BIN], { timeout: 10_000 });
      return stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    } catch {
      return [];
    }
  }
}

export async function detectJava(explicitPath?: string | null): Promise<JavaInfo | null> {
  if (explicitPath) {
    return probe(explicitPath);
  }

  // 优先使用 JAVA_HOME / PATH（系统默认），其次返回检测到的最高版本
  if (process.env.JAVA_HOME) {
    const found = await probe(process.env.JAVA_HOME);
    if (found) return found;
  }

  for (const bin of await findPathJavaBins()) {
    const found = await probe(bin);
    if (found) return found;
  }

  const all = await detectAllJava();
  return all[0] ?? null;
}

/** 选择与所需大版本最接近的 Java：优先完全匹配，其次最低兼容版本 */
export async function resolveJava(required: number, explicitPath?: string | null): Promise<JavaInfo> {
  if (explicitPath) {
    const found = await probe(explicitPath);
    if (!found) throw new Error(`指定的 Java 无法运行：${explicitPath}`);
    if (required > 0 && found.major > 0 && found.major < required) {
      throw new Error(
        `指定的 Java 版本过低：当前为 Java ${found.major}（${found.version}），整合包需要 Java ${required}。`,
      );
    }
    return found;
  }
  const all = await detectAllJava();
  if (all.length === 0) {
    throw new Error(`没有找到 Java ${required}。请安装 Java ${required} 或在启动器设置里指定 java 路径。`);
  }
  const exact = all.find((info) => info.major === required);
  if (exact) return exact;
  const compatible = all.filter((info) => info.major >= required).sort((a, b) => a.major - b.major)[0];
  if (compatible) return compatible;
  const summary = all.map((info) => `Java ${info.major}`).join('、');
  throw new Error(
    `没有找到 Java ${required} 或更高版本（当前检测到：${summary}）。请安装 Java ${required} 或在启动器设置里指定 java 路径。`,
  );
}

export async function detectAllJava(): Promise<JavaInfo[]> {
  const candidates: string[] = [];
  if (process.env.JAVA_HOME) candidates.push(process.env.JAVA_HOME);
  if (process.env.JRE_HOME) candidates.push(process.env.JRE_HOME);
  candidates.push(...(await findPathJavaBins()));
  candidates.push(...candidateDirs());

  const seen = new Set<string>();
  const uniqueBins: string[] = [];
  for (const raw of candidates) {
    const bin = normalizeJavaBin(raw);
    if (!bin || !isFile(bin)) continue;
    const key = canonicalPath(bin);
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueBins.push(key);
  }

  const results = await Promise.all(uniqueBins.map((bin) => probe(bin)));
  return results.filter((info): info is JavaInfo => info !== null).sort((a, b) => b.major - a.major);
}

import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { JavaInfo } from '../shared/ipc.js';

const run = promisify(execFile);

const JAVA_BIN = process.platform === 'win32' ? 'java.exe' : 'java';

function candidateDirs(): string[] {
  const dirs: string[] = [];
  if (process.env.JAVA_HOME) dirs.push(process.env.JAVA_HOME);
  if (process.env.JRE_HOME) dirs.push(process.env.JRE_HOME);

  if (process.platform === 'win32') {
    const roots = [
      'C:\\Program Files\\Java',
      'C:\\Program Files\\Eclipse Adoptium',
      'C:\\Program Files\\Microsoft',
      'C:\\Program Files\\Amazon Corretto',
      'C:\\Program Files\\Zulu',
      'C:\\Program Files\\BellSoft',
      path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Eclipse Adoptium'),
      path.join(os.homedir(), '.jdks'),
    ];
    for (const root of roots) {
      if (!root || !existsSync(root)) continue;
      try {
        for (const entry of readdirSync(root, { withFileTypes: true })) {
          if (entry.isDirectory()) dirs.push(path.join(root, entry.name));
        }
      } catch {
        /* ignore */
      }
    }
  } else {
    for (const root of ['/usr/lib/jvm', '/usr/java', path.join(os.homedir(), '.jdks')]) {
      if (!existsSync(root)) continue;
      try {
        for (const entry of readdirSync(root, { withFileTypes: true })) {
          if (entry.isDirectory()) dirs.push(path.join(root, entry.name));
        }
      } catch {
        /* ignore */
      }
    }
    dirs.push('/usr');
  }
  return dirs;
}

async function probe(javaPath: string): Promise<JavaInfo | null> {
  if (!existsSync(javaPath)) return null;
  try {
    const { stderr, stdout } = await run(javaPath, ['-version'], { timeout: 15_000 });
    const text = `${stderr}\n${stdout}`;
    const match = /version "([^"]+)"/.exec(text);
    if (!match?.[1]) return null;
    const raw = match[1];
    const parts = raw.split(/[._-]/);
    let major = Number(parts[0]);
    if (major === 1) major = Number(parts[1] ?? 0);
    return { path: javaPath, major: Number.isFinite(major) ? major : 0, version: raw };
  } catch {
    return null;
  }
}

export async function detectJava(explicitPath?: string | null): Promise<JavaInfo | null> {
  if (explicitPath) {
    const found = await probe(explicitPath);
    if (found) return found;
  }

  if (process.env.JAVA_HOME) {
    const candidate = path.join(process.env.JAVA_HOME, 'bin', JAVA_BIN);
    const found = await probe(candidate);
    if (found) return found;
  }

  for (const dir of candidateDirs()) {
    const candidate = path.join(dir, 'bin', JAVA_BIN);
    const found = await probe(candidate);
    if (found) return found;
  }

  // 落回 PATH
  try {
    const { stdout } = await run(process.platform === 'win32' ? 'where' : 'which', [JAVA_BIN], { timeout: 10_000 });
    const first = stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)[0];
    if (first) {
      const found = await probe(first);
      if (found) return found;
    }
  } catch {
    /* ignore */
  }
  return null;
}

/** 选择与所需大版本最接近的 Java：优先完全匹配，其次更高版本 */
export async function resolveJava(required: number, explicitPath?: string | null): Promise<JavaInfo> {
  if (explicitPath) {
    const found = await probe(explicitPath);
    if (!found) throw new Error(`指定的 Java 无法运行：${explicitPath}`);
    return found;
  }
  const all = await detectAllJava();
  if (all.length === 0) {
    throw new Error(`没有找到 Java ${required}。请安装 Java ${required} 或在启动器设置里指定 java 路径。`);
  }
  const exact = all.find((info) => info.major === required);
  if (exact) return exact;
  const compatible = all.filter((info) => info.major >= required).sort((a, b) => a.major - b.major)[0];
  return compatible ?? all.sort((a, b) => b.major - a.major)[0]!;
}

export async function detectAllJava(): Promise<JavaInfo[]> {
  const found: JavaInfo[] = [];
  const seen = new Set<string>();
  const push = (info: JavaInfo | null) => {
    if (!info || seen.has(info.path)) return;
    seen.add(info.path);
    found.push(info);
  };
  for (const dir of candidateDirs()) {
    push(await probe(path.join(dir, 'bin', JAVA_BIN)));
  }
  if (process.env.JAVA_HOME) push(await probe(path.join(process.env.JAVA_HOME, 'bin', JAVA_BIN)));
  return found.sort((a, b) => b.major - a.major);
}

import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

/** 单个日志文件上限，超过就滚到上一份 */
const MAX_BYTES = 2 * 1024 * 1024;

let logFilePath = '';
let initialized = false;

/** 日志落在 userData/logs/mclink.log，玩家反馈问题时直接把这个文件发过来即可 */
export function initLog(): string {
  if (initialized) return logFilePath;
  try {
    const dir = path.join(app.getPath('userData'), 'logs');
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'mclink.log');
    if (existsSync(file) && statSync(file).size > MAX_BYTES) {
      const previous = path.join(dir, 'mclink.previous.log');
      try {
        if (existsSync(previous)) renameSync(previous, `${previous}.old`);
      } catch {
        /* 忽略：滚不动就继续追加 */
      }
      try {
        renameSync(file, previous);
      } catch {
        /* 忽略 */
      }
    }
    logFilePath = file;
  } catch {
    /* userData 不可写时退化为只输出到控制台 */
    logFilePath = '';
  }
  initialized = true;
  return logFilePath;
}

export function getLogPath(): string {
  return logFilePath;
}

function write(line: string): void {
  if (!initialized) initLog();
  // 控制台照常输出，方便开发期直接看
  console.log(line);
  if (!logFilePath) return;
  try {
    appendFileSync(logFilePath, `${line}\n`, 'utf8');
  } catch {
    /* 磁盘满/权限问题不能反过来拖垮主进程 */
  }
}

export function serializeDetail(detail: unknown): string {
  if (detail === undefined) return '';
  try {
    const text = JSON.stringify(detail);
    return text && text !== '{}' ? ` ${text}` : '';
  } catch {
    return '';
  }
}

/** 普通事件：时间戳 + 作用域 + 内容 [+ JSON 细节] */
export function logEvent(scope: string, message: string, detail?: unknown): void {
  const stamp = new Date().toISOString();
  write(`${stamp} [${scope}] ${message}${serializeDetail(detail)}`);
}

/** 错误：带上错误名、消息和调用栈前几行 */
export function logError(scope: string, error: unknown, detail?: unknown): void {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const stack =
    error instanceof Error && error.stack
      ? `\n    ${error.stack.split('\n').slice(1, 7).join('\n    ')}`
      : '';
  logEvent(scope, `ERROR ${message}${stack}`, detail);
}

/** 主进程未捕获异常也落盘，避免只弹一个 "A JavaScript error occurred" 对话框 */
export function installCrashLogging(): void {
  process.on('uncaughtException', (error) => {
    logError('uncaughtException', error);
  });
  process.on('unhandledRejection', (reason) => {
    logError('unhandledRejection', reason);
  });
}

import nodemailer from 'nodemailer';
import { randomBytes } from 'node:crypto';
import type { AppConfig } from '../config.js';
import { all, get, run } from '../db.js';
import { sha256Hex } from '../lib/crypto.js';
import { tooManyRequests } from '../lib/errors.js';

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_WINDOW_MS = 60 * 1000;

let cached: { key: string; transport: nodemailer.Transporter } | null = null;

/** 邮件服务是否具备发信条件（enabled + host + user + from/user 齐全） */
export function emailConfigured(mail: AppConfig['mail']): boolean {
  return mail.enabled && !!mail.host && !!mail.user && !!(mail.from || mail.user);
}

/**
 * 按端口纠正 secure：465 是隐式 TLS（必须 true），25/587 是明文+STARTTLS（必须 false）。
 * 面板里填错组合时不再卡到超时，而是直接按正确方式连接。
 */
function resolveSecure(port: number, secure: boolean): boolean {
  if (port === 465) return true;
  if (port === 25 || port === 587) return false;
  return secure;
}

function getTransport(mail: AppConfig['mail']): nodemailer.Transporter {
  const secure = resolveSecure(mail.port, mail.secure);
  const key = `${mail.host}|${mail.port}|${secure}|${mail.user}|${mail.pass}`;
  if (cached?.key === key) return cached.transport;
  cached?.transport.close();
  const transport = nodemailer.createTransport({
    host: mail.host,
    port: mail.port,
    secure,
    auth: mail.user ? { user: mail.user, pass: mail.pass } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
  });
  cached = { key, transport };
  return transport;
}

/** 把 nodemailer 的底层错误翻译成能直接照着改配置的提示 */
function describeMailError(mail: AppConfig['mail'], error: unknown): string {
  const err = error as NodeJS.ErrnoException & { code?: string; response?: string };
  const code = String(err?.code ?? '');
  const detail = err?.message ?? String(error);
  if (/ECONNECTION|ETIMEDOUT|ESOCKET|ECONNREFUSED|EHOSTUNREACH|ENOTFOUND|EAI_AGAIN/i.test(`${code} ${detail}`)) {
    return `无法连接 SMTP 服务器 ${mail.host}:${mail.port}（${code || '连接失败'}）。465 端口=SSL，587/25 端口=STARTTLS；若服务器在云厂商，需确认出站端口未被封禁。`;
  }
  if (/EAUTH|535|535\s/i.test(`${code} ${detail} ${err?.response ?? ''}`)) {
    return 'SMTP 认证失败：请检查账号与授权码（多数邮箱要用「授权码」而不是登录密码）。';
  }
  return `邮件发送失败：${detail}`;
}

export async function sendEmail(
  mail: AppConfig['mail'],
  opts: { to: string; subject: string; text: string; html?: string },
): Promise<void> {
  const from = mail.from || mail.user;
  const transport = getTransport(mail);
  try {
    await transport.sendMail({ from, to: opts.to, subject: opts.subject, text: opts.text, html: opts.html });
  } catch (error) {
    cached = null;
    throw new Error(describeMailError(mail, error));
  }
}

/** 后台自检：返回 null 表示可用，否则返回可直接展示的错误原因 */
export async function checkEmailConnection(mail: AppConfig['mail']): Promise<string | null> {
  try {
    const transport = getTransport(mail);
    await transport.verify();
    return null;
  } catch (error) {
    cached = null;
    return describeMailError(mail, error);
  }
}

/** 生成 6 位数字验证码 */
export function generateCode(): string {
  const num = randomBytes(3).readUIntBE(0, 3) % 1000000;
  return String(num).padStart(6, '0');
}

/** 60 秒内同邮箱同用途是否还在节流窗口内（是则抛 tooManyRequests） */
export function assertNotThrottled(email: string, purpose: string): void {
  const emailNorm = email.trim().toLowerCase();
  const now = Date.now();
  const recent = get<{ created_at: string }>(
    `SELECT created_at FROM email_codes
     WHERE email = ? AND purpose = ? AND used_at IS NULL
     ORDER BY id DESC LIMIT 1`,
    emailNorm,
    purpose,
  );
  if (recent && now - new Date(recent.created_at).getTime() < RESEND_WINDOW_MS) {
    throw tooManyRequests('验证码发送太频繁，请 60 秒后再试');
  }
}

/** 邮件发送成功后把验证码落库（只存 sha256） */
export function storeCode(email: string, code: string, purpose: string): void {
  const emailNorm = email.trim().toLowerCase();
  const now = Date.now();
  run(
    `INSERT INTO email_codes (email, code_hash, purpose, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    emailNorm,
    sha256Hex(code),
    purpose,
    new Date(now + CODE_TTL_MS).toISOString(),
    new Date(now).toISOString(),
  );
}

/** 校验验证码；成功即标记为已用，返回 true */
export function verifyCode(email: string, code: string, purpose: string): boolean {
  const emailNorm = email.trim().toLowerCase();
  const row = get<{ id: number; expires_at: string }>(
    `SELECT id, expires_at FROM email_codes
     WHERE email = ? AND purpose = ? AND code_hash = ? AND used_at IS NULL
     ORDER BY id DESC LIMIT 1`,
    emailNorm,
    purpose,
    sha256Hex(code.trim()),
  );
  if (!row) return false;
  if (new Date(row.expires_at).getTime() < Date.now()) return false;
  const updated = run('UPDATE email_codes SET used_at = ? WHERE id = ? AND used_at IS NULL', new Date().toISOString(), row.id);
  return updated.changes === 1;
}

export function cleanExpiredCodes(): void {
  run('DELETE FROM email_codes WHERE expires_at < ?', new Date().toISOString());
}

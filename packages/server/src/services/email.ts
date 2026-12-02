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

function getTransport(mail: AppConfig['mail']): nodemailer.Transporter {
  const key = `${mail.host}|${mail.port}|${mail.secure}|${mail.user}|${mail.pass}`;
  if (cached?.key === key) return cached.transport;
  cached?.transport.close();
  const transport = nodemailer.createTransport({
    host: mail.host,
    port: mail.port,
    secure: mail.secure,
    auth: mail.user ? { user: mail.user, pass: mail.pass } : undefined,
  });
  cached = { key, transport };
  return transport;
}

export async function sendEmail(
  mail: AppConfig['mail'],
  opts: { to: string; subject: string; text: string; html?: string },
): Promise<void> {
  const from = mail.from || mail.user;
  const transport = getTransport(mail);
  await transport.sendMail({ from, to: opts.to, subject: opts.subject, text: opts.text, html: opts.html });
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
  run('UPDATE email_codes SET used_at = ? WHERE id = ?', new Date().toISOString(), row.id);
  return true;
}

export function cleanExpiredCodes(): void {
  run('DELETE FROM email_codes WHERE expires_at < ?', new Date().toISOString());
}

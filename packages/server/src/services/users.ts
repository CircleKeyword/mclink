import type { PublicUser, Role, SkinModel, UserStatus } from '@mclink/shared';
import { removeTextureIfUnused, textureUrlPath } from './textures.js';
import { all, get, run } from '../db.js';
import { avatarColorFor, hashPassword, normalizeUuid, offlineUuid, randomToken, sha256Hex, verifyPassword } from '../lib/crypto.js';
import { conflict, unauthorized } from '../lib/errors.js';

export interface UserRow {
  id: number;
  username: string;
  email: string | null;
  password_hash: string;
  role: Role;
  status: UserStatus;
  mc_name: string;
  mc_uuid: string;
  avatar_color: string;
  skin_hash: string | null;
  skin_model: SkinModel;
  cape_hash: string | null;
  ban_reason: string | null;
  created_at: string;
  last_login_at: string | null;
}

export function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    role: row.role,
    status: row.status,
    mcName: row.mc_name,
    mcUuid: row.mc_uuid,
    avatarColor: row.avatar_color,
    skinModel: row.skin_model === 'slim' ? 'slim' : 'default',
    skinUrl: row.skin_hash ? textureUrlPath(row.skin_hash) : null,
    capeUrl: row.cape_hash ? textureUrlPath(row.cape_hash) : null,
    createdAt: row.created_at,
  };
}

export function findUserById(id: number): UserRow | undefined {
  return get<UserRow>('SELECT * FROM users WHERE id = ?', id);
}

export function findUserByAccount(account: string): UserRow | undefined {
  return get<UserRow>(
    'SELECT * FROM users WHERE username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE',
    account,
    account,
  );
}

export function findUserByMcName(mcName: string): UserRow | undefined {
  return get<UserRow>('SELECT * FROM users WHERE mc_name = ? COLLATE NOCASE', mcName);
}

export function findUserByUuid(uuid: string): UserRow | undefined {
  return get<UserRow>('SELECT * FROM users WHERE mc_uuid = ? COLLATE NOCASE', uuid);
}

export interface CreateUserInput {
  username: string;
  email?: string | null;
  password: string;
  mcName?: string;
  role?: Role;
}

export function createUser(input: CreateUserInput): UserRow {
  const username = input.username.trim();
  const mcName = (input.mcName ?? username).trim();
  const email = input.email?.trim() ? input.email.trim().toLowerCase() : null;

  if (findUserByAccount(username)) throw conflict('用户名已被占用');
  if (email && findUserByAccount(email)) throw conflict('邮箱已被占用');
  if (findUserByMcName(mcName)) throw conflict('该游戏内 ID 已被绑定');

  const now = new Date().toISOString();
  const result = run(
    `INSERT INTO users (username, email, password_hash, role, status, mc_name, mc_uuid, avatar_color, created_at)
     VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
    username,
    email,
    hashPassword(input.password),
    input.role ?? 'member',
    mcName,
    offlineUuid(mcName),
    avatarColorFor(username),
    now,
  );
  const created = findUserById(result.lastInsertRowid);
  if (!created) throw new Error('用户创建失败');
  return created;
}

export function verifyLogin(account: string, password: string): UserRow {
  const user = findUserByAccount(account.trim());
  if (!user || !verifyPassword(password, user.password_hash)) {
    throw unauthorized('用户名或密码不正确');
  }
  if (user.status === 'banned') {
    throw unauthorized(user.ban_reason ? `账号已被封禁：${user.ban_reason}` : '账号已被封禁');
  }
  return user;
}

export function updatePassword(userId: number, password: string): void {
  run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(password), userId);
}

export function updateUserFields(
  userId: number,
  patch: {
    email?: string | null;
    mcName?: string;
    /** 直接指定游戏 UUID：老服务器从正版/其它认证迁过来时可保留原 UUID，世界存档不用改名 */
    mcUuid?: string | null;
    role?: Role;
    status?: UserStatus;
    banReason?: string | null;
  },
): UserRow {
  const user = findUserById(userId);
  if (!user) throw unauthorized('用户不存在');

  if (patch.mcName && patch.mcName !== user.mc_name) {
    const taken = findUserByMcName(patch.mcName);
    if (taken && taken.id !== userId) throw conflict('该游戏内 ID 已被其他账号绑定');
    run(
      'UPDATE users SET mc_name = ?, mc_uuid = ? WHERE id = ?',
      patch.mcName,
      offlineUuid(patch.mcName),
      userId,
    );
  }
  if (patch.mcUuid !== undefined) {
    const effectiveMcName = patch.mcName ?? user.mc_name;
    const uuid = patch.mcUuid === null ? offlineUuid(effectiveMcName) : normalizeUuid(patch.mcUuid);
    const existing = findUserByUuid(uuid);
    if (existing && existing.id !== userId) throw conflict('该 UUID 已被其他账号绑定');
    run('UPDATE users SET mc_uuid = ? WHERE id = ?', uuid, userId);
  }
  if (patch.email !== undefined) {
    const email = patch.email?.trim() ? patch.email.trim().toLowerCase() : null;
    if (email) {
      const existing = findUserByAccount(email);
      if (existing && existing.id !== userId) throw conflict('邮箱已被其他账号使用');
    }
    run('UPDATE users SET email = ? WHERE id = ?', email, userId);
  }
  if (patch.role) run('UPDATE users SET role = ? WHERE id = ?', patch.role, userId);
  if (patch.status) {
    run(
      'UPDATE users SET status = ?, ban_reason = ? WHERE id = ?',
      patch.status,
      patch.status === 'banned' ? (patch.banReason ?? null) : null,
      userId,
    );
  }
  const updated = findUserById(userId);
  if (!updated) throw new Error('用户更新失败');
  return updated;
}

export function listUsers(options: { q?: string; page: number; pageSize: number }): {
  rows: UserRow[];
  total: number;
} {
  const like = `%${(options.q ?? '').replace(/[%_]/g, (m) => `\\${m}`)}%`;
  const where = options.q
    ? `WHERE username LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' OR mc_name LIKE ? ESCAPE '\\'`
    : '';
  const params = options.q ? [like, like, like] : [];
  const total = get<{ c: number }>(`SELECT COUNT(*) AS c FROM users ${where}`, ...params)?.c ?? 0;
  const rows = all<UserRow>(
    `SELECT * FROM users ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
    ...params,
    options.pageSize,
    (options.page - 1) * options.pageSize,
  );
  return { rows, total };
}

export function countUsers(): number {
  return get<{ c: number }>('SELECT COUNT(*) AS c FROM users')?.c ?? 0;
}

export function touchLogin(userId: number): void {
  run('UPDATE users SET last_login_at = ? WHERE id = ?', new Date().toISOString(), userId);
}

/* --------------------------------- 会话管理 -------------------------------- */

export const SESSION_COOKIE = 'mclink_session';

export function createSession(
  userId: number,
  options: { kind?: 'web' | 'api' | 'oauth'; client?: string; ip?: string; ttlSeconds?: number } = {},
): { token: string; expiresAt: string } {
  const token = randomToken(32);
  const ttl = options.ttlSeconds ?? 30 * 24 * 3600;
  const expiresAt = new Date(Date.now() + ttl * 1000);
  run(
    `INSERT INTO sessions (token_hash, user_id, kind, client, ip, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    sha256Hex(token),
    userId,
    options.kind ?? 'web',
    options.client ?? null,
    options.ip ?? null,
    new Date().toISOString(),
    expiresAt.toISOString(),
  );
  return { token, expiresAt: expiresAt.toISOString() };
}

const SLIDING_EXTEND_THRESHOLD_MS = 15 * 24 * 3600 * 1000;
const SLIDING_TTL_MS = 30 * 24 * 3600 * 1000;

export function resolveSession(token: string): { user: UserRow; sessionKind: string } | null {
  if (!token) return null;
  const hash = sha256Hex(token);
  const row = get<{ user_id: number; kind: string; expires_at: string }>(
    'SELECT user_id, kind, expires_at FROM sessions WHERE token_hash = ?',
    hash,
  );
  if (!row) return null;
  const now = Date.now();
  const expiresAtMs = new Date(row.expires_at).getTime();
  if (expiresAtMs < now) {
    revokeSessionToken(token);
    return null;
  }
  const user = findUserById(row.user_id);
  if (!user || user.status === 'banned') return null;
  // 活跃会话自动滑动续期：仅针对非 OAuth 会话（OAuth 24h access_token 走 refresh_token 轮换）
  if (row.kind !== 'oauth' && expiresAtMs - now < SLIDING_EXTEND_THRESHOLD_MS) {
    run('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', new Date(now + SLIDING_TTL_MS).toISOString(), hash);
  }
  return { user, sessionKind: row.kind };
}

export function revokeSessionToken(token: string): void {
  run('DELETE FROM sessions WHERE token_hash = ?', sha256Hex(token));
}

export function revokeAllSessions(userId: number): void {
  run('DELETE FROM sessions WHERE user_id = ?', userId);
  run('DELETE FROM oauth_refresh_tokens WHERE user_id = ?', userId);
  run('UPDATE yggdrasil_tokens SET valid = 0 WHERE user_id = ?', userId);
  run('DELETE FROM mc_joins WHERE access_token IN (SELECT access_token FROM yggdrasil_tokens WHERE user_id = ?)', userId);
}

export function cleanExpiredSessions(): void {
  run('DELETE FROM sessions WHERE expires_at < ?', new Date().toISOString());
}

export function updateUserTexture(
  userId: number,
  patch: { skinHash?: string | null; skinModel?: SkinModel; capeHash?: string | null },
): UserRow {
  const user = findUserById(userId);
  if (!user) throw unauthorized('用户不存在');
  if (patch.skinHash !== undefined) {
    run('UPDATE users SET skin_hash = ? WHERE id = ?', patch.skinHash, userId);
  }
  if (patch.skinModel !== undefined) {
    run('UPDATE users SET skin_model = ? WHERE id = ?', patch.skinModel, userId);
  }
  if (patch.capeHash !== undefined) {
    run('UPDATE users SET cape_hash = ? WHERE id = ?', patch.capeHash, userId);
  }
  const updated = findUserById(userId);
  if (!updated) throw new Error('用户材质更新失败');
  return updated;
}

export function deleteUser(userId: number): void {
  const user = findUserById(userId);
  run('DELETE FROM users WHERE id = ?', userId);
  if (user) {
    removeTextureIfUnused(user.skin_hash);
    removeTextureIfUnused(user.cape_hash);
  }
}

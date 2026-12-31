import type { McSession } from '@mclink/shared';
import { get, run } from '../db.js';
import { randomBytes } from 'node:crypto';
import { YggdrasilError } from '../lib/errors.js';
import { offlineUuid, stripUuid } from '../lib/crypto.js';
import { getConfig } from '../config.js';
import { getDataDir } from '../lib/paths.js';
import { buildTexturesProperty } from './textures.js';
import { findUserById, findUserByMcName, findUserByUuid, verifyLogin, type UserRow } from './users.js';

const TOKEN_TTL_MS = 7 * 24 * 3600 * 1000;
const JOIN_TTL_MS = 2 * 60 * 1000;

function hexToken(): string {
  return randomBytes(16).toString('hex');
}

export interface YggdrasilProfile {
  id: string;
  name: string;
}

function profileOf(user: UserRow): YggdrasilProfile {
  return { id: stripUuid(user.mc_uuid), name: user.mc_name };
}

interface TokenRow {
  access_token: string;
  client_token: string;
  user_id: number;
  issued_at: string;
  expires_at: string;
  valid: number;
}

function issueToken(userId: number, ttlMs = TOKEN_TTL_MS): TokenRow {
  const now = new Date();
  const row: TokenRow = {
    access_token: hexToken(),
    client_token: hexToken(),
    user_id: userId,
    issued_at: now.toISOString(),
    expires_at: new Date(now.getTime() + ttlMs).toISOString(),
    valid: 1,
  };
  run(
    'INSERT INTO yggdrasil_tokens (access_token, client_token, user_id, issued_at, expires_at, valid) VALUES (?, ?, ?, ?, ?, 1)',
    row.access_token,
    row.client_token,
    row.user_id,
    row.issued_at,
    row.expires_at,
  );
  return row;
}

function requireValidToken(accessToken: string): TokenRow {
  const row = get<TokenRow>('SELECT * FROM yggdrasil_tokens WHERE access_token = ?', accessToken);
  if (!row || row.valid !== 1) {
    throw new YggdrasilError(403, 'ForbiddenOperationException', 'Invalid token.');
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    run('UPDATE yggdrasil_tokens SET valid = 0 WHERE access_token = ?', accessToken);
    throw new YggdrasilError(403, 'ForbiddenOperationException', 'Token expired.');
  }
  return row;
}

export interface AuthenticateResult {
  accessToken: string;
  clientToken: string;
  availableProfiles: YggdrasilProfile[];
  selectedProfile: YggdrasilProfile;
}

export function authenticate(username: string, password: string): AuthenticateResult {
  let user: UserRow;
  try {
    user = verifyLogin(username, password);
  } catch {
    throw new YggdrasilError(403, 'ForbiddenOperationException', 'Invalid credentials. Invalid username or password.');
  }
  if (user.status === 'banned') {
    throw new YggdrasilError(403, 'ForbiddenOperationException', 'This account has been banned.');
  }
  const token = issueToken(user.id);
  const profile = profileOf(user);
  return {
    accessToken: token.access_token,
    clientToken: token.client_token,
    availableProfiles: [profile],
    selectedProfile: profile,
  };
}

export function refresh(accessToken: string, clientToken: string | undefined): AuthenticateResult {
  const row = requireValidToken(accessToken);
  if (clientToken && row.client_token !== clientToken) {
    throw new YggdrasilError(403, 'ForbiddenOperationException', 'Invalid token.');
  }
  const user = findUserById(row.user_id);
  if (!user || user.status === 'banned') {
    throw new YggdrasilError(403, 'ForbiddenOperationException', 'Invalid token.');
  }
  run('UPDATE yggdrasil_tokens SET valid = 0 WHERE access_token = ?', accessToken);
  const issued = issueToken(user.id);
  const profile = profileOf(user);
  return {
    accessToken: issued.access_token,
    clientToken: row.client_token,
    availableProfiles: [profile],
    selectedProfile: profile,
  };
}

export function validate(accessToken: string): void {
  requireValidToken(accessToken);
}

export function invalidate(accessToken: string): void {
  run('UPDATE yggdrasil_tokens SET valid = 0 WHERE access_token = ?', accessToken);
}

export function join(accessToken: string, selectedProfile: string, serverId: string): void {
  const row = requireValidToken(accessToken);
  const user = findUserById(row.user_id);
  if (!user || user.status === 'banned') throw new YggdrasilError(403, 'ForbiddenOperationException', 'Invalid token.');
  if (stripUuid(user.mc_uuid) !== stripUuid(selectedProfile)) {
    throw new YggdrasilError(403, 'ForbiddenOperationException', 'Invalid profile.');
  }
  const expiresAt = new Date(Date.now() + JOIN_TTL_MS).toISOString();
  run(
    `INSERT INTO mc_joins (server_id, username, access_token, expires_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(server_id, username) DO UPDATE SET access_token = excluded.access_token, expires_at = excluded.expires_at`,
    serverId,
    user.mc_name,
    accessToken,
    expiresAt,
  );
}

export interface HasJoinedResult {
  id: string;
  name: string;
  properties: Array<{ name: string; value: string; signature?: string }>;
}

function propertiesOf(user: UserRow): Array<{ name: string; value: string; signature?: string }> {
  const prop = buildTexturesProperty(user, getConfig().site.publicUrl, getDataDir());
  return prop ? [prop] : [];
}

export function hasJoined(serverId: string, username: string): HasJoinedResult | null {
  const row = get<{ access_token: string; expires_at: string }>(
    'SELECT access_token, expires_at FROM mc_joins WHERE server_id = ? AND username = ? COLLATE NOCASE',
    serverId,
    username,
  );
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    run('DELETE FROM mc_joins WHERE server_id = ? AND username = ? COLLATE NOCASE', serverId, username);
    return null;
  }
  const token = get<TokenRow>('SELECT * FROM yggdrasil_tokens WHERE access_token = ?', row.access_token);
  if (!token || token.valid !== 1) return null;
  const user = findUserById(token.user_id);
  if (!user || user.status === 'banned') return null;
  return { ...profileOf(user), properties: propertiesOf(user) };
}

export function profile(uuid: string): HasJoinedResult {
  const user = findUserByUuid(uuid) ?? findUserByUuid(formatUuid(uuid));
  if (!user) throw new YggdrasilError(404, 'NotFound', 'Profile not found.');
  return { ...profileOf(user), properties: propertiesOf(user) };
}

function formatUuid(raw: string): string {
  const clean = stripUuid(raw);
  if (clean.length !== 32) return raw;
  return `${clean.slice(0, 8)}-${clean.slice(8, 12)}-${clean.slice(12, 16)}-${clean.slice(16, 20)}-${clean.slice(20)}`;
}

/** 供启动器直接取一段可用于 authlib-injector 的会话 */
export function createLauncherSession(user: UserRow, publicUrl: string): McSession {
  const token = issueToken(user.id);
  return {
    accessToken: token.access_token,
    clientToken: token.client_token,
    selectedProfile: profileOf(user),
    apiRoot: new URL('/api/yggdrasil', publicUrl).toString().replace(/\/$/, ''),
    authlibDownload: new URL('/downloads/authlib-injector.jar', publicUrl).toString(),
  };
}

export function ensureMcAccount(mcName: string): void {
  if (!findUserByMcName(mcName)) {
    throw new YggdrasilError(403, 'ForbiddenOperationException', 'This account has not been registered.');
  }
  const uuid = offlineUuid(mcName);
  if (!findUserByUuid(uuid)) {
    throw new YggdrasilError(403, 'ForbiddenOperationException', 'This account has not been registered.');
  }
}

export function cleanExpiredTokens(): void {
  const now = new Date().toISOString();
  run('DELETE FROM mc_joins WHERE expires_at < ?', now);
  run('DELETE FROM yggdrasil_tokens WHERE expires_at < ?', now);
}

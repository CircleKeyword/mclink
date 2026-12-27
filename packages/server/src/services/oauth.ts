import { DEFAULT_LAUNCHER_ID } from '@mclink/shared';
import { get, run, tx } from '../db.js';
import { randomToken, redirectPatternToRegExp, sha256Hex, verifyPkce } from '../lib/crypto.js';
import { badRequest, forbidden, unauthorized } from '../lib/errors.js';

export interface OAuthClientRow {
  client_id: string;
  name: string;
  redirect_pattern: string;
  created_at: string;
}

const LAUNCHER_REDIRECT = 'http://127.0.0.1:*';

export function ensureDefaultClients(): void {
  const existing = get<OAuthClientRow>('SELECT * FROM oauth_clients WHERE client_id = ?', DEFAULT_LAUNCHER_ID);
  if (existing) return;
  run(
    'INSERT INTO oauth_clients (client_id, name, redirect_pattern, created_at) VALUES (?, ?, ?, ?)',
    DEFAULT_LAUNCHER_ID,
    '启动器（本机回环回调）',
    LAUNCHER_REDIRECT,
    new Date().toISOString(),
  );
}

export function getClient(clientId: string): OAuthClientRow {
  const client = get<OAuthClientRow>('SELECT * FROM oauth_clients WHERE client_id = ?', clientId);
  if (!client) throw badRequest('未知的 OAuth 客户端');
  return client;
}

export function validateRedirect(client: OAuthClientRow, redirectUri: string): void {
  const pattern = redirectPatternToRegExp(client.redirect_pattern);
  if (!pattern.test(redirectUri)) throw badRequest('redirect_uri 与客户端登记的回调地址不匹配');
  // 回环地址额外做一次安全检查，避免被拼成内网串
  try {
    const url = new URL(redirectUri);
    if (client.redirect_pattern.startsWith('http://127.0.0.1') && url.hostname !== '127.0.0.1') {
      throw badRequest('redirect_uri 必须是本机回环地址');
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'ApiError') throw error;
    throw badRequest('redirect_uri 不是合法的 URL');
  }
}

export function createAuthorizationCode(input: {
  clientId: string;
  userId: number;
  redirectUri: string;
  scope: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
}): string {
  if (!/^[A-Za-z0-9_-]{43}$/.test(input.codeChallenge)) throw badRequest('PKCE code_challenge 格式无效');
  const code = randomToken(24);
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  run(
    `INSERT INTO oauth_codes (code, client_id, user_id, redirect_uri, scope, code_challenge, code_challenge_method, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    sha256Hex(code),
    input.clientId,
    input.userId,
    input.redirectUri,
    input.scope,
    input.codeChallenge,
    input.codeChallengeMethod,
    expiresAt,
  );
  return code;
}

export interface ExchangeResult {
  userId: number;
  scope: string;
}

export function exchangeAuthorizationCode(input: {
  clientId: string;
  code: string;
  redirectUri: string;
  codeVerifier?: string;
}): ExchangeResult {
  return tx(() => {
    const row = get<{
      code: string;
      client_id: string;
      user_id: number;
      redirect_uri: string;
      scope: string;
      code_challenge: string | null;
      code_challenge_method: string | null;
      expires_at: string;
      used_at: string | null;
    }>('SELECT * FROM oauth_codes WHERE code = ?', sha256Hex(input.code));

    if (!row) throw unauthorized('授权码无效');
    if (row.used_at) throw unauthorized('授权码已被使用');
    if (new Date(row.expires_at).getTime() < Date.now()) throw unauthorized('授权码已过期');
    if (row.client_id !== input.clientId) throw unauthorized('授权码与客户端不匹配');
    if (row.redirect_uri !== input.redirectUri) throw unauthorized('redirect_uri 与授权时不一致');
    if (!row.code_challenge || row.code_challenge_method !== 'S256') {
      throw unauthorized('授权码缺少有效的 PKCE S256 绑定');
    }
    if (!input.codeVerifier) throw unauthorized('缺少 PKCE code_verifier');
    if (!verifyPkce(input.codeVerifier, row.code_challenge)) throw unauthorized('PKCE 校验失败');

    const update = run(
      'UPDATE oauth_codes SET used_at = ? WHERE code = ? AND used_at IS NULL',
      new Date().toISOString(),
      row.code,
    );
    if (update.changes !== 1) throw unauthorized('授权码已被使用');
    return { userId: row.user_id, scope: row.scope };
  });
}

const REFRESH_TOKEN_TTL_SECONDS = 90 * 24 * 3600;

export function createRefreshToken(input: {
  clientId: string;
  userId: number;
  scope: string;
  ttlSeconds?: number;
}): string {
  const token = randomToken(32);
  const now = new Date();
  const ttl = input.ttlSeconds ?? REFRESH_TOKEN_TTL_SECONDS;
  const expiresAt = new Date(now.getTime() + ttl * 1000);
  run(
    `INSERT INTO oauth_refresh_tokens (token_hash, client_id, user_id, scope, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    sha256Hex(token),
    input.clientId,
    input.userId,
    input.scope,
    expiresAt.toISOString(),
    now.toISOString(),
  );
  return token;
}

export function consumeRefreshToken(input: { clientId: string; refreshToken: string }): ExchangeResult {
  return tx(() => {
    const hash = sha256Hex(input.refreshToken);
    const row = get<{
      token_hash: string;
      client_id: string;
      user_id: number;
      scope: string;
      expires_at: string;
      used_at: string | null;
    }>('SELECT * FROM oauth_refresh_tokens WHERE token_hash = ?', hash);

    if (!row) throw unauthorized('refresh_token 无效');
    if (row.used_at) throw unauthorized('refresh_token 已被使用');
    if (new Date(row.expires_at).getTime() < Date.now()) throw unauthorized('refresh_token 已过期');
    if (row.client_id !== input.clientId) throw unauthorized('refresh_token 与客户端不匹配');

    const update = run(
      'UPDATE oauth_refresh_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL',
      new Date().toISOString(),
      hash,
    );
    if (update.changes !== 1) throw unauthorized('refresh_token 已被使用');
    return { userId: row.user_id, scope: row.scope };
  });
}

export function cleanExpiredCodes(): void {
  const now = new Date().toISOString();
  run('DELETE FROM oauth_codes WHERE expires_at < ?', now);
  run('DELETE FROM oauth_refresh_tokens WHERE expires_at < ?', now);
}

export function assertScope(scope: string): string[] {
  const allowed = new Set(['openid', 'profile', 'mc', 'forum']);
  const scopes = scope.split(/\s+/).filter(Boolean);
  for (const item of scopes) {
    if (!allowed.has(item)) throw forbidden(`未支持的 scope：${item}`);
  }
  return scopes.length ? scopes : ['openid', 'profile'];
}

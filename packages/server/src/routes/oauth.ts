import type { FastifyPluginAsync } from 'fastify';
import { DEFAULT_LAUNCHER_ID, type OAuthTokenResponse } from '@mclink/shared';
import { getConfig } from '../config.js';
import { badRequest, unauthorized } from '../lib/errors.js';
import { createSession, findUserById, toPublicUser } from '../services/users.js';
import { optionalAuth } from '../lib/auth.js';
import {
  assertScope,
  consumeRefreshToken,
  createAuthorizationCode,
  createRefreshToken,
  exchangeAuthorizationCode,
  getClient,
  validateRedirect,
} from '../services/oauth.js';
import { audit } from '../services/audit.js';
import { logger } from '../lib/logger.js';

interface AuthorizeQuery {
  client_id?: string;
  redirect_uri?: string;
  response_type?: string;
  scope?: string;
  state?: string;
  code_challenge?: string;
  code_challenge_method?: string;
}

interface TokenBody {
  grant_type?: string;
  code?: string;
  refresh_token?: string;
  redirect_uri?: string;
  client_id?: string;
  code_verifier?: string;
}

const oauthRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/oauth/info', async (request) => {
    const config = getConfig();
    const base = config.site.publicUrl;
    return {
      issuer: base,
      client_id: DEFAULT_LAUNCHER_ID,
      authorization_endpoint: `${base}/api/oauth/authorize`,
      token_endpoint: `${base}/api/oauth/token`,
      scopes_supported: ['openid', 'profile', 'mc', 'forum'],
      response_types_supported: ['code'],
      code_challenge_methods_supported: ['S256'],
    };
  });

  app.get('/api/oauth/authorize', async (request, reply) => {
    const query = (request.query ?? {}) as AuthorizeQuery;
    const user = optionalAuth(request);
    if (!user) {
      const accept = typeof request.headers.accept === 'string' ? request.headers.accept : '';
      const agent = typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : '';
      // 浏览器打开授权页时直接跳登录，别给用户看一段 JSON。
      // 只看 Accept 不够：部分浏览器/系统「打开链接」发的是 `*/*`，那样会落到 401 分支，
      // 玩家登录完看到的是一行「请先登录」，看起来就像登录没生效。
      const looksLikeBrowser = accept.includes('text/html') || /Mozilla|Chrome|Chromium|Safari|Firefox|Edg|OPR/i.test(agent);
      logger.info('OAuth 授权需要登录', { looksLikeBrowser, ip: request.ip });
      if (looksLikeBrowser) {
        const next = request.url.replace(/^\/+/, '/');
        return reply.code(302).header('location', `/login?next=${encodeURIComponent(next)}`).send();
      }
      return reply.code(401).send({
        error: 'login_required',
        message: '请先登录后再授权启动器',
      });
    }

    const clientId = query.client_id || DEFAULT_LAUNCHER_ID;
    const client = getClient(clientId);
    const redirectUri = query.redirect_uri ?? '';
    if (!redirectUri) throw badRequest('缺少 redirect_uri');
    validateRedirect(client, redirectUri);

    if ((query.response_type ?? 'code') !== 'code') {
      throw badRequest('仅支持 response_type=code');
    }

    if (typeof query.state !== 'string' || !/^[A-Za-z0-9_-]{16,256}$/.test(query.state)) {
      throw badRequest('缺少有效的 OAuth state');
    }
    if (
      query.code_challenge_method !== 'S256' ||
      typeof query.code_challenge !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(query.code_challenge)
    ) {
      throw badRequest('必须使用有效的 PKCE S256');
    }
    const scope = assertScope(query.scope ?? 'openid profile mc forum').join(' ');
    const code = createAuthorizationCode({
      clientId,
      userId: user.id,
      redirectUri,
      scope,
      codeChallenge: query.code_challenge,
      codeChallengeMethod: query.code_challenge_method,
    });
    audit(user.id, 'oauth.authorize', `client:${clientId}`);
    logger.info('OAuth 授权码已签发', { userId: user.id, clientId, ip: request.ip });

    const target = new URL(redirectUri);
    target.searchParams.set('code', code);
    if (query.state) target.searchParams.set('state', query.state);
    return reply.code(302).header('location', target.toString()).send();
  });

  app.post(
    '/api/oauth/token',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply): Promise<OAuthTokenResponse> => {
    const body = (request.body ?? {}) as TokenBody;
    const grantType = body.grant_type ?? 'authorization_code';
    const clientId = body.client_id || DEFAULT_LAUNCHER_ID;

    let result;
    if (grantType === 'authorization_code') {
      if (!body.code) throw badRequest('缺少 code');
      try {
        result = exchangeAuthorizationCode({
          clientId,
          code: body.code,
          redirectUri: body.redirect_uri ?? '',
          codeVerifier: body.code_verifier,
        });
      } catch (error) {
        logger.warn('OAuth 换取 Token 失败', {
          clientId,
          ip: request.ip,
          reason: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    } else if (grantType === 'refresh_token') {
      if (!body.refresh_token) throw badRequest('缺少 refresh_token');
      try {
        result = consumeRefreshToken({
          clientId,
          refreshToken: body.refresh_token,
        });
      } catch (error) {
        logger.warn('OAuth 刷新 Token 失败', {
          clientId,
          ip: request.ip,
          reason: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    } else {
      return reply.code(400).send({
        error: 'unsupported_grant_type',
        message: '仅支持 authorization_code 或 refresh_token',
      });
    }

    const user = findUserById(result.userId);
    if (!user || user.status === 'banned') {
      logger.warn('OAuth 签发 Token 失败：账号不存在或已封禁', { userId: result.userId, clientId, ip: request.ip });
      throw unauthorized('账号不可用');
    }

    const ttlSeconds = 24 * 3600;
    const session = createSession(user.id, { kind: 'oauth', client: clientId, ip: request.ip, ttlSeconds });
    const refreshToken = createRefreshToken({ clientId, userId: user.id, scope: result.scope });
    audit(user.id, grantType === 'refresh_token' ? 'oauth.refresh' : 'oauth.token', `client:${clientId}`);
    logger.info(grantType === 'refresh_token' ? 'OAuth Token 已刷新' : 'OAuth 登录成功', {
      userId: user.id,
      clientId,
      ip: request.ip,
    });

    return {
      access_token: session.token,
      refresh_token: refreshToken,
      token_type: 'Bearer',
      expires_in: ttlSeconds,
      scope: result.scope,
      user: toPublicUser(user),
    };
  });
};

export default oauthRoutes;

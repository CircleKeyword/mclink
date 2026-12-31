import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { MAX_PACK_BYTES } from '@mclink/shared';
import { getConfig, isInitialized, resolveDataDir, resolveWebDist } from './config.js';
import { initDb } from './db.js';
import { ensureDataDirs, packsRoot } from './lib/paths.js';
import { ApiError, isApiError, notInitialized } from './lib/errors.js';
import { logger as log } from './lib/logger.js';
import { cleanExpiredSessions } from './services/users.js';
import { cleanExpiredCodes, ensureDefaultClients } from './services/oauth.js';
import { cleanExpiredTokens } from './services/yggdrasil.js';
import { cleanExpiredCodes as cleanExpiredEmailCodes } from './services/email.js';

import publicRoutes from './routes/public.js';
import setupRoutes from './routes/setup.js';
import authRoutes from './routes/auth.js';
import oauthRoutes from './routes/oauth.js';
import forumRoutes from './routes/forum.js';
import packRoutes from './routes/packs.js';
import mcRoutes from './routes/mc.js';
import yggdrasilRoutes from './routes/yggdrasil.js';
import adminRoutes from './routes/admin.js';
import downloadRoutes from './routes/downloads.js';
import textureRoutes from './routes/textures.js';

export interface BuildAppOptions {
  /** 覆盖前端静态目录，传 null 表示不托管前端 */
  webDist?: string | null;
  noWeb?: boolean;
}

const SETUP_ALLOWED = ['/api/setup/', '/api/public/', '/api/health', '/setup', '/assets/', '/favicon'];

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  initDb(resolveDataDir());
  ensureDataDirs();
  ensureDefaultClients();

  const app = Fastify({
    logger: false,
    trustProxy: process.env.MCLINK_TRUST_PROXY
      ? process.env.MCLINK_TRUST_PROXY.split(',').map((entry) => entry.trim()).filter(Boolean)
      : false,
    bodyLimit: 4 * 1024 * 1024,
  });

  await app.register(cookie);
  await app.register(cors, {
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      try {
        const requestOrigin = new URL(origin).origin;
        const configuredOrigin = new URL(getConfig().site.publicUrl).origin;
        callback(null, requestOrigin === configuredOrigin);
      } catch {
        callback(null, false);
      }
    },
    credentials: true,
    exposedHeaders: ['x-request-id'],
  });
  await app.register(multipart, {
    limits: { fileSize: MAX_PACK_BYTES, files: 1, fields: 24 },
  });
  await app.register(rateLimit, {
    global: true,
    max: 1200,
    timeWindow: '1 minute',
    allowList: ['127.0.0.1', '::1'],
  });

  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_request, body, done) => {
      try {
        done(null, Object.fromEntries(new URLSearchParams(body as string)));
      } catch (error) {
        done(error as Error);
      }
    },
  );

  app.setErrorHandler((error, request, reply) => {
    const isYggdrasil = request.url.startsWith('/api/yggdrasil');
    if (isApiError(error)) {
      if (isYggdrasil) {
        return reply.code(error.status).send({
          error: error.yggdrasilCode ?? 'ForbiddenOperationException',
          errorMessage: error.message,
        });
      }
      return reply.code(error.status).send({
        error: error.code,
        message: error.message,
        details: error.details,
      });
    }
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    const code = (error as { code?: string }).code ?? '';
    const message = error instanceof Error ? error.message : String(error);
    if (code === 'FST_REQ_FILE_TOO_LARGE' || status === 413) {
      return reply.code(413).send({ error: 'file_too_large', message: '上传内容超过大小上限' });
    }
    if (status === 429) {
      return reply.code(429).send({ error: 'rate_limited', message: '请求过于频繁，请稍后再试' });
    }
    if (status >= 400 && status < 500) {
      if (isYggdrasil) {
        return reply.code(status).send({ error: 'IllegalArgumentException', errorMessage: message });
      }
      return reply.code(status).send({ error: 'bad_request', message });
    }
    log.error('未处理的服务端错误', error);
    if (isYggdrasil) {
      return reply.code(500).send({ error: 'InternalServerError', errorMessage: '服务端内部错误' });
    }
    return reply.code(500).send({ error: 'internal_error', message: '服务端内部错误' });
  });

  app.addHook('onRequest', async (request) => {
    if (isInitialized()) return;
    const url = request.url.split('?')[0] ?? '';
    if (SETUP_ALLOWED.some((prefix) => url.startsWith(prefix))) return;
    if (url.startsWith('/api/')) throw notInitialized();
  });

  app.get('/api/health', async () => {
    const config = getConfig();
    return {
      ok: true,
      initialized: config.initialized,
      uptimeSeconds: Math.round(process.uptime()),
      time: new Date().toISOString(),
    };
  });

  await app.register(publicRoutes);
  await app.register(setupRoutes);
  await app.register(authRoutes);
  await app.register(oauthRoutes);
  await app.register(forumRoutes);
  await app.register(packRoutes);
  await app.register(mcRoutes);
  await app.register(yggdrasilRoutes);
  await app.register(adminRoutes);
  await app.register(downloadRoutes);
  await app.register(textureRoutes);

  await app.register(fastifyStatic, {
    root: packsRoot(),
    prefix: '/packs/files/',
    decorateReply: false,
    cacheControl: true,
    maxAge: '1h',
    index: false,
    setHeaders: (res) => {
      res.setHeader('x-content-type-options', 'nosniff');
    },
  });

  const webDist = options.noWeb === true ? null : options.webDist ?? resolveWebDist();
  if (webDist && fs.existsSync(path.join(webDist, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: webDist,
      prefix: '/',
      wildcard: true,
      index: ['index.html'],
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) res.setHeader('cache-control', 'no-cache');
        res.setHeader('x-content-type-options', 'nosniff');
      },
    });

    app.setNotFoundHandler((request, reply) => {
      const url = request.url.split('?')[0] ?? '';
      if (url.startsWith('/api/') || url.startsWith('/packs/files/') || url.startsWith('/downloads/') || url.startsWith('/textures/')) {
        return reply.code(404).send({ error: 'not_found', message: '接口不存在' });
      }
      return reply.type('text/html').send(fs.createReadStream(path.join(webDist, 'index.html')));
    });
  } else {
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'not_found', message: '接口不存在' });
      }
      return reply.code(404).send({
        error: 'web_not_built',
        message: '前端尚未构建：请先执行 pnpm build，或通过 MCLINK_WEB_DIST 指向已构建的前端目录',
      });
    });
  }

  const timer = setInterval(() => {
    try {
      cleanExpiredSessions();
      cleanExpiredCodes();
      cleanExpiredTokens();
      cleanExpiredEmailCodes();
    } catch (error) {
      log.warn('清理过期数据失败', error);
    }
  }, 10 * 60 * 1000);
  timer.unref();

  app.addHook('onClose', async () => {
    clearInterval(timer);
  });

  return app;
}

export { ApiError };

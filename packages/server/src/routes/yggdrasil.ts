import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { getConfig } from '../config.js';
import { badRequest } from '../lib/errors.js';
import { getDataDir } from '../lib/paths.js';
import { signaturePublicKey } from '../services/signing.js';
import { getSkinDomains } from '../services/textures.js';
import { logger } from '../lib/logger.js';
import { parse } from '../lib/validate.js';
import {
  authenticate,
  hasJoined,
  invalidate,
  join,
  profile,
  refresh,
  validate,
} from '../services/yggdrasil.js';

const credentialsSchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
  clientToken: z.string().optional(),
  agent: z.object({ name: z.string(), version: z.number() }).optional(),
});

const refreshSchema = z.object({
  accessToken: z.string().min(1),
  clientToken: z.string().optional(),
  selectedProfile: z.object({ id: z.string(), name: z.string() }).optional(),
  requestUser: z.boolean().optional(),
});

const tokenSchema = z.object({ accessToken: z.string().min(1), clientToken: z.string().optional() });

const joinSchema = z.object({
  accessToken: z.string().min(1),
  selectedProfile: z.string().min(1),
  serverId: z.string().min(1),
});

const yggdrasilRoutes: FastifyPluginAsync = async (app) => {
  const base = '/api/yggdrasil';

  /** authlib-injector 会读取这里的元信息 */
  app.get(base, async () => {
    const config = getConfig();
    return {
      meta: {
        serverName: config.site.name,
        implementationName: 'MCLink Yggdrasil',
        implementationVersion: '1.0.0',
        links: {
          homepage: config.site.publicUrl,
          register: `${config.site.publicUrl}/register`,
        },
        feature: { non_email_login: true },
      },
      skinDomains: getSkinDomains(config.site.publicUrl),
      // authlib-injector 会解析这个公钥；给空串会直接报 Bad signature public key
      signaturePublickey: signaturePublicKey(getDataDir()),
    };
  });

  app.post(`${base}/authserver/authenticate`, { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request) => {
    const input = parse(credentialsSchema, request.body);
    try {
      return authenticate(input.username, input.password);
    } catch (error) {
      logger.warn('Yggdrasil 登录失败', {
        username: input.username,
        ip: request.ip,
        reason: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  });

  app.post(`${base}/authserver/refresh`, async (request) => {
    const input = parse(refreshSchema, request.body);
    return refresh(input.accessToken, input.clientToken);
  });

  app.post(`${base}/authserver/validate`, async (request) => {
    const input = parse(tokenSchema, request.body);
    validate(input.accessToken);
    return {};
  });

  app.post(`${base}/authserver/invalidate`, async (request) => {
    const input = parse(tokenSchema, request.body);
    invalidate(input.accessToken);
    return {};
  });

  app.post(`${base}/sessionserver/session/minecraft/join`, async (request) => {
    const input = parse(joinSchema, request.body);
    join(input.accessToken, input.selectedProfile, input.serverId);
    return {};
  });

  app.get(`${base}/sessionserver/session/minecraft/hasJoined`, async (request, reply) => {
    const query = (request.query ?? {}) as { username?: string; serverId?: string };
    if (!query.username || !query.serverId) throw badRequest('缺少 username 或 serverId');
    const result = hasJoined(query.serverId, query.username);
    if (!result) return reply.code(204).send();
    return result;
  });

  app.get(`${base}/sessionserver/session/minecraft/profile/:uuid`, async (request) => {
    const { uuid } = request.params as { uuid: string };
    return profile(uuid);
  });
};

export default yggdrasilRoutes;

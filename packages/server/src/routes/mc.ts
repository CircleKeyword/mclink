import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { McSession } from '@mclink/shared';
import { getConfig } from '../config.js';
import { requireAuth, requireServerKey } from '../lib/auth.js';
import { parse } from '../lib/validate.js';
import { createLauncherSession } from '../services/yggdrasil.js';
import { pingMinecraft } from '../services/mc.js';
import { findUserByMcName } from '../services/users.js';
import { stripUuid } from '../lib/crypto.js';

const verifySchema = z.object({
  username: z.string().trim().min(1).max(32),
});

const mcRoutes: FastifyPluginAsync = async (app) => {
  /** 插件在玩家预登录阶段调用：判断该昵称是否已在站点注册 */
  app.post('/api/mc/verify', async (request) => {
    const config = getConfig();
    requireServerKey(request, config.secrets.serverKey);
    const input = parse(verifySchema, request.body);
    const user = findUserByMcName(input.username);
    const active = Boolean(user && user.status !== 'banned');
    return {
      registered: active,
      banned: user?.status === 'banned',
      username: input.username,
      uuid: active && user ? stripUuid(user.mc_uuid) : null,
      registeredAt: active && user ? user.created_at : null,
    };
  });

  /** 启动器登录成功后换取游戏会话 */
  app.post('/api/mc/token', async (request): Promise<McSession> => {
    const user = requireAuth(request);
    const config = getConfig();
    return createLauncherSession(user, config.site.publicUrl);
  });

  app.get('/api/mc/server', async () => {
    const config = getConfig();
    return pingMinecraft(config.minecraft.host, config.minecraft.port);
  });
};

export default mcRoutes;

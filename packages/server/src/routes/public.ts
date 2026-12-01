import type { FastifyPluginAsync } from 'fastify';
import { getConfig } from '../config.js';
import { pingMinecraft } from '../services/mc.js';
import { forumStats } from '../services/forum.js';
import { listPublishedPacks } from '../services/packs.js';
import { countUsers } from '../services/users.js';
import { buildPublicConfig } from '../services/site.js';

const publicRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/public/config', async () => buildPublicConfig());

  app.get('/api/public/status', async () => {
    const config = getConfig();
    return pingMinecraft(config.minecraft.host, config.minecraft.port);
  });

  app.get('/api/public/stats', async () => {
    const stats = forumStats();
    return {
      ...stats,
      users: countUsers(),
      packs: listPublishedPacks().length,
      minecraft: {
        host: getConfig().minecraft.host,
        port: getConfig().minecraft.port,
        version: getConfig().minecraft.version,
      },
    };
  });
};

export default publicRoutes;

import fs from 'node:fs';
import path from 'node:path';
import type { FastifyPluginAsync } from 'fastify';
import { getDataDir } from '../lib/paths.js';
import { notFound } from '../lib/errors.js';

const downloadRoutes: FastifyPluginAsync = async (app) => {
  app.get('/downloads/authlib-injector.jar', async (_request, reply) => {
    const file = path.join(getDataDir(), 'downloads', 'authlib-injector.jar');
    if (!fs.existsSync(file)) {
      throw notFound(
        '服务端未内置 authlib-injector.jar；启动器会自动下载并校验，如需自托管请把 jar 放到 data/downloads/authlib-injector.jar',
      );
    }
    reply.header('content-type', 'application/java-archive');
    reply.header('content-disposition', 'attachment; filename="authlib-injector.jar"');
    reply.header('cache-control', 'public, max-age=86400');
    return reply.send(fs.createReadStream(file));
  });
};

export default downloadRoutes;

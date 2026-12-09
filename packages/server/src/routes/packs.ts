import type { FastifyPluginAsync } from 'fastify';
import { getFileChunks, getManifest, getPackDetail, listPublishedPacks } from '../services/packs.js';
import { badRequest } from '../lib/errors.js';

const DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024;
const MIN_CHUNK_SIZE = 256 * 1024;
const MAX_CHUNK_SIZE = 16 * 1024 * 1024;

const packRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/packs', async () => ({ items: listPublishedPacks() }));

  app.get('/api/packs/:slug', async (request) => {
    const { slug } = request.params as { slug: string };
    const detail = getPackDetail(slug);
    return { ...detail, versions: detail.versions.filter((version) => version.published) };
  });

  app.get('/api/packs/:slug/manifest', async (request) => {
    const { slug } = request.params as { slug: string };
    const query = (request.query ?? {}) as { version?: string };
    return getManifest(slug, query.version ?? null);
  });

  app.get('/api/packs/:slug/versions/:version/manifest', async (request) => {
    const { slug, version } = request.params as { slug: string; version: string };
    return getManifest(slug, version);
  });

  // 块级哈希：启动器用它做「下完一块验一块」，只重下被网络中间层改坏的那几 MB
  app.get('/api/packs/:slug/versions/:version/chunks', async (request) => {
    const { slug, version } = request.params as { slug: string; version: string };
    const query = (request.query ?? {}) as { path?: string; size?: string };
    const filePath = (query.path ?? '').trim();
    if (!filePath) throw badRequest('缺少 path 参数');
    const requested = Number.parseInt(query.size ?? '', 10);
    const chunkSize = Number.isFinite(requested)
      ? Math.min(MAX_CHUNK_SIZE, Math.max(MIN_CHUNK_SIZE, requested))
      : DEFAULT_CHUNK_SIZE;
    return getFileChunks(slug, version, filePath, chunkSize);
  });
};

export default packRoutes;

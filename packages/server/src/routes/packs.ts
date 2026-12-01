import type { FastifyPluginAsync } from 'fastify';
import { getManifest, getPackDetail, listPublishedPacks } from '../services/packs.js';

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
};

export default packRoutes;

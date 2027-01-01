import fs from 'node:fs';
import path from 'node:path';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { SkinModel } from '@mclink/shared';
import { requireAuth } from '../lib/auth.js';
import { badRequest, notFound } from '../lib/errors.js';
import { texturesRoot } from '../lib/paths.js';
import { parse } from '../lib/validate.js';
import { audit } from '../services/audit.js';
import { MAX_TEXTURE_BYTES, removeTextureIfUnused, storeTexture } from '../services/textures.js';
import { toPublicUser, updateUserTexture } from '../services/users.js';

const skinModelSchema = z.object({
  model: z.enum(['default', 'slim']),
});

async function readTextureUpload(
  request: FastifyRequest,
): Promise<{ buffer: Buffer; fields: Record<string, string> }> {
  if (!request.isMultipart()) throw badRequest('请使用 multipart/form-data 上传 PNG 图片');
  const fields: Record<string, string> = {};
  let buffer: Buffer | null = null;

  for await (const part of request.parts()) {
    if (part.type === 'file') {
      if (part.fieldname !== 'file') {
        part.file.resume();
        continue;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of part.file) {
        const piece = chunk as Buffer;
        total += piece.length;
        if (total > MAX_TEXTURE_BYTES) {
          part.file.resume();
          throw badRequest(`材质文件不能超过 ${Math.round(MAX_TEXTURE_BYTES / 1024)} KB`);
        }
        chunks.push(piece);
      }
      if (part.file.truncated) {
        throw badRequest(`材质文件不能超过 ${Math.round(MAX_TEXTURE_BYTES / 1024)} KB`);
      }
      buffer = Buffer.concat(chunks);
    } else {
      fields[part.fieldname] = String(part.value ?? '');
    }
  }

  if (!buffer) throw badRequest('缺少图片文件');
  return { buffer, fields };
}

const textureRoutes: FastifyPluginAsync = async (app) => {
  app.get('/textures/:file', async (request, reply) => {
    const { file } = request.params as { file: string };
    const match = /^([0-9a-f]{64})\.png$/.exec(file);
    if (!match) throw notFound('材质不存在');
    const target = path.join(texturesRoot(), `${match[1]}.png`);
    if (!fs.existsSync(target)) throw notFound('材质不存在');
    reply.header('content-type', 'image/png');
    reply.header('access-control-allow-origin', '*');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('cache-control', 'public, max-age=31536000, immutable');
    return reply.send(fs.createReadStream(target));
  });

  app.post('/api/auth/textures/skin', async (request) => {
    const user = requireAuth(request);
    const { buffer, fields } = await readTextureUpload(request);
    const rawModel = (fields.model ?? '').trim();
    const model: SkinModel = rawModel === 'slim' ? 'slim' : rawModel === 'default' ? 'default' : user.skin_model;

    const stored = storeTexture(buffer, 'skin');
    const previousHash = user.skin_hash;
    const updated = updateUserTexture(user.id, { skinHash: stored.hash, skinModel: model });
    if (previousHash && previousHash !== stored.hash) removeTextureIfUnused(previousHash);
    audit(user.id, 'texture.skin.upload', `user:${user.id}`, { model, width: stored.width, height: stored.height });
    return { user: toPublicUser(updated) };
  });

  app.patch('/api/auth/textures/skin/model', async (request) => {
    const user = requireAuth(request);
    const input = parse(skinModelSchema, request.body);
    const updated = updateUserTexture(user.id, { skinModel: input.model });
    audit(user.id, 'texture.skin.model', `user:${user.id}`, { model: input.model });
    return { user: toPublicUser(updated) };
  });

  app.delete('/api/auth/textures/skin', async (request) => {
    const user = requireAuth(request);
    const previousHash = user.skin_hash;
    const updated = updateUserTexture(user.id, { skinHash: null });
    removeTextureIfUnused(previousHash);
    audit(user.id, 'texture.skin.delete', `user:${user.id}`);
    return { user: toPublicUser(updated) };
  });

  app.post('/api/auth/textures/cape', async (request) => {
    const user = requireAuth(request);
    const { buffer } = await readTextureUpload(request);
    const stored = storeTexture(buffer, 'cape');
    const previousHash = user.cape_hash;
    const updated = updateUserTexture(user.id, { capeHash: stored.hash });
    if (previousHash && previousHash !== stored.hash) removeTextureIfUnused(previousHash);
    audit(user.id, 'texture.cape.upload', `user:${user.id}`, { width: stored.width, height: stored.height });
    return { user: toPublicUser(updated) };
  });

  app.delete('/api/auth/textures/cape', async (request) => {
    const user = requireAuth(request);
    const previousHash = user.cape_hash;
    const updated = updateUserTexture(user.id, { capeHash: null });
    removeTextureIfUnused(previousHash);
    audit(user.id, 'texture.cape.delete', `user:${user.id}`);
    return { user: toPublicUser(updated) };
  });
};

export default textureRoutes;

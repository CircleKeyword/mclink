import { createHash, createSign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SkinModel } from '@mclink/shared';
import { get } from '../db.js';
import { randomToken, stripUuid } from '../lib/crypto.js';
import { badRequest } from '../lib/errors.js';
import { texturesRoot } from '../lib/paths.js';
import { signingKey } from './signing.js';

export type TextureKind = 'skin' | 'cape';

export const MAX_TEXTURE_BYTES = 256 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface VerifiedTexture {
  width: number;
  height: number;
}

export function validateTexturePng(buffer: Buffer, kind: TextureKind): VerifiedTexture {
  if (buffer.length === 0) throw badRequest('上传文件为空');
  if (buffer.length > MAX_TEXTURE_BYTES) {
    throw badRequest(`材质文件不能超过 ${Math.round(MAX_TEXTURE_BYTES / 1024)} KB`);
  }
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw badRequest('材质文件必须是有效的 PNG 图片');
  }
  const chunkLength = buffer.readUInt32BE(8);
  const chunkType = buffer.subarray(12, 16).toString('ascii');
  if (chunkType !== 'IHDR' || chunkLength < 13) {
    throw badRequest('PNG 文件头无效（缺少 IHDR）');
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);

  if (kind === 'skin') {
    const valid =
      (width === 64 && (height === 64 || height === 32)) ||
      (width === 128 && (height === 128 || height === 64));
    if (!valid) {
      throw badRequest(`皮肤尺寸不支持（${width}x${height}），仅支持 64x64、64x32、128x128 或 128x64 PNG`);
    }
  } else {
    const valid = (width === 64 && height === 32) || (width === 128 && height === 64);
    if (!valid) {
      throw badRequest(`披风尺寸不支持（${width}x${height}），仅支持 64x32 或 128x64 PNG`);
    }
  }

  return { width, height };
}

export function textureUrlPath(hash: string): string {
  return `/textures/${hash}.png`;
}

export function storeTexture(buffer: Buffer, kind: TextureKind): { hash: string; width: number; height: number } {
  const { width, height } = validateTexturePng(buffer, kind);
  const hash = createHash('sha256').update(buffer).digest('hex');
  const root = texturesRoot();
  fs.mkdirSync(root, { recursive: true });
  const target = path.join(root, `${hash}.png`);
  if (!fs.existsSync(target)) {
    const temp = path.join(root, `.${hash}.${randomToken(6)}.tmp`);
    fs.writeFileSync(temp, buffer, { mode: 0o644 });
    fs.renameSync(temp, target);
  }
  return { hash, width, height };
}

export function removeTextureIfUnused(hash: string | null | undefined): void {
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return;
  const row = get<{ c: number }>(
    'SELECT COUNT(*) AS c FROM users WHERE skin_hash = ? OR cape_hash = ?',
    hash,
    hash,
  );
  if ((row?.c ?? 0) > 0) return;
  fs.rmSync(path.join(texturesRoot(), `${hash}.png`), { force: true });
}

export function getSkinDomains(publicUrl: string): string[] {
  if (!publicUrl) return [];
  try {
    const { hostname } = new URL(publicUrl);
    return hostname ? [hostname] : [];
  } catch {
    return [];
  }
}

export interface TextureUser {
  mc_name: string;
  mc_uuid: string;
  skin_hash: string | null;
  skin_model: SkinModel;
  cape_hash: string | null;
}

export interface YggdrasilProperty {
  name: string;
  value: string;
  signature?: string;
}

/**
 * 按 Yggdrasil / authlib-injector 规范生成并签名 `textures` property：
 * signature 对 base64 编码后的 value 字符串做 RSA-SHA1 签名后再 base64 编码。
 */
export function buildTexturesProperty(
  user: TextureUser,
  publicUrl: string,
  dataDir: string,
): YggdrasilProperty | null {
  if (!user.skin_hash && !user.cape_hash) return null;
  const base = publicUrl.replace(/\/+$/, '');
  const textures: Record<string, { url: string; metadata?: { model: 'slim' } }> = {};

  if (user.skin_hash) {
    textures.SKIN = {
      url: new URL(textureUrlPath(user.skin_hash), `${base}/`).toString(),
      ...(user.skin_model === 'slim' ? { metadata: { model: 'slim' } } : {}),
    };
  }
  if (user.cape_hash) {
    textures.CAPE = {
      url: new URL(textureUrlPath(user.cape_hash), `${base}/`).toString(),
    };
  }

  const payload = {
    timestamp: Date.now(),
    profileId: stripUuid(user.mc_uuid),
    profileName: user.mc_name,
    textures,
  };
  const value = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
  const signature = createSign('RSA-SHA1').update(value, 'utf8').sign(signingKey(dataDir), 'base64');

  return {
    name: 'textures',
    value,
    signature,
  };
}

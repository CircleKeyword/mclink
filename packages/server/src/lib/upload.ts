import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyRequest } from 'fastify';
import { badRequest } from './errors.js';
import { randomToken } from './crypto.js';
import { tmpRoot } from './paths.js';

export interface UploadedZip {
  path: string;
  filename: string;
  fields: Record<string, string>;
}

/** 读取 multipart 表单里的 zip 文件与普通字段，文件落到 data/tmp/ */
export async function readZipUpload(request: FastifyRequest): Promise<UploadedZip> {
  if (!request.isMultipart()) throw badRequest('请使用 multipart/form-data 上传整合包');
  const fields: Record<string, string> = {};
  let zipPath: string | null = null;
  let filename = '';

  for await (const part of request.parts()) {
    if (part.type === 'file') {
      if (part.fieldname !== 'file') {
        await part.toBuffer();
        continue;
      }
      filename = part.filename ?? 'pack.zip';
      if (!/\.zip$/i.test(filename)) {
        await part.toBuffer();
        throw badRequest('整合包必须是 .zip 文件');
      }
      const target = path.join(tmpRoot(), `upload-${randomToken(8)}.zip`);
      await pipeline(part.file, fs.createWriteStream(target));
      if (part.file.truncated) {
        fs.rmSync(target, { force: true });
        throw badRequest('上传文件超过大小上限');
      }
      zipPath = target;
    } else {
      fields[part.fieldname] = String(part.value ?? '');
    }
  }

  if (!zipPath) throw badRequest('缺少整合包文件');
  return { path: zipPath, filename, fields };
}

export function removeUpload(filePath: string): void {
  fs.rmSync(filePath, { force: true });
}

import { createPrivateKey, createPublicKey, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { logger } from '../lib/logger.js';

let cached: { keyPath: string; publicKeyPem: string } | null = null;

/**
 * Yggdrasil 元信息里的 signaturePublickey 必须是 **带 PEM 头尾** 的公钥文本：
 * authlib-injector 的 KeyUtils.decodePEMPublicKey 会先去掉换行，然后要求字符串
 * startsWith("-----BEGIN PUBLIC KEY-----") 且 endsWith("-----END PUBLIC KEY-----")，
 * 否则抛 IllegalArgumentException("Bad key format")，最终表现为
 * "Unable to parse metadata: java.io.IOException: Bad signature public key"。
 *
 * 首次运行生成 2048 位 RSA 密钥对，私钥落在数据目录（0600），公钥缓存后对外发布。
 */
export function signaturePublicKey(dataDir: string): string {
  const keyPath = path.join(dataDir, 'yggdrasil-signing-key.pem');
  if (cached && cached.keyPath === keyPath) return cached.publicKeyPem;

  let privateKey: KeyObject;
  if (existsSync(keyPath)) {
    privateKey = createPrivateKey(readFileSync(keyPath, 'utf8'));
  } else {
    mkdirSync(dataDir, { recursive: true });
    const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
    privateKey = pair.privateKey;
    writeFileSync(keyPath, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    logger.info('已生成 Yggdrasil 签名密钥', { path: keyPath });
  }

  const publicKeyPem = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();
  cached = { keyPath, publicKeyPem };
  return publicKeyPem;
}

/** 供后续给皮肤 / 材质签名时使用 */
export function signingKey(dataDir: string): KeyObject {
  const keyPath = path.join(dataDir, 'yggdrasil-signing-key.pem');
  if (existsSync(keyPath)) return createPrivateKey(readFileSync(keyPath, 'utf8'));
  signaturePublicKey(dataDir);
  return createPrivateKey(readFileSync(keyPath, 'utf8'));
}

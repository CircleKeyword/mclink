import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  avatarColorFor,
  hashPassword,
  offlineUuid,
  redirectPatternToRegExp,
  safeEqual,
  sha256Hex,
  stripUuid,
  verifyPassword,
  verifyPkce,
} from '../src/lib/crypto.js';
import { isSafeRelativePath, packManifestSchema, registerInputSchema } from '@mclink/shared';

test('offlineUuid 与 Java OfflinePlayer 一致', () => {
  // Java: UUID.nameUUIDFromBytes("OfflinePlayer:Notch".getBytes(UTF_8))
  assert.equal(offlineUuid('Notch'), 'b50ad385-829d-3141-a216-7e7d7539ba7f');
  // 大小写不同 → 不同 UUID（与离线模式一致）
  assert.notEqual(offlineUuid('notch'), offlineUuid('Notch'));
  assert.match(offlineUuid('notch'), /^[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('stripUuid 去掉连字符', () => {
  assert.equal(stripUuid('b50ad385-829d-3141-a216-7e7d7539ba7f'), 'b50ad385829d3141a2167e7d7539ba7f');
  assert.equal(stripUuid('B50AD385829D3141A2167E7D7539BA7F'), 'b50ad385829d3141a2167e7d7539ba7f');
});

test('密码哈希可验证且不落明文', () => {
  const stored = hashPassword('correct horse battery staple');
  assert.match(stored, /^scrypt\$/);
  assert.ok(!stored.includes('correct horse'));
  assert.equal(verifyPassword('correct horse battery staple', stored), true);
  assert.equal(verifyPassword('wrong password', stored), false);
  assert.equal(verifyPassword('x', 'garbage'), false);
});

test('sha256Hex 稳定', () => {
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('safeEqual 长度不同也不抛', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
});

test('avatarColorFor 落在调色板内且稳定', () => {
  const a = avatarColorFor('admin');
  assert.equal(a, avatarColorFor('admin'));
  assert.match(a, /^#[0-9a-f]{6}$/i);
});

test('verifyPkce 支持 S256', async () => {
  const { createHash } = await import('node:crypto');
  const verifier = 'mV8k2J1pQz9rT4wX6yB0nC3dF5gH7jK9lM1nP3qR5sT';
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  assert.equal(verifyPkce(verifier, challenge), true);
  assert.equal(verifyPkce('wrong-verifier', challenge), false);
});

test('redirectPatternToRegExp 支持通配符', () => {
  const re = redirectPatternToRegExp('http://127.0.0.1:*');
  assert.ok(re.test('http://127.0.0.1:54321/callback'));
  assert.ok(!re.test('http://evil.example.com/callback'));
});

test('isSafeRelativePath 拦掉危险路径', () => {
  assert.equal(isSafeRelativePath('mods/example.jar'), true);
  assert.equal(isSafeRelativePath('config/deep/nested.toml'), true);
  assert.equal(isSafeRelativePath('../etc/passwd'), false);
  assert.equal(isSafeRelativePath('mods/../../escape.jar'), false);
  assert.equal(isSafeRelativePath('/abs/path.jar'), false);
  assert.equal(isSafeRelativePath('C:\\Windows\\system32'), false);
  assert.equal(isSafeRelativePath('mods/con.jar'), false);
  assert.equal(isSafeRelativePath('a\0b'), false);
});

test('registerInputSchema 校验用户名、密码、邮箱与验证码', () => {
  const valid = { username: 'Player_1', password: '12345678', email: 'a@b.com', emailCode: '123456' };
  assert.equal(registerInputSchema.safeParse(valid).success, true);
  assert.equal(registerInputSchema.safeParse({ ...valid, username: 'ab' }).success, false);
  assert.equal(registerInputSchema.safeParse({ ...valid, username: 'bad name' }).success, false);
  assert.equal(registerInputSchema.safeParse({ ...valid, password: 'short' }).success, false);
  assert.equal(registerInputSchema.safeParse({ ...valid, email: 'not-an-email' }).success, false);
  assert.equal(registerInputSchema.safeParse({ ...valid, emailCode: '12345' }).success, false);
  assert.equal(registerInputSchema.safeParse({ username: 'Player_1', password: '12345678' }).success, false);
});

test('packManifestSchema 接受标准清单', () => {
  const manifest = {
    schemaVersion: 1,
    pack: {
      slug: 'demo',
      name: 'Demo',
      version: '1.0.0',
      minecraft: '1.20.1',
      loader: { type: 'fabric', version: '0.15.11' },
      javaMajor: 17,
    },
    files: [{ path: 'mods/a.jar', size: 10, sha1: 'a'.repeat(40), url: '/packs/files/demo/1.0.0/mods/a.jar' }],
    createdAt: new Date().toISOString(),
  };
  assert.equal(packManifestSchema.safeParse(manifest).success, true);
});

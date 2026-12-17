import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const root = await mkdtemp(path.join(tmpdir(), 'mclink-recovery-'));
const data = Buffer.alloc(2 * 1024 * 1024 + 17, 42);
const corrupted = Buffer.from(data);
corrupted[1024 * 1024 + 7] = 99;
const sha1 = (bytes) => createHash('sha1').update(bytes).digest('hex');
const requests = [];
let wrongRange = true;
const server = createServer((req, res) => {
  requests.push(req.headers.range ?? 'full');
  const match = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
  if (!match) {
    res.writeHead(200, { 'Content-Length': data.length }).end(corrupted);
    return;
  }
  const start = Number(match[1]);
  const end = Number(match[2]);
  res.writeHead(206, {
    'Content-Range': `bytes ${start}-${wrongRange ? end - 1 : end}/${data.length}`,
    'Content-Length': end - start + 1,
  }).end(data.subarray(start, end + 1));
  wrongRange = false;
});
try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { outputFiles } = await build({ entryPoints: ['src/main/pack.ts'], bundle: true, platform: 'node', format: 'cjs', write: false });
  const bundle = path.join(root, 'pack.cjs');
  await writeFile(bundle, outputFiles[0].contents);
  const { syncPack } = (await import(pathToFileURL(bundle).href)).default;
  const file = { path: 'mods/sample.jar', size: data.length, sha1: sha1(data), url: '/file' };
  const result = await syncPack({
    getPackManifest: async () => ({ pack: { version: '1' }, files: [file] }),
    absolute: (url) => `http://127.0.0.1:${server.address().port}${url}`,
    getFileChunks: async (_slug, _version, filename, chunkSize) => {
      assert.equal(filename, file.path);
      assert.equal(chunkSize, 1024 * 1024);
      const chunks = [];
      for (let offset = 0; offset < data.length; offset += chunkSize) chunks.push(sha1(data.subarray(offset, offset + chunkSize)));
      return { size: data.length, chunkSize, chunks };
    },
  }, { slug: 'sample', installDir: root });
  assert.equal(result.downloaded, 1);
  assert.deepEqual(await readFile(path.join(result.path, file.path)), data);
  assert.deepEqual(requests, ['full', 'bytes=1048576-2097151', 'bytes=1048576-2097151']);
  console.log('PASS: same-size corruption switches to ranges, rejects wrong Content-Range, reuses good chunks, and verifies final SHA-1');
} finally {
  await new Promise((resolve) => server.close(resolve));
  await rm(root, { recursive: true, force: true });
}

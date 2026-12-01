import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const packageDir = path.resolve(scriptDir, '..');
const outdir = path.join(packageDir, 'dist/main');

// 清掉上一次的产物，避免旧的 tsc 输出混进安装包
fs.rmSync(outdir, { recursive: true, force: true });

await build({
  entryPoints: [path.join(packageDir, 'src/main/index.ts'), path.join(packageDir, 'src/main/preload.ts')],
  outdir,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['electron'],
  sourcemap: true,
  logLevel: 'info',
});

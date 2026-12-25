/**
 * 使用 esbuild 将 Electron 主进程打包为压缩混淆后的单文件自包含 CJS (dist-electron/main.cjs)
 * 彻底解决 npm workspaces 打包后 node_modules 符号链接缺失问题并提升反编译门槛
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(__dirname, '..');

await esbuild.build({
  entryPoints: [path.join(desktopRoot, 'electron', 'main.ts')],
  outfile: path.join(desktopRoot, 'dist-electron', 'main.cjs'),
  bundle: true,
  minify: true,
  keepNames: false,
  legalComments: 'none',
  drop: ['debugger'],
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: false,
  external: ['electron', 'cpu-features', '*.node'],
  logLevel: 'info',
});

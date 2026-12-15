import * as esbuild from 'esbuild';
import { copyFile, mkdir, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const typescript = path.dirname(require.resolve('typescript/package.json'));
await mkdir('dist/ts-libs', { recursive: true });
const libraries = (await readdir(path.join(typescript, 'lib'))).filter(name => /^lib\..+\.d\.ts$/.test(name));
await Promise.all(libraries.map(name => copyFile(path.join(typescript, 'lib', name), path.join('dist/ts-libs', name))));
await copyFile(path.join(typescript, 'LICENSE.txt'), 'dist/ts-libs/LICENSE.txt');
await copyFile(path.join(typescript, 'ThirdPartyNoticeText.txt'), 'dist/ts-libs/ThirdPartyNoticeText.txt');

const watch = process.argv.includes('--watch');
const context = await esbuild.context({
  entryPoints: { extension: 'src/extension.ts', 'typescript-check': 'src/services/typescript/worker.ts' },
  bundle: true, platform: 'node', format: 'cjs', target: 'node20', external: ['vscode'],
  outdir: 'dist', sourcemap: watch,
});
if (watch) {
  await context.watch();
  console.log('Watching for changes');
} else {
  await context.rebuild();
  await context.dispose();
}

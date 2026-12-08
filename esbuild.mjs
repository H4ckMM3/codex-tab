import * as esbuild from 'esbuild';
const context = await esbuild.context({ entryPoints: ['src/extension.ts'], bundle: true, platform: 'node', format: 'cjs', target: 'node20', external: ['vscode'], outfile: 'dist/extension.js', sourcemap: process.argv.includes('--watch') });
if (process.argv.includes('--watch')) { await context.watch(); console.log('Watching for changes'); } else { await context.rebuild(); await context.dispose(); }

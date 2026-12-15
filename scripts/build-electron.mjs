import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const ENTRYPOINTS = [
  {
    name: 'main',
    entry: path.join(rootDir, 'src/main/index.ts'),
    outfile: path.join(rootDir, 'dist/main/index.mjs'),
    format: 'esm',
    external: ['electron', 'koffi', 'onnxruntime-node', '@huggingface/transformers', 'sharp'],
  },
  {
    name: 'asr-worker',
    entry: path.join(rootDir, 'src/worker/asr-worker.ts'),
    outfile: path.join(rootDir, 'dist/worker/asr-worker.mjs'),
    format: 'esm',
    external: ['electron', 'koffi', 'onnxruntime-node', '@huggingface/transformers', 'sharp'],
  },
  {
    name: 'pill-preload',
    entry: path.join(rootDir, 'src/preload/pill-preload.ts'),
    outfile: path.join(rootDir, 'dist/preload/pill-preload.cjs'),
    format: 'cjs',
    external: ['electron'],
  },
  {
    name: 'settings-preload',
    entry: path.join(rootDir, 'src/preload/settings-preload.ts'),
    outfile: path.join(rootDir, 'dist/preload/settings-preload.cjs'),
    format: 'cjs',
    external: ['electron'],
  },
];

function copyAssets() {
  const srcAssets = path.join(rootDir, 'assets');
  const dstAssets = path.join(rootDir, 'dist/assets');
  if (!fs.existsSync(srcAssets)) {
    console.log('[build-electron] assets/ directory not found, skipping asset copy.');
    return;
  }
  fs.mkdirSync(dstAssets, { recursive: true });
  for (const entry of fs.readdirSync(srcAssets, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    fs.copyFileSync(path.join(srcAssets, entry.name), path.join(dstAssets, entry.name));
  }
  console.log('[build-electron] Copied assets/* -> dist/assets/');
}

async function main() {
  let builtCount = 0;

  for (const target of ENTRYPOINTS) {
    if (!fs.existsSync(target.entry)) {
      console.log(`[build-electron] Skipping ${target.name} (not yet created: ${path.relative(rootDir, target.entry)})`);
      continue;
    }

    fs.mkdirSync(path.dirname(target.outfile), { recursive: true });
    await esbuild.build({
      entryPoints: [target.entry],
      outfile: target.outfile,
      bundle: true,
      platform: 'node',
      target: 'node22',
      format: target.format,
      external: target.external,
      sourcemap: true,
      logLevel: 'info',
    });
    builtCount += 1;
    console.log(`[build-electron] Built ${target.name} -> ${path.relative(rootDir, target.outfile)}`);
  }

  copyAssets();
  console.log(`[build-electron] Done (${builtCount}/${ENTRYPOINTS.length} entrypoints built).`);
}

main().catch((err) => {
  console.error('[build-electron] Failed:', err);
  process.exit(1);
});

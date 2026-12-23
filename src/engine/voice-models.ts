// ============================================================
// MODULE: engine/voice-models
// Purpose: Extensible model catalog (`models-catalog.json` + optional user `custom-models.json`),
// installation checks, safe deletion, and cancellable HuggingFace downloads with byte progress.
// ============================================================
// Why JSON-backed & OS-native default path: models live in the user's native OS app-data cache
// (`%LOCALAPPDATA%\CentaurVoice\models` on Windows, `~/Library/Application Support/CentaurVoice/models`
// on macOS) and survive app updates without bloating the installer.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import builtinCatalogJson from './models-catalog.json' with { type: 'json' };
import type {
  VoiceModelDef,
  VoiceModelDownloadProgress,
  VoiceModelId,
  VoiceModelStatus,
} from '../shared/voice-types.js';

export const BUILTIN_VOICE_MODELS: readonly VoiceModelDef[] = builtinCatalogJson as VoiceModelDef[];

let customModelsRootOverride: string | null = null;
let customUserCatalogPath: string | null = null;

/** Allows Electron main process to bind `app.getPath('userData')` at startup. */
export function configureVoiceModelsPaths(opts: { modelsDir?: string; customCatalogPath?: string }): void {
  if (opts.modelsDir) customModelsRootOverride = opts.modelsDir;
  if (opts.customCatalogPath) customUserCatalogPath = opts.customCatalogPath;
}

export function voiceModelsRoot(): string {
  if (process.env.CENTAUR_VOICE_MODELS_DIR) return process.env.CENTAUR_VOICE_MODELS_DIR;
  if (customModelsRootOverride) return customModelsRootOverride;
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'CentaurVoice', 'models');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'CentaurVoice', 'models');
  }
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'centaur-voice', 'models');
}

function loadCustomModels(): VoiceModelDef[] {
  const candidate = customUserCatalogPath ?? path.join(voiceModelsRoot(), 'custom-models.json');
  try {
    if (!fs.existsSync(candidate)) return [];
    const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8')) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (m): m is VoiceModelDef =>
        Boolean(m && typeof m === 'object' && typeof (m as VoiceModelDef).id === 'string' && typeof (m as VoiceModelDef).hfRepo === 'string'),
    );
  } catch {
    return [];
  }
}

export function getVoiceModelCatalog(): readonly VoiceModelDef[] {
  const extras = loadCustomModels();
  if (extras.length === 0) return BUILTIN_VOICE_MODELS;
  const seen = new Set(BUILTIN_VOICE_MODELS.map((m) => m.id));
  const uniqueExtras = extras.filter((m) => {
    if (seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  });
  return [...BUILTIN_VOICE_MODELS, ...uniqueExtras];
}

export function isVoiceModelId(value: unknown): value is VoiceModelId {
  return typeof value === 'string' && getVoiceModelCatalog().some((m) => m.id === value);
}

export function getVoiceModelDef(id: VoiceModelId): VoiceModelDef {
  const catalog = getVoiceModelCatalog();
  return catalog.find((m) => m.id === id) ?? catalog[0]!;
}

/** Confines deletion paths strictly inside `root` across Windows (`C:\`) and POSIX (`/`) drives. */
export function confinedRealPath(targetPath: string, root: string): string | null {
  try {
    const realTarget = fs.realpathSync(targetPath);
    const realRoot = fs.realpathSync(root);
    const rel = path.relative(realRoot, realTarget);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return realTarget;
  } catch {
    return null;
  }
}

function repoCachePaths(root: string, hfRepo: string, id?: string): string[] {
  const paths: string[] = [];
  if (id && id !== '.' && id !== '..' && !id.includes('/') && !id.includes('\\')) {
    paths.push(path.join(root, id));
  }
  const parts = hfRepo.split('/');
  if (parts.length === 2) {
    const [org, name] = parts;
    if (
      org &&
      name &&
      org !== '.' &&
      org !== '..' &&
      name !== '.' &&
      name !== '..' &&
      !org.includes('\\') &&
      !name.includes('\\')
    ) {
      paths.push(path.join(root, org, name), path.join(root, `models--${org}--${name}`));
    }
  }
  return paths;
}

function dirSizeBytes(dir: string): number {
  let total = 0;
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    if (e.isSymbolicLink()) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += dirSizeBytes(p);
    else if (e.isFile() && !e.name.endsWith('.part')) {
      try { total += fs.statSync(p).size; } catch { /* ignore */ }
    }
  }
  return total;
}

export function findVoiceModelDir(id: VoiceModelId, root: string = voiceModelsRoot()): string | null {
  const def = getVoiceModelCatalog().find((m) => m.id === id);
  if (!def) return null;
  for (const candidate of repoCachePaths(root, def.hfRepo, def.id)) {
    const real = confinedRealPath(candidate, root);
    if (real && dirSizeBytes(real) > 100_000) return real;
  }
  return null;
}

export function listVoiceModelsStatus(root: string = voiceModelsRoot()): VoiceModelStatus[] {
  const statuses = getVoiceModelCatalog().map((m) => {
    let sizeBytes = 0;
    for (const candidate of repoCachePaths(root, m.hfRepo, m.id)) {
      const real = confinedRealPath(candidate, root);
      if (real) sizeBytes += dirSizeBytes(real);
    }
    return {
      ...m,
      installed: sizeBytes > 100_000,
      sizeBytes,
    };
  });
  return statuses.filter((m) => m.installed || !m.retired);
}

export function hasAnyInstalledVoiceModel(root: string = voiceModelsRoot()): boolean {
  return listVoiceModelsStatus(root).some((m) => m.installed);
}

export function deleteCachedVoiceModel(id: VoiceModelId, root: string = voiceModelsRoot()): boolean {
  const def = getVoiceModelCatalog().find((m) => m.id === id);
  if (!def) return false;
  let removed = false;
  for (const candidate of repoCachePaths(root, def.hfRepo, def.id)) {
    const real = confinedRealPath(candidate, root);
    if (!real) continue;
    try { fs.rmSync(real, { recursive: true, force: false }); removed = true; } catch { /* ignore */ }
  }
  return removed;
}

interface ModelDownload {
  url: string;
  saveAs: string;
  bytes: number;
  sha256?: string;
}

function resolveUrl(repo: string, revision: string, file: string): string {
  return `https://huggingface.co/${repo}/resolve/${revision}/${file.split('/').map(encodeURIComponent).join('/')}`;
}

/** Built-in models: exactly the files that were tested with this app version. */
function pinnedDownloads(def: VoiceModelDef): ModelDownload[] {
  return (def.files ?? []).map((f) => ({
    url: resolveUrl(f.repo ?? def.hfRepo, f.revision ?? def.revision ?? 'main', f.path),
    saveAs: f.saveAs ?? f.path,
    bytes: f.bytes,
    sha256: f.sha256,
  }));
}

/** Custom models: whatever the repository currently offers, preferring INT8 weights. */
async function listRepoDownloads(hfRepo: string, signal?: AbortSignal): Promise<ModelDownload[]> {
  const treeSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000);
  const treeRes = await fetch(`https://huggingface.co/api/models/${hfRepo}/tree/main`, { signal: treeSignal });
  if (!treeRes.ok) throw new Error(`Failed to fetch model manifest for ${hfRepo} (${treeRes.status})`);
  const tree = (await treeRes.json()) as Array<{ path: string; type: string; size?: number }>;
  const files = tree.filter((f) => f.type === 'file');
  const hasInt8 = files.some((f) => /int8.*\.onnx$/i.test(f.path));
  return files
    .filter(
      (f) =>
        /^(vocab.*\.txt|tokens\.txt|config\.json|nemo\d+\.onnx)$/i.test(path.basename(f.path)) ||
        (hasInt8 ? /int8.*\.onnx$/i.test(f.path) : /\.onnx$/i.test(f.path)),
    )
    .map((f) => ({ url: resolveUrl(hfRepo, 'main', f.path), saveAs: f.path, bytes: f.size ?? 0 }));
}

/** Downloads Parakeet ONNX files or warms Transformers Whisper/Moonshine cache with progress & cancellation. */
export async function downloadVoiceModelWithProgress(
  modelId: VoiceModelId,
  onProgress?: (info: VoiceModelDownloadProgress) => void,
  opts?: { root?: string; signal?: AbortSignal },
): Promise<void> {
  const root = opts?.root ?? voiceModelsRoot();
  const signal = opts?.signal;
  const def = getVoiceModelDef(modelId);
  fs.mkdirSync(root, { recursive: true });

  if (def.runtime !== 'onnx') {
    const mod = (await import('@huggingface/transformers')) as {
      env: { cacheDir: string; allowLocalModels: boolean; allowRemoteModels: boolean };
      pipeline: (task: string, model: string, opts?: Record<string, unknown>) => Promise<{ dispose?: () => Promise<void> }>;
    };
    mod.env.cacheDir = root;
    mod.env.allowLocalModels = true;
    mod.env.allowRemoteModels = true;
    const pipe = await mod.pipeline('automatic-speech-recognition', def.hfRepo, {
      dtype: 'q8',
      progress_callback: (ev: { progress?: number; loaded?: number; total?: number; file?: string }) => {
        if (signal?.aborted) throw new Error('Download cancelled');
        if (!onProgress || typeof ev.progress !== 'number') return;
        onProgress({
          modelId,
          percent: Math.min(100, Math.max(0, Math.round(ev.progress))),
          loadedBytes: ev.loaded ?? 0,
          totalBytes: ev.total ?? 0,
          file: ev.file,
        });
      },
    });
    try { await pipe.dispose?.(); } catch { /* ignore */ }
    if (signal?.aborted) throw new Error('Download cancelled');
    onProgress?.({ modelId, percent: 100, loadedBytes: 1, totalBytes: 1 });
    return;
  }

  const targetDir = path.join(root, def.id);
  fs.mkdirSync(targetDir, { recursive: true });
  const picked = def.files ? pinnedDownloads(def) : await listRepoDownloads(def.hfRepo, signal);
  if (picked.length === 0) throw new Error(`No ONNX weights found in ${def.hfRepo}`);

  const totalBytes = picked.reduce((sum, f) => sum + f.bytes, 0);
  let loadedBytes = 0;
  for (const file of picked) {
    if (signal?.aborted) throw new Error('Download cancelled');
    const safeName = path.basename(file.saveAs);
    const dest = path.join(targetDir, safeName);
    const part = `${dest}.part`;
    const fileRes = await fetch(file.url, { signal });
    if (!fileRes.ok || !fileRes.body) throw new Error(`Download failed for ${safeName} (${fileRes.status})`);
    const hash = createHash('sha256');
    const ws = fs.createWriteStream(part);
    const reader = fileRes.body.getReader();
    try {
      while (true) {
        if (signal?.aborted) {
          await reader.cancel().catch(() => {});
          throw new Error('Download cancelled');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          ws.write(Buffer.from(value));
          hash.update(value);
          loadedBytes += value.byteLength;
          const percent = totalBytes > 0 ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : 0;
          onProgress?.({ modelId, percent, loadedBytes, totalBytes, file: safeName });
        }
      }
      await new Promise<void>((resolve, reject) => { ws.on('finish', resolve); ws.on('error', reject); ws.end(); });
      if (file.sha256 && hash.digest('hex') !== file.sha256) {
        throw new Error(`${safeName} did not download correctly. Please try again.`);
      }
      fs.renameSync(part, dest);
    } catch (err) {
      ws.destroy();
      try { fs.rmSync(part, { force: true }); } catch { /* ignore */ }
      throw err;
    }
  }
  onProgress?.({ modelId, percent: 100, loadedBytes, totalBytes: totalBytes || loadedBytes });
}

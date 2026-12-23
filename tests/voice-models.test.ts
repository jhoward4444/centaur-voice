import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BUILTIN_VOICE_MODELS,
  confinedRealPath,
  configureVoiceModelsPaths,
  deleteCachedVoiceModel,
  downloadVoiceModelWithProgress,
  findVoiceModelDir,
  getVoiceModelCatalog,
  getVoiceModelDef,
  hasAnyInstalledVoiceModel,
  isVoiceModelId,
  listVoiceModelsStatus,
  voiceModelsRoot,
} from '../src/engine/voice-models.js';

describe('voice-models', () => {
  const tempDirs: string[] = [];
  let prevEnvModelsDir: string | undefined;

  function makeTempDir(prefix = 'centaur-voice-models-test-'): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  beforeEach(() => {
    prevEnvModelsDir = process.env.CENTAUR_VOICE_MODELS_DIR;
    delete process.env.CENTAUR_VOICE_MODELS_DIR;
  });

  afterEach(() => {
    if (prevEnvModelsDir !== undefined) {
      process.env.CENTAUR_VOICE_MODELS_DIR = prevEnvModelsDir;
    } else {
      delete process.env.CENTAUR_VOICE_MODELS_DIR;
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('offers four models, recommends Parakeet Unified, and keeps retired ones resolvable', () => {
    expect(BUILTIN_VOICE_MODELS.filter((m) => !m.retired).map((m) => m.id)).toEqual([
      'parakeet-unified-en-0.6b',
      'parakeet-tdt-0.6b-int8',
      'parakeet-ultra-0.6b',
      'whisper-base.en',
    ]);
    expect(BUILTIN_VOICE_MODELS.filter((m) => m.recommended).map((m) => m.id)).toEqual(['parakeet-unified-en-0.6b']);
    expect(isVoiceModelId('whisper-small.en')).toBe(true);
    expect(isVoiceModelId('non-existent-model-id')).toBe(false);
  });

  it('pins every offered ONNX model to exact commits and checksums', () => {
    for (const m of BUILTIN_VOICE_MODELS.filter((d) => d.runtime === 'onnx' && !d.retired)) {
      expect(m.revision).toMatch(/^[0-9a-f]{40}$/);
      const names = m.files!.map((f) => f.saveAs ?? f.path);
      expect(names).toEqual(expect.arrayContaining(['nemo128.onnx', 'vocab.txt']));
      for (const f of m.files!) {
        expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
        if (f.repo) expect(f.revision).toMatch(/^[0-9a-f]{40}$/);
      }
    }
  });

  it('lists a retired model only while it is still installed', () => {
    const root = makeTempDir();
    expect(listVoiceModelsStatus(root).some((m) => m.id === 'moonshine-tiny')).toBe(false);
    const dir = path.join(root, 'moonshine-tiny');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'model.onnx'), Buffer.alloc(150_000, 1));
    expect(listVoiceModelsStatus(root).find((m) => m.id === 'moonshine-tiny')?.installed).toBe(true);
  });

  it('downloads pinned files under their app names and rejects altered ones', async () => {
    const root = makeTempDir();
    const customCatalogPath = path.join(root, 'custom-models.json');
    const body = Buffer.from('weights');
    const sha256 = createHash('sha256').update(body).digest('hex');
    const def = (id: string, hash: string) => ({
      id, hfRepo: 'org/pinned', revision: 'abc123', label: id, shortLabel: id, description: '', approxMb: 1,
      languages: 'English', speedRating: 1, accuracyRating: 1, runtime: 'onnx',
      files: [{ path: 'sub/preprocessor.onnx', saveAs: 'nemo128.onnx', bytes: body.length, sha256: hash }],
    });
    fs.writeFileSync(customCatalogPath, JSON.stringify([def('good', sha256), def('altered', '0'.repeat(64))]));
    configureVoiceModelsPaths({ modelsDir: root, customCatalogPath });
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => { urls.push(url); return new Response(body); });
    try {
      await downloadVoiceModelWithProgress('good', undefined, { root });
      expect(urls).toEqual(['https://huggingface.co/org/pinned/resolve/abc123/sub/preprocessor.onnx']);
      expect(fs.readFileSync(path.join(root, 'good', 'nemo128.onnx'), 'utf8')).toBe('weights');
      await expect(downloadVoiceModelWithProgress('altered', undefined, { root })).rejects.toThrow(/did not download correctly/);
      expect(fs.readdirSync(path.join(root, 'altered'))).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('configures custom modelsDir and loads custom-models.json entries', () => {
    const root = makeTempDir();
    const customCatalogPath = path.join(root, 'custom-models.json');
    configureVoiceModelsPaths({ modelsDir: root, customCatalogPath });

    expect(voiceModelsRoot()).toBe(root);

    fs.writeFileSync(
      customCatalogPath,
      JSON.stringify([
        {
          id: 'custom/parakeet-exp',
          hfRepo: 'custom-org/parakeet-exp',
          label: 'Custom Parakeet Exp',
          shortLabel: 'Parakeet Exp',
          description: 'Experimental custom ONNX model.',
          approxMb: 420,
          languages: 'English',
          speedRating: 4,
          accuracyRating: 4,
          runtime: 'onnx',
        },
        {
          // Duplicate builtin ID should be ignored
          id: 'parakeet-tdt-0.6b-int8',
          hfRepo: 'evil/override',
          label: 'Duplicate',
          shortLabel: 'Dup',
          description: 'Dup',
          approxMb: 1,
          languages: 'English',
          speedRating: 1,
          accuracyRating: 1,
          runtime: 'onnx',
        },
      ]),
      'utf8',
    );

    const catalog = getVoiceModelCatalog();
    expect(catalog).toHaveLength(BUILTIN_VOICE_MODELS.length + 1);
    expect(isVoiceModelId('custom/parakeet-exp')).toBe(true);
    expect(getVoiceModelDef('parakeet-tdt-0.6b-int8').hfRepo).toBe('istupakov/parakeet-tdt-0.6b-v2-onnx');
  });

  it('deduplicates duplicate custom model IDs in custom-models.json', () => {
    const root = makeTempDir();
    const customCatalogPath = path.join(root, 'custom-models.json');
    configureVoiceModelsPaths({ modelsDir: root, customCatalogPath });

    fs.writeFileSync(
      customCatalogPath,
      JSON.stringify([
        {
          id: 'dup-custom-id',
          hfRepo: 'org-a/model-first',
          label: 'First Custom',
          shortLabel: 'First',
          description: 'First entry',
          approxMb: 120,
          languages: 'English',
          speedRating: 4,
          accuracyRating: 3,
          runtime: 'onnx',
        },
        {
          id: 'dup-custom-id',
          hfRepo: 'org-b/model-second',
          label: 'Second Custom',
          shortLabel: 'Second',
          description: 'Duplicate custom entry should be dropped',
          approxMb: 200,
          languages: 'English',
          speedRating: 2,
          accuracyRating: 2,
          runtime: 'onnx',
        },
      ]),
      'utf8',
    );

    const catalog = getVoiceModelCatalog();
    const matching = catalog.filter((m) => m.id === 'dup-custom-id');
    expect(catalog).toHaveLength(BUILTIN_VOICE_MODELS.length + 1);
    expect(matching).toHaveLength(1);
    expect(matching[0]?.hfRepo).toBe('org-a/model-first');
  });

  it('detects installed models above 100KB while ignoring .part files', () => {
    const root = makeTempDir();
    const customCatalogPath = path.join(root, 'custom-models.json');
    configureVoiceModelsPaths({ modelsDir: root, customCatalogPath });

    expect(hasAnyInstalledVoiceModel(root)).toBe(false);
    expect(findVoiceModelDir('parakeet-tdt-0.6b-int8', root)).toBeNull();

    // Create a partial download only — must not be marked installed
    const partialDir = path.join(root, 'whisper-base.en');
    fs.mkdirSync(partialDir, { recursive: true });
    fs.writeFileSync(path.join(partialDir, 'model.onnx.part'), Buffer.alloc(200_000, 1));
    expect(hasAnyInstalledVoiceModel(root)).toBe(false);

    // Create a real installed model directory > 100KB
    const parakeetDir = path.join(root, 'parakeet-tdt-0.6b-int8');
    fs.mkdirSync(parakeetDir, { recursive: true });
    fs.writeFileSync(path.join(parakeetDir, 'encoder-model.int8.onnx'), Buffer.alloc(150_000, 2));

    expect(hasAnyInstalledVoiceModel(root)).toBe(true);
    expect(findVoiceModelDir('parakeet-tdt-0.6b-int8', root)).toBe(fs.realpathSync(parakeetDir));

    const statuses = listVoiceModelsStatus(root);
    const parakeetStatus = statuses.find((m) => m.id === 'parakeet-tdt-0.6b-int8');
    const partialStatus = statuses.find((m) => m.id === 'whisper-base.en');
    expect(parakeetStatus?.installed).toBe(true);
    expect(parakeetStatus?.sizeBytes).toBe(150_000);
    expect(partialStatus?.installed).toBe(false);
    expect(partialStatus?.sizeBytes).toBe(0);
  });

  it('enforces confined safe deletion and refuses path traversal outside modelsRoot', () => {
    const parent = makeTempDir('centaur-voice-confine-');
    const root = path.join(parent, 'models');
    const outsideVictim = path.join(parent, 'outside-secret');
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(outsideVictim, { recursive: true });
    fs.writeFileSync(path.join(outsideVictim, 'important.txt'), 'do not delete', 'utf8');

    const childDir = path.join(root, 'parakeet-tdt-0.6b-int8');
    fs.mkdirSync(childDir, { recursive: true });
    fs.writeFileSync(path.join(childDir, 'weights.onnx'), Buffer.alloc(120_000, 3));

    // Confined path checks
    expect(confinedRealPath(root, root)).toBeNull();
    expect(confinedRealPath(parent, root)).toBeNull();
    expect(confinedRealPath(outsideVictim, root)).toBeNull();
    expect(confinedRealPath(path.join(root, '..', 'outside-secret'), root)).toBeNull();
    expect(confinedRealPath(childDir, root)).toBe(fs.realpathSync(childDir));

    // Register a malicious custom model attempting traversal outside `root`
    const customCatalogPath = path.join(root, 'custom-models.json');
    configureVoiceModelsPaths({ modelsDir: root, customCatalogPath });
    fs.writeFileSync(
      customCatalogPath,
      JSON.stringify([
        {
          id: '../outside-secret',
          hfRepo: '../outside-secret',
          label: 'Traversal Attempt',
          shortLabel: 'Traversal',
          description: 'Should never delete outside root',
          approxMb: 10,
          languages: 'English',
          speedRating: 1,
          accuracyRating: 1,
          runtime: 'onnx',
        },
      ]),
      'utf8',
    );

    const traversalRemoved = deleteCachedVoiceModel('../outside-secret', root);
    expect(traversalRemoved).toBe(false);
    expect(fs.existsSync(path.join(outsideVictim, 'important.txt'))).toBe(true);

    // Deleting an unknown model ID returns false and leaves installed models untouched
    fs.writeFileSync(path.join(outsideVictim, 'weights.onnx'), Buffer.alloc(150_000, 4));
    expect(findVoiceModelDir('../outside-secret', root)).toBeNull();
    const outsideStatus = listVoiceModelsStatus(root).find((m) => m.id === '../outside-secret');
    expect(outsideStatus?.installed).toBe(false);
    expect(outsideStatus?.sizeBytes).toBe(0);

    expect(deleteCachedVoiceModel('definitely-does-not-exist', root)).toBe(false);
    expect(fs.existsSync(childDir)).toBe(true);

    // Genuine child deletion succeeds
    const genuineRemoved = deleteCachedVoiceModel('parakeet-tdt-0.6b-int8', root);
    expect(genuineRemoved).toBe(true);
    expect(fs.existsSync(childDir)).toBe(false);
  });
});

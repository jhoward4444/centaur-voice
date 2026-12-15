import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setVoiceTestRunner } from '../src/engine/voice-engine.js';
import type { VoiceModelsSnapshot, VoiceTranscribeResult } from '../src/shared/voice-types.js';
import { createWorkerHandler, handleWorkerMessage } from '../src/worker/asr-worker.js';

function createSinePcm16Base64(durationSec = 0.5, sampleRate = 16_000, amplitude = 0.25): string {
  const numSamples = Math.round(durationSec * sampleRate);
  const buf = Buffer.alloc(numSamples * 2);
  for (let i = 0; i < numSamples; i += 1) {
    const sample = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * amplitude;
    const int16 = Math.max(-32768, Math.min(32767, Math.round(sample * 32767)));
    buf.writeInt16LE(int16, i * 2);
  }
  return buf.toString('base64');
}

describe('asr-worker', () => {
  const tempDirs: string[] = [];
  let prevEnvModelsDir: string | undefined;

  function makeModelsFixture(): { modelsDir: string; customCatalogPath: string } {
    const modelsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'centaur-voice-worker-test-'));
    tempDirs.push(modelsDir);

    const parakeetDir = path.join(modelsDir, 'parakeet-tdt-0.6b-int8');
    fs.mkdirSync(parakeetDir, { recursive: true });
    fs.writeFileSync(path.join(parakeetDir, 'encoder-model.int8.onnx'), Buffer.alloc(128 * 1024, 1));

    return {
      modelsDir,
      customCatalogPath: path.join(modelsDir, 'custom-models.json'),
    };
  }

  beforeEach(() => {
    prevEnvModelsDir = process.env.CENTAUR_VOICE_MODELS_DIR;
    delete process.env.CENTAUR_VOICE_MODELS_DIR;
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    setVoiceTestRunner(null);
    await handleWorkerMessage({ id: 'cleanup', type: 'dispose' });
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

  it('handles init, deterministic transcribe round-trip, get-models-snapshot, add-custom-model, and dispose', async () => {
    const { modelsDir, customCatalogPath } = makeModelsFixture();
    const handler = createWorkerHandler();

    const initRes = await handler({
      id: 'req-init',
      type: 'init',
      payload: {
        modelsDir,
        customCatalogPath,
        computeDevice: 'cpu',
        activeModelId: 'parakeet-tdt-0.6b-int8',
      },
    });
    expect(initRes.ok).toBe(true);
    const initSnap = initRes.data as VoiceModelsSnapshot;
    expect(initSnap.modelsDir).toBe(modelsDir);
    expect(initSnap.hasAnyInstalledModel).toBe(true);
    expect(initSnap.installedCount).toBe(1);
    expect(initSnap.activeModelId).toBe('parakeet-tdt-0.6b-int8');

    setVoiceTestRunner(async (audio) => {
      expect(audio).toBeInstanceOf(Float32Array);
      expect(audio.length).toBe(8000);
      return { text: 'um hello centar new line ship typescript today' };
    });

    const transcribeRes = await handler({
      id: 'req-transcribe',
      type: 'transcribe',
      payload: {
        audioPcm16Base64: createSinePcm16Base64(0.5, 16_000),
        sampleRate: 16_000,
        modelId: 'parakeet-tdt-0.6b-int8',
        mode: 'clean',
        customVocabulary: ['centar -> Centaur', 'TypeScript'],
        computeDevice: 'cpu',
      },
    });
    expect(transcribeRes.ok).toBe(true);
    const result = transcribeRes.data as VoiceTranscribeResult;
    expect(result.rawText).toBe('um hello centar new line ship typescript today');
    expect(result.text).toBe('Hello Centaur\nShip TypeScript today.');
    expect(result.durationMs).toBe(500);
    expect(result.inferenceMs).toBeGreaterThanOrEqual(1);
    expect(result.modelId).toBe('parakeet-tdt-0.6b-int8');
    expect(result.mode).toBe('clean');
    expect(typeof result.activeBackend).toBe('string');

    const snapRes = await handler({
      id: 'req-snap',
      type: 'get-models-snapshot',
      payload: { activeModelId: 'whisper-base.en' },
    });
    expect(snapRes.ok).toBe(true);
    expect((snapRes.data as VoiceModelsSnapshot).activeModelId).toBe('whisper-base.en');

    const addCustomRes = await handler({
      id: 'req-add-custom',
      type: 'add-custom-model',
      payload: {
        hfRepo: 'my-org/parakeet-custom-onnx',
        label: 'My Custom Parakeet',
        runtime: 'onnx',
        languages: 'English',
        approxMb: 512,
      },
    });
    expect(addCustomRes.ok).toBe(true);
    const updatedSnap = addCustomRes.data as VoiceModelsSnapshot;
    const customEntry = updatedSnap.models.find((m) => m.hfRepo === 'my-org/parakeet-custom-onnx');
    expect(customEntry).toBeDefined();
    expect(customEntry?.shortLabel).toBe('My Custom Parakeet');
    expect(fs.existsSync(customCatalogPath)).toBe(true);

    const invalidCustomRes = await handler({
      id: 'req-add-invalid',
      type: 'add-custom-model',
      payload: {
        hfRepo: 'not a valid repo',
        label: 'Bad',
        runtime: 'onnx',
      },
    });
    expect(invalidCustomRes.ok).toBe(false);
    expect(invalidCustomRes.error).toContain('Invalid HuggingFace repo ID');

    const disposeRes = await handler({ id: 'req-dispose', type: 'dispose' });
    expect(disposeRes.ok).toBe(true);
    expect(disposeRes.data).toEqual({ disposed: true });
  });

  it('supports module-level handleWorkerMessage and reports errors on unknown requests', async () => {
    const { modelsDir, customCatalogPath } = makeModelsFixture();
    const res = await handleWorkerMessage({
      id: 'mod-init',
      type: 'init',
      payload: { modelsDir, customCatalogPath },
    });
    expect(res.ok).toBe(true);

    const unknownRes = await handleWorkerMessage({
      id: 'mod-unknown',
      type: 'non-existent-command' as never,
    });
    expect(unknownRes.ok).toBe(false);
    expect(unknownRes.error).toContain('Unknown ASR worker request type');
  });

  it('rejects path-traversal and dot-segment hfRepo inputs in add-custom-model', async () => {
    const { modelsDir, customCatalogPath } = makeModelsFixture();
    const handler = createWorkerHandler();
    await handler({
      id: 'init-traversal',
      type: 'init',
      payload: { modelsDir, customCatalogPath },
    });

    for (const badRepo of ['../outside', 'owner/..', './model', '../model', './.', './..']) {
      const res = await handler({
        id: `bad-${badRepo}`,
        type: 'add-custom-model',
        payload: {
          hfRepo: badRepo,
          label: 'Bad Repo',
          runtime: 'onnx',
        },
      });
      expect(res.ok).toBe(false);
    }
  });

  it('waits for an aborted download to unwind on immediate retry and keeps the second download cancellable', async () => {
    const { modelsDir, customCatalogPath } = makeModelsFixture();
    const events: unknown[] = [];
    const handler = createWorkerHandler((ev) => events.push(ev));
    await handler({
      id: 'init-dl',
      type: 'init',
      payload: { modelsDir, customCatalogPath },
    });

    let fetchAttempt = 0;
    let firstAborted = false;
    let releaseFirstUnwind!: () => void;
    const firstUnwindGate = new Promise<void>((resolve) => {
      releaseFirstUnwind = resolve;
    });
    let secondStreamStarted!: () => void;
    const secondStreamReady = new Promise<void>((resolve) => {
      secondStreamStarted = resolve;
    });

    const mockFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes('/tree/main')) {
        return new Response(
          JSON.stringify([{ path: 'encoder-model.int8.onnx', type: 'file', size: 1024 }]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      fetchAttempt += 1;
      const attempt = fetchAttempt;
      const signal = init?.signal;

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2, 3, 4]));
          if (attempt === 2) {
            secondStreamStarted();
          }
          if (signal) {
            signal.addEventListener(
              'abort',
              () => {
                if (attempt === 1) {
                  firstAborted = true;
                  void firstUnwindGate.then(() => {
                    controller.error(new Error('Aborted first download'));
                  });
                } else {
                  controller.error(new Error('Aborted second download'));
                }
              },
              { once: true },
            );
          }
        },
      });

      return new Response(stream, { status: 200 });
    });

    vi.stubGlobal('fetch', mockFetch);

    // Start first download
    const firstDownloadPromise = handler({
      id: 'dl-1',
      type: 'download-model',
      payload: { modelId: 'parakeet-tdt-0.6b-v3-int8' },
    });

    // Wait for first download stream to begin & emit initial progress
    await vi.waitFor(() => {
      expect(fetchAttempt).toBe(1);
      expect(events.length).toBeGreaterThanOrEqual(1);
    });

    // Cancel first download
    const cancel1 = await handler({
      id: 'cancel-1',
      type: 'cancel-download',
      payload: { modelId: 'parakeet-tdt-0.6b-v3-int8' },
    });
    expect(cancel1.ok).toBe(true);
    expect(cancel1.data).toEqual({ cancelled: true });
    expect(firstAborted).toBe(true);

    // Immediately start second download while first is still unwinding
    const secondDownloadPromise = handler({
      id: 'dl-2',
      type: 'download-model',
      payload: { modelId: 'parakeet-tdt-0.6b-v3-int8' },
    });

    // Second download should NOT start fetching until first finishes unwinding
    await new Promise((r) => setTimeout(r, 25));
    expect(fetchAttempt).toBe(1);

    // Allow first download to finish unwinding
    releaseFirstUnwind();
    const firstRes = await firstDownloadPromise;
    expect(firstRes.ok).toBe(false);

    // Second download should now begin streaming and register its own AbortController
    await secondStreamReady;
    await vi.waitFor(() => {
      expect(events.length).toBeGreaterThanOrEqual(2);
    });
    expect(fetchAttempt).toBe(2);

    const cancel2 = await handler({
      id: 'cancel-2',
      type: 'cancel-download',
      payload: { modelId: 'parakeet-tdt-0.6b-v3-int8' },
    });
    expect(cancel2.ok).toBe(true);
    expect(cancel2.data).toEqual({ cancelled: true });

    const secondRes = await secondDownloadPromise;
    expect(secondRes.ok).toBe(false);
    expect(events.length).toBeGreaterThan(0);

    // Allow destroyed WriteStream handles to finish closing before tempDir cleanup
    await new Promise((r) => setTimeout(r, 25));
  });
});

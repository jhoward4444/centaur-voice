import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setVoiceTestRunner } from '../src/engine/voice-engine.js';
import {
  confinedRealPath,
  configureVoiceModelsPaths,
  deleteCachedVoiceModel,
} from '../src/engine/voice-models.js';
import {
  applyCustomVocabulary,
  postprocessVoiceTranscript,
} from '../src/engine/voice-postprocess.js';
import {
  clampAnchorToWorkArea,
  computePillBounds,
  defaultPillAnchor,
  type WorkAreaRect,
} from '../src/main/pill-geometry.js';
import { HistoryStore, MAX_HISTORY_ENTRIES } from '../src/main/stores/history-store.js';
import {
  DEFAULT_PREFERENCES,
  PreferencesStore,
  sanitizePreferences,
} from '../src/main/stores/preferences-store.js';
import type { PillVisualMode } from '../src/shared/ipc-channels.js';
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

describe('Gate 2 edge-case regression suite', () => {
  const tempDirs: string[] = [];
  let prevEnvModelsDir: string | undefined;

  function makeTempDir(prefix = 'centaur-voice-edge-'): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  beforeEach(() => {
    prevEnvModelsDir = process.env.CENTAUR_VOICE_MODELS_DIR;
    delete process.env.CENTAUR_VOICE_MODELS_DIR;
  });

  afterEach(async () => {
    setVoiceTestRunner(null);
    await handleWorkerMessage({ id: 'edge-cleanup', type: 'dispose' });
    if (prevEnvModelsDir !== undefined) {
      process.env.CENTAUR_VOICE_MODELS_DIR = prevEnvModelsDir;
    } else {
      delete process.env.CENTAUR_VOICE_MODELS_DIR;
    }
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  describe('voice-postprocess edge cases', () => {
    it('handles empty, whitespace, and newline-only inputs across all modes', () => {
      for (const mode of ['raw', 'clean', 'prompt'] as const) {
        expect(postprocessVoiceTranscript('', mode)).toBe('');
        expect(postprocessVoiceTranscript('   \t\n  ', mode)).toBe('');
        expect(postprocessVoiceTranscript('\n\n', mode)).toBe('');
      }
    });

    it('handles new line and new paragraph combinations and standalone directives', () => {
      expect(postprocessVoiceTranscript('new line', 'clean')).toBe('');
      expect(postprocessVoiceTranscript('new paragraph', 'clean')).toBe('');
      expect(postprocessVoiceTranscript('hello new line new paragraph world', 'clean')).toBe('Hello\nWorld.');
      expect(postprocessVoiceTranscript('hello new line', 'clean')).toBe('Hello.');
      expect(postprocessVoiceTranscript('hello. new line, world', 'clean')).toBe('Hello.\nWorld.');
      expect(postprocessVoiceTranscript('first line. second line. new paragraph third line', 'prompt')).toBe(
        'First line.\n\n- Second line.\n- Third line.',
      );
    });

    it('applies overlapping vocabulary rules sequentially and handles regex metacharacters safely', () => {
      expect(
        applyCustomVocabulary('centar app', ['centar -> Centaur', 'Centaur -> Centaur Voice']),
      ).toBe('Centaur Voice app');

      expect(
        applyCustomVocabulary('use c++ and node.js for foo', [
          'c++ -> C++',
          'node.js -> Node.js',
          'foo -> $&bar',
        ]),
      ).toBe('use C++ and Node.js for $&bar');
    });
  });

  describe('voice-models confinement edge cases', () => {
    it('blocks traversal, absolute paths, and handles Windows case-insensitivity in confinedRealPath', () => {
      const parent = makeTempDir('centaur-edge-confine-');
      const root = path.join(parent, 'models');
      const outside = path.join(parent, 'outside');
      const child = path.join(root, 'parakeet-tdt-0.6b-int8');
      fs.mkdirSync(child, { recursive: true });
      fs.mkdirSync(outside, { recursive: true });
      fs.writeFileSync(path.join(outside, 'secret.txt'), 'keep', 'utf8');

      expect(confinedRealPath(path.join(root, '..\\outside'), root)).toBeNull();
      expect(confinedRealPath(path.resolve(root, '..', 'outside'), root)).toBeNull();

      if (process.platform === 'win32') {
        expect(confinedRealPath('C:\\Windows\\System32', root)).toBeNull();
        expect(confinedRealPath(child, root.toUpperCase())).toBe(fs.realpathSync(child));
      }

      const customCatalogPath = path.join(root, 'custom-models.json');
      configureVoiceModelsPaths({ modelsDir: root, customCatalogPath });
      fs.writeFileSync(
        customCatalogPath,
        JSON.stringify([
          {
            id: '..\\outside',
            hfRepo: '..\\outside',
            label: 'Backslash Traversal',
            shortLabel: 'Trav',
            description: 'Trav',
            approxMb: 10,
            languages: 'en',
            speedRating: 1,
            accuracyRating: 1,
            runtime: 'onnx',
          },
        ]),
        'utf8',
      );
      expect(deleteCachedVoiceModel('..\\outside', root)).toBe(false);
      expect(fs.existsSync(path.join(outside, 'secret.txt'))).toBe(true);
    });
  });

  describe('pill-geometry boundary cases', () => {
    it('clamps hairline -> held transitions on tiny 640x480 and negative-origin -1920,-1080 displays', () => {
      const displays: WorkAreaRect[] = [
        { x: 0, y: 0, width: 640, height: 480 },
        { x: -1920, y: -1080, width: 1920, height: 1080 },
      ];
      const modes: PillVisualMode[] = [
        'hairline',
        'micro',
        'hover',
        'expanded',
        'recording',
        'transcribing',
        'held',
        'error',
      ];

      for (const wa of displays) {
        const edgeAnchors = [
          defaultPillAnchor(wa),
          { centerX: wa.x + 48, bottomY: wa.y + 28 }, // hairline top-left
          { centerX: wa.x + Math.round(wa.width / 2), bottomY: wa.y + 28 }, // hairline top-center
          { centerX: wa.x + wa.width - 48, bottomY: wa.y + 28 }, // hairline top-right
          { centerX: wa.x + wa.width - 48, bottomY: wa.y + wa.height }, // hairline bottom-right
          { centerX: wa.x + 48, bottomY: wa.y + wa.height }, // hairline bottom-left
        ];

        for (const anchor of edgeAnchors) {
          for (const mode of modes) {
            const b = computePillBounds(anchor, mode, wa);
            expect(b.x).toBeGreaterThanOrEqual(wa.x);
            expect(b.y).toBeGreaterThanOrEqual(wa.y);
            expect(b.x + b.width).toBeLessThanOrEqual(wa.x + wa.width);
            expect(b.y + b.height).toBeLessThanOrEqual(wa.y + wa.height);
          }
        }
      }
    });

    it('pins bounds to workArea origin when display is smaller than held popover', () => {
      const tiny: WorkAreaRect = { x: 10, y: 20, width: 200, height: 100 };
      const bounds = computePillBounds({ centerX: 110, bottomY: 120 }, 'held', tiny);
      expect(bounds).toEqual({ x: 10, y: 20, width: 284, height: 136 });

      const clamped = clampAnchorToWorkArea({ centerX: 500, bottomY: 500 }, 'held', tiny);
      expect(clamped).toEqual({ centerX: 152, bottomY: 156 });
    });
  });

  describe('asr-worker concurrency and validation', () => {
    it('handles transcribe when no model is installed, non-existent cancel-download, empty label, and concurrent requests', async () => {
      const modelsDir = makeTempDir('centaur-edge-worker-');
      const customCatalogPath = path.join(modelsDir, 'custom-models.json');
      const handler = createWorkerHandler();

      await handler({
        id: 'init',
        type: 'init',
        payload: { modelsDir, customCatalogPath, computeDevice: 'cpu' },
      });

      const pcm = createSinePcm16Base64(0.5, 16_000);
      const noModelRes = await handler({
        id: 'no-model',
        type: 'transcribe',
        payload: {
          audioPcm16Base64: pcm,
          sampleRate: 16_000,
          modelId: 'parakeet-tdt-0.6b-int8',
          mode: 'clean',
          customVocabulary: [],
        },
      });
      expect(noModelRes.ok).toBe(false);
      expect(noModelRes.error).toContain('no-voice-model-installed');

      const cancelNone = await handler({
        id: 'cancel-none',
        type: 'cancel-download',
        payload: { modelId: 'whisper-tiny.en' },
      });
      expect(cancelNone).toEqual({ id: 'cancel-none', ok: true, data: { cancelled: false } });

      const emptyLabel = await handler({
        id: 'empty-label',
        type: 'add-custom-model',
        payload: { hfRepo: 'owner/model', label: '   ', runtime: 'onnx' },
      });
      expect(emptyLabel.ok).toBe(false);
      expect(emptyLabel.error).toContain('Model label is required');

      const concurrentAdds = await Promise.all(
        [1, 2, 3, 4].map((i) =>
          handler({
            id: `add-${i}`,
            type: 'add-custom-model',
            payload: { hfRepo: 'dup-org/dup-repo', label: `Dup ${i}`, runtime: 'onnx' },
          }),
        ),
      );
      expect(concurrentAdds.every((r) => r.ok)).toBe(true);
      const lastSnap = concurrentAdds[concurrentAdds.length - 1]!.data as VoiceModelsSnapshot;
      const dupIds = lastSnap.models.filter((m) => m.hfRepo === 'dup-org/dup-repo').map((m) => m.id);
      expect(dupIds).toEqual([
        'dup-org-dup-repo',
        'dup-org-dup-repo-2',
        'dup-org-dup-repo-3',
        'dup-org-dup-repo-4',
      ]);

      setVoiceTestRunner(async (audio) => ({ text: `len ${audio.length}` }));
      const concurrentTrans = await Promise.all(
        [1, 2, 3].map((i) =>
          handler({
            id: `tr-${i}`,
            type: 'transcribe',
            payload: {
              audioPcm16Base64: pcm,
              sampleRate: 16_000,
              modelId: 'parakeet-tdt-0.6b-int8',
              mode: 'raw',
              customVocabulary: [],
            },
          }),
        ),
      );
      expect(concurrentTrans.every((r) => r.ok)).toBe(true);
      for (const res of concurrentTrans) {
        expect((res.data as VoiceTranscribeResult).text).toBe('len 8000');
      }
    });
  });

  describe('stores edge cases', () => {
    it('creates nested missing directories, rejects non-object JSON & Infinity pillAnchor, and evicts FIFO > 100', () => {
      const baseDir = makeTempDir('centaur-edge-stores-');
      const nestedPrefsDir = path.join(baseDir, 'a', 'b', 'prefs');
      const prefs = new PreferencesStore(nestedPrefsDir);
      expect(prefs.get()).toEqual(DEFAULT_PREFERENCES);
      prefs.update({ mode: 'raw' });
      expect(fs.existsSync(prefs.filePath)).toBe(true);

      for (const corrupt of ['null', '123', '[1,2,3]', '{"pillAnchor":[1,2]}']) {
        fs.writeFileSync(prefs.filePath, corrupt, 'utf8');
        const loaded = new PreferencesStore(nestedPrefsDir).get();
        expect(loaded.pillAnchor).toBeNull();
        expect(loaded.mode).toBe('clean');
      }

      expect(sanitizePreferences({ pillAnchor: { centerX: Number.POSITIVE_INFINITY, bottomY: 100 } }).pillAnchor).toBeNull();
      expect(sanitizePreferences({ pillAnchor: { centerX: -960.4, bottomY: -56.6, displayId: 2 } }).pillAnchor).toEqual({
        centerX: -960,
        bottomY: -57,
        displayId: 2,
      });

      const nestedHistDir = path.join(baseDir, 'x', 'y', 'history');
      const hist = new HistoryStore(nestedHistDir);
      for (let i = 1; i <= 150; i += 1) {
        hist.add({
          id: `e-${i}`,
          text: `t-${i}`,
          rawText: `r-${i}`,
          mode: 'clean',
          modelId: 'parakeet-tdt-0.6b-int8',
          durationMs: 1000,
          inferenceMs: 50,
          createdAt: i,
          pastedExternally: true,
        });
      }
      const entries = hist.list();
      expect(entries).toHaveLength(MAX_HISTORY_ENTRIES);
      expect(entries[0]?.id).toBe('e-150');
      expect(entries[99]?.id).toBe('e-51');
    });
  });
});

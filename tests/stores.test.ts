import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HistoryStore, MAX_HISTORY_ENTRIES } from '../src/main/stores/history-store.js';
import { DEFAULT_PREFERENCES, PreferencesStore } from '../src/main/stores/preferences-store.js';

describe('stores', () => {
  const tempDirs: string[] = [];

  function makeTempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'centaur-voice-stores-test-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  describe('PreferencesStore', () => {
    it('returns safe defaults on clean userData and persists updates atomically', () => {
      const dir = makeTempDir();
      const store = new PreferencesStore(dir);
      expect(store.get()).toEqual(DEFAULT_PREFERENCES);

      const updated = store.update({
        mode: 'prompt',
        computeDevice: 'gpu',
        autoPaste: false,
        pillIdleStyle: 'micro',
        pillAnchor: { centerX: 640.4, bottomY: 900.6, displayId: 7 },
        customVocabulary: [' centar -> Centaur ', 'centar -> Centaur', 'TypeScript', ''],
      });

      expect(updated.mode).toBe('prompt');
      expect(updated.computeDevice).toBe('gpu');
      expect(updated.autoPaste).toBe(false);
      expect(updated.pillIdleStyle).toBe('micro');
      expect(updated.pillAnchor).toEqual({ centerX: 640, bottomY: 901, displayId: 7 });
      expect(updated.customVocabulary).toEqual(['centar -> Centaur', 'TypeScript']);

      // Atomic write leaves no leftover .tmp file
      expect(fs.existsSync(store.filePath)).toBe(true);
      expect(fs.existsSync(`${store.filePath}.tmp`)).toBe(false);

      // Re-reading from disk yields identical preferences
      const reloaded = new PreferencesStore(dir);
      expect(reloaded.get()).toEqual(updated);
    });

    it('recovers gracefully from corrupt JSON and invalid field types', () => {
      const dir = makeTempDir();
      const filePath = path.join(dir, 'preferences.json');
      fs.writeFileSync(filePath, '{ not valid json !!!', 'utf8');

      const fromCorrupt = new PreferencesStore(dir);
      expect(fromCorrupt.get()).toEqual(DEFAULT_PREFERENCES);

      fs.writeFileSync(
        filePath,
        JSON.stringify({
          mode: 'invalid-mode',
          computeDevice: 'tpu',
          autoPaste: 'yes',
          pillAnchor: { centerX: Number.NaN, bottomY: 500 },
          customVocabulary: [123, 'ValidTerm', '  ValidTerm  '],
        }),
        'utf8',
      );

      const sanitized = new PreferencesStore(dir).get();
      expect(sanitized.mode).toBe(DEFAULT_PREFERENCES.mode);
      expect(sanitized.computeDevice).toBe(DEFAULT_PREFERENCES.computeDevice);
      expect(sanitized.autoPaste).toBe(DEFAULT_PREFERENCES.autoPaste);
      expect(sanitized.pillAnchor).toBeNull();
      expect(sanitized.customVocabulary).toEqual(['ValidTerm']);
    });
  });

  describe('HistoryStore', () => {
    it('adds, lists, removes, clears, and persists entries atomically', () => {
      const dir = makeTempDir();
      const store = new HistoryStore(dir);
      expect(store.list()).toEqual([]);

      store.add({
        id: 'entry-1',
        text: 'First dictation.',
        rawText: 'first dictation',
        mode: 'clean',
        modelId: 'parakeet-tdt-0.6b-int8',
        durationMs: 1200,
        inferenceMs: 90,
        createdAt: 1000,
        pastedExternally: true,
      });

      store.add({
        id: 'entry-2',
        text: 'Second dictation.',
        rawText: 'second dictation',
        mode: 'prompt',
        modelId: 'whisper-small.en',
        durationMs: 2400,
        inferenceMs: 210,
        createdAt: 2000,
        pastedExternally: false,
      });

      expect(fs.existsSync(store.filePath)).toBe(true);
      expect(fs.existsSync(`${store.filePath}.tmp`)).toBe(false);

      const reloaded = new HistoryStore(dir);
      expect(reloaded.list().map((e) => e.id)).toEqual(['entry-2', 'entry-1']);

      reloaded.remove('entry-1');
      expect(new HistoryStore(dir).list().map((e) => e.id)).toEqual(['entry-2']);

      reloaded.clear();
      expect(new HistoryStore(dir).list()).toEqual([]);
    });

    it('caps history at MAX_HISTORY_ENTRIES (100) keeping most recent entries', () => {
      expect(MAX_HISTORY_ENTRIES).toBe(100);
      const dir = makeTempDir();
      const store = new HistoryStore(dir);

      for (let i = 1; i <= 105; i += 1) {
        store.add({
          id: `item-${i}`,
          text: `Transcript ${i}`,
          rawText: `transcript ${i}`,
          mode: 'clean',
          modelId: 'parakeet-tdt-0.6b-int8',
          durationMs: 1000,
          inferenceMs: 50,
          createdAt: i * 1000,
          pastedExternally: true,
        });
      }

      const list = store.list();
      expect(list).toHaveLength(100);
      expect(list[0]?.id).toBe('item-105');
      expect(list[99]?.id).toBe('item-6');
      expect(new HistoryStore(dir).list()).toHaveLength(100);
    });

    it('recovers gracefully from corrupt or partially invalid history.json', () => {
      const dir = makeTempDir();
      const filePath = path.join(dir, 'history.json');
      fs.writeFileSync(filePath, 'corrupt-json', 'utf8');
      expect(new HistoryStore(dir).list()).toEqual([]);

      fs.writeFileSync(
        filePath,
        JSON.stringify([
          { id: 'bad-entry', text: 123 },
          {
            id: 'good-entry',
            text: 'Valid text.',
            rawText: 'valid text',
            mode: 'raw',
            modelId: 'moonshine-tiny',
            durationMs: 800,
            inferenceMs: 45,
            createdAt: 5000,
            pastedExternally: true,
          },
        ]),
        'utf8',
      );

      const filtered = new HistoryStore(dir).list();
      expect(filtered).toHaveLength(1);
      expect(filtered[0]?.id).toBe('good-entry');
    });
  });
});

// ============================================================
// MODULE: main/stores/history-store
// Purpose: Atomic JSON persistence for dictated transcript history (`<userData>/history.json`),
// capped at the most recent 100 entries.
// ============================================================

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { VoiceHistoryEntry } from '../../shared/voice-types.js';

export const MAX_HISTORY_ENTRIES = 100;

export type NewVoiceHistoryEntry = Omit<VoiceHistoryEntry, 'id' | 'createdAt'> & {
  id?: string;
  createdAt?: number;
};

function isValidHistoryEntry(v: unknown): v is VoiceHistoryEntry {
  if (!v || typeof v !== 'object') return false;
  const e = v as Record<string, unknown>;
  return (
    typeof e.id === 'string' &&
    typeof e.text === 'string' &&
    typeof e.rawText === 'string' &&
    (e.mode === 'clean' || e.mode === 'prompt' || e.mode === 'raw') &&
    typeof e.modelId === 'string' &&
    typeof e.durationMs === 'number' &&
    typeof e.inferenceMs === 'number' &&
    typeof e.createdAt === 'number' &&
    typeof e.pastedExternally === 'boolean'
  );
}

export class HistoryStore {
  readonly filePath: string;
  private entries: VoiceHistoryEntry[];

  constructor(userDataDir: string) {
    this.filePath = path.join(userDataDir, 'history.json');
    this.entries = this.readFromDisk();
  }

  private readFromDisk(): VoiceHistoryEntry[] {
    try {
      if (!fs.existsSync(this.filePath)) return [];
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as unknown;
      if (!Array.isArray(raw)) return [];
      return raw.filter(isValidHistoryEntry).slice(0, MAX_HISTORY_ENTRIES);
    } catch {
      return [];
    }
  }

  private writeToDisk(entries: VoiceHistoryEntry[]): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(entries, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  list(): VoiceHistoryEntry[] {
    return this.entries.map((e) => ({ ...e }));
  }

  add(input: NewVoiceHistoryEntry): VoiceHistoryEntry[] {
    const entry: VoiceHistoryEntry = {
      id: input.id ?? crypto.randomUUID(),
      text: input.text,
      rawText: input.rawText,
      mode: input.mode,
      modelId: input.modelId,
      durationMs: input.durationMs,
      inferenceMs: input.inferenceMs,
      createdAt: input.createdAt ?? Date.now(),
      pastedExternally: input.pastedExternally,
    };
    this.entries = [entry, ...this.entries].slice(0, MAX_HISTORY_ENTRIES);
    this.writeToDisk(this.entries);
    return this.list();
  }

  remove(id: string): VoiceHistoryEntry[] {
    const next = this.entries.filter((e) => e.id !== id);
    if (next.length !== this.entries.length) {
      this.entries = next;
      this.writeToDisk(this.entries);
    }
    return this.list();
  }

  clear(): VoiceHistoryEntry[] {
    this.entries = [];
    this.writeToDisk(this.entries);
    return [];
  }
}

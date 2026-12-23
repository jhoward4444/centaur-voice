import { describe, expect, it } from 'vitest';
import { LiveDictationQueue, findLastInternalSentenceEnd, joinTranscriptPieces } from '../src/audio/live-dictation-queue.js';
import { loudestWindowRms } from '../src/engine/voice-engine.js';
import type { VoiceTranscribeResult } from '../src/shared/voice-types.js';

const RATE = 16_000;
const FRAME = 640;

interface SpokenWord { text: string; at: number }

/** Encodes each word as a constant sample level so a fake model can read back exactly which words it was given. */
function script(words: SpokenWord[], totalSec: number): Float32Array {
  const audio = new Float32Array(Math.round(totalSec * RATE));
  words.forEach((w, i) => {
    const start = Math.round(w.at * RATE);
    audio.fill(0.1 + i * 0.002, start, start + Math.round(0.3 * RATE));
  });
  return audio;
}

function fakeModel(words: SpokenWord[], opts: { timestamps?: boolean; fail?: (call: number) => boolean; blank?: (call: number) => boolean; deafAfterSec?: number } = {}) {
  const clipSeconds: number[] = [];
  const transcribe = async (b64: string): Promise<VoiceTranscribeResult> => {
    const buf = Buffer.from(b64, 'base64');
    clipSeconds.push(buf.length / 2 / RATE);
    if (opts.fail?.(clipSeconds.length)) throw new Error('worker crashed');
    let segments: Array<{ text: string; startMs: number; endMs: number }> = [];
    const blank = opts.blank?.(clipSeconds.length) ?? false;
    let previous = -1;
    for (let i = 0; i < buf.length / 2; i += 1) {
      const v = buf.readInt16LE(i * 2) / 32767;
      const id = v < 0.05 ? -1 : Math.round((v - 0.1) / 0.002);
      if (id >= 0 && id !== previous) segments.push({ text: words[id]!.text, startMs: (i / RATE) * 1000, endMs: (i / RATE) * 1000 + 300 });
      previous = id;
    }
    if (blank) segments = [];
    if (opts.deafAfterSec) segments = segments.filter((s) => s.startMs < opts.deafAfterSec! * 1000);
    // Like real ASR: whatever the clip ends on is presented as a finished sentence.
    const last = segments[segments.length - 1];
    if (last && !/[.?!]$/.test(last.text)) last.text += '.';
    const rawText = segments.map((s) => s.text).join(' ');
    return {
      rawText, text: rawText, durationMs: 0, inferenceMs: 1, modelId: 'fake', mode: 'clean', activeBackend: 'CPU',
      segments: opts.timestamps === false ? undefined : segments,
    };
  };
  return { transcribe, clipSeconds };
}

async function speak(queue: LiveDictationQueue, audio: Float32Array) {
  for (let i = 0; i < audio.length; i += FRAME) {
    queue.pushFrame(audio.slice(i, i + FRAME));
    if (i % (FRAME * 5) === 0) await new Promise((r) => setImmediate(r));
  }
  return queue.finalize();
}

/** One word per second; `sentenceEvery` words end with a period. */
function ramble(count: number, sentenceEvery: number): SpokenWord[] {
  return Array.from({ length: count }, (_, i) => ({ text: `w${i}${(i + 1) % sentenceEvery === 0 ? '.' : ''}`, at: i + 0.2 }));
}

describe('LiveDictationQueue', () => {
  it('never adds a period at a pause, loses no words, and cleans up exactly once', async () => {
    const words = ramble(90, 7);
    const model = fakeModel(words);
    const finished: string[] = [];
    const queue = new LiveDictationQueue(model.transcribe, (raw) => { finished.push(raw); return raw; });
    const result = await speak(queue, script(words, 90));
    const expected = words.map((w) => w.text).join(' ');
    expect(result?.rawText.toLowerCase()).toBe(`${expected}.`);
    expect(finished).toHaveLength(1);
    expect(model.clipSeconds.length).toBeGreaterThan(3);
    expect(result?.durationMs).toBe(90_000);
  });

  it('keeps the work left at Stop short on a ten-minute dictation', async () => {
    const words = ramble(400, 9);
    const model = fakeModel(words);
    const queue = new LiveDictationQueue(model.transcribe, (raw) => raw);
    const result = await speak(queue, script(words.map((w) => ({ ...w, at: w.at * 1.5 })), 600));
    expect(result?.rawText.split(' ')).toHaveLength(400);
    expect(Math.max(...model.clipSeconds)).toBeLessThanOrEqual(28);
  });

  it('handles a speaker who never finishes a sentence', async () => {
    const words = ramble(75, 1000);
    const queue = new LiveDictationQueue(fakeModel(words).transcribe, (raw) => raw);
    const result = await speak(queue, script(words, 75));
    expect(result?.rawText).toBe(`${words.map((w) => w.text).join(' ')}.`);
  });

  it('keeps every word when a background pass fails', async () => {
    const words = ramble(40, 6);
    const queue = new LiveDictationQueue(fakeModel(words, { fail: (n) => n <= 2 }).transcribe, (raw) => raw);
    const result = await speak(queue, script(words, 40));
    expect(result?.rawText.replace(/\.$/, '').split(' ')).toHaveLength(40);
  });

  it('keeps every word for models without timestamps', async () => {
    const words = ramble(80, 8);
    const queue = new LiveDictationQueue(fakeModel(words, { timestamps: false }).transcribe, (raw) => raw);
    const result = await speak(queue, script(words, 80));
    expect(result?.rawText.split(' ').map((w) => w.toLowerCase().replace('.', ''))).toEqual(words.map((w) => w.text.replace('.', '')));
  });

  it('retries a recorded clip through the same path and surfaces failures', async () => {
    const words = ramble(65, 7);
    const audio = script(words, 65);
    const ok = await new LiveDictationQueue(fakeModel(words).transcribe, (raw) => raw).transcribeAll(audio);
    expect(ok?.rawText.split(' ')).toHaveLength(65);
    const broken = new LiveDictationQueue(fakeModel(words, { fail: () => true }).transcribe, (raw) => raw);
    await expect(broken.transcribeAll(audio)).rejects.toThrow('worker crashed');
  });

  it('neither drops nor repeats words when speech runs straight through a cut', async () => {
    // No pauses at all: 0.3s words every 0.35s, so every cut lands in a 50ms gap.
    const words = Array.from({ length: 240 }, (_, i) => ({ text: `w${i}${(i + 1) % 11 === 0 ? '.' : ''}`, at: i * 0.35 }));
    const queue = new LiveDictationQueue(fakeModel(words).transcribe, (raw) => raw);
    const result = await speak(queue, script(words, 86));
    expect(result?.rawText.toLowerCase()).toBe(`${words.map((w) => w.text).join(' ')}.`);
  });

  it('never treats audible speech as silence when the model returns nothing', async () => {
    const words = ramble(80, 7);
    const queue = new LiveDictationQueue(fakeModel(words, { blank: (n) => n % 3 === 2 }).transcribe, (raw) => raw);
    const result = await speak(queue, script(words, 80));
    const got = new Set(result?.rawText.toLowerCase().replace(/\./g, '').split(' '));
    expect(words.filter((w) => !got.has(w.text.replace('.', '')))).toEqual([]);
  });

  it('goes back for an ending the model skipped', async () => {
    const words = ramble(8, 100);
    const queue = new LiveDictationQueue(fakeModel(words, { deafAfterSec: 5 }).transcribe, (raw) => raw);
    const result = await speak(queue, script(words, 8));
    expect(result?.rawText.toLowerCase().replace(/\./g, '')).toBe(words.map((w) => w.text).join(' '));
  });

  it('returns null after cancel', async () => {
    const queue = new LiveDictationQueue(fakeModel([]).transcribe, (raw) => raw);
    queue.pushFrame(new Float32Array(FRAME));
    queue.cancel();
    expect(await queue.finalize()).toBeNull();
  });
});

describe('sentence boundaries', () => {
  const at = (texts: string[]) => texts.map((text, i) => ({ text, startMs: i * 100, endMs: i * 100 + 50 }));

  it('ignores the final sentence end and abbreviations', () => {
    expect(findLastInternalSentenceEnd(at(['Hi.', 'there', 'friend.']))).toBe(0);
    expect(findLastInternalSentenceEnd(at(['see', 'Dr.', 'Smith']))).toBe(-1);
  });

  it('only undoes a capital when the previous piece was unfinished', () => {
    expect(joinTranscriptPieces(['I went to', 'The store.', 'The end.'])).toBe('I went to the store. The end.');
    expect(joinTranscriptPieces(['Done.', 'but wait.'])).toBe('Done. But wait.');
    expect(joinTranscriptPieces(['I asked', 'Dana about it.'])).toBe('I asked Dana about it.');
  });
});

describe('loudestWindowRms', () => {
  it('hears one quiet word inside a long pause', () => {
    const audio = new Float32Array(RATE * 20);
    audio.fill(0.01, RATE, RATE * 1.3);
    expect(loudestWindowRms(audio)).toBeGreaterThan(0.0022);
  });
});

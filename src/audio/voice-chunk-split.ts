// ============================================================
// MODULE: audio/voice-chunk-split
// Purpose: Splits long 16 kHz mono PCM16 Base64 voice recordings at natural low-energy speech
// pauses so 1–30+ minute dictations succeed without cutting spoken words in half.
// ============================================================

import { int16ToBase64 } from './audio-input-devices.js';

export function base64ToInt16(b64: string): Int16Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  const out = new Int16Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) out[i] = view.getInt16(i * 2, true);
  return out;
}

/** Finds the lowest-energy 80ms frame boundary inside `[minIdx, maxIdx]` so words aren't cut. */
export function findQuietestSplitSample(samples: Int16Array, sampleRate: number, minIdx: number, maxIdx: number): number {
  const windowSamples = Math.max(160, Math.round(sampleRate * 0.08));
  const step = Math.max(80, Math.floor(windowSamples / 2));
  const lo = Math.max(1, Math.min(samples.length - windowSamples, minIdx));
  const hi = Math.max(lo, Math.min(samples.length - windowSamples, maxIdx));
  if (hi <= lo) return Math.min(samples.length, maxIdx);

  let bestIdx = hi;
  let bestEnergy = Number.POSITIVE_INFINITY;
  for (let pos = lo; pos <= hi; pos += step) {
    let sumSq = 0;
    for (let i = 0; i < windowSamples; i += 1) {
      const v = samples[pos + i]!;
      sumSq += v * v;
    }
    if (sumSq < bestEnergy) {
      bestEnergy = sumSq;
      bestIdx = pos + Math.floor(windowSamples / 2);
    }
  }
  return bestIdx;
}

export interface SplitVoiceChunk {
  readonly audioPcm16Base64: string;
  readonly durationMs: number;
}

export function splitPcm16Base64AtPauses(
  audioPcm16Base64: string,
  sampleRate: number,
  opts: { minChunkSec: number; maxChunkSec: number },
): SplitVoiceChunk[] {
  const rate = Math.max(8_000, Math.round(sampleRate || 16_000));
  const maxSamples = Math.round(rate * opts.maxChunkSec);
  const minSamples = Math.max(rate, Math.round(rate * opts.minChunkSec));
  const approxSamples = Math.floor((audioPcm16Base64.length * 3) / 8);
  if (approxSamples <= maxSamples) {
    return [{ audioPcm16Base64, durationMs: Math.round((approxSamples / rate) * 1000) }];
  }

  const samples = base64ToInt16(audioPcm16Base64);
  if (samples.length <= maxSamples) {
    return [{ audioPcm16Base64, durationMs: Math.round((samples.length / rate) * 1000) }];
  }

  const chunks: SplitVoiceChunk[] = [];
  let cursor = 0;
  const tailMinSamples = Math.round(rate * 1.5);
  while (cursor < samples.length) {
    const remaining = samples.length - cursor;
    if (remaining <= maxSamples) {
      const slice = samples.subarray(cursor);
      chunks.push({ audioPcm16Base64: int16ToBase64(slice), durationMs: Math.round((slice.length / rate) * 1000) });
      break;
    }
    let splitAt = findQuietestSplitSample(samples, rate, cursor + minSamples, cursor + maxSamples);
    if (samples.length - splitAt < tailMinSamples) splitAt = samples.length;
    const slice = samples.subarray(cursor, splitAt);
    chunks.push({ audioPcm16Base64: int16ToBase64(slice), durationMs: Math.round((slice.length / rate) * 1000) });
    cursor = splitAt;
  }
  return chunks;
}

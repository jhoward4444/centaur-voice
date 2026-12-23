// ============================================================
// MODULE: audio/voice-chunk-split
// Purpose: Finds the quietest point in a stretch of 16 kHz mono PCM16 so cuts never land inside a word.
// ============================================================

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

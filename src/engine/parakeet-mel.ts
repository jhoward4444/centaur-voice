// ============================================================
// MODULE: engine/parakeet-mel
// Purpose: Pure-JS 128-bin log-mel spectrogram fallback for NeMo/Parakeet models when
// `nemo128.onnx` preprocessor weights are not present alongside the encoder.
// ============================================================
// Why separated from `parakeet-onnx.ts`: keeps STFT/mel math isolated and testable while
// ensuring zero native DSP dependencies on Windows or macOS.

const N_FFT = 512;
const WIN_LEN = 400;
const HOP_LEN = 160;
const SAMPLE_RATE = 16_000;

const hannWin = Float32Array.from({ length: WIN_LEN }, (_, i) => 0.5 * (1 - Math.cos((2 * Math.PI * i) / (WIN_LEN - 1))));
const melBankCache = new Map<number, Float32Array[]>();

function buildMelBank(melBins: number): Float32Array[] {
  const cached = melBankCache.get(melBins);
  if (cached) return cached;
  const hzToMel = (hz: number) => 2595 * Math.log10(1 + hz / 700);
  const melToHz = (m: number) => 700 * (10 ** (m / 2595) - 1);
  const lo = hzToMel(0);
  const hi = hzToMel(SAMPLE_RATE / 2);
  const bins = Array.from({ length: melBins + 2 }, (_, i) =>
    Math.floor(((N_FFT + 1) * melToHz(lo + ((hi - lo) * i) / (melBins + 1))) / SAMPLE_RATE),
  );
  const half = N_FFT / 2 + 1;
  const bank: Float32Array[] = [];
  for (let m = 0; m < melBins; m += 1) {
    const f = new Float32Array(half);
    const l = bins[m]!;
    const c = bins[m + 1]!;
    const r = bins[m + 2]!;
    for (let k = l; k < c; k += 1) if (k >= 0 && k < half && c > l) f[k] = (k - l) / (c - l);
    for (let k = c; k < r; k += 1) if (k >= 0 && k < half && r > c) f[k] = (r - k) / (r - c);
    bank.push(f);
  }
  melBankCache.set(melBins, bank);
  return bank;
}

function fftPower512(frame: Float32Array, re: Float32Array, im: Float32Array): void {
  re.fill(0);
  im.fill(0);
  for (let i = 0; i < WIN_LEN; i += 1) re[i] = frame[i]!;
  for (let i = 1, j = 0; i < N_FFT; i += 1) {
    let bit = N_FFT >> 1;
    while (j & bit) { j ^= bit; bit >>= 1; }
    j ^= bit;
    if (i < j) { const tr = re[i]!; re[i] = re[j]!; re[j] = tr; }
  }
  for (let len = 2; len <= N_FFT; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    for (let i = 0; i < N_FFT; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let k = 0; k < len / 2; k += 1) {
        const uRe = re[i + k]!;
        const uIm = im[i + k]!;
        const vRe = re[i + k + len / 2]! * curRe - im[i + k + len / 2]! * curIm;
        const vIm = re[i + k + len / 2]! * curIm + im[i + k + len / 2]! * curRe;
        re[i + k] = uRe + vRe;
        im[i + k] = uIm + vIm;
        re[i + k + len / 2] = uRe - vRe;
        im[i + k + len / 2] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

/** Extracts normalized `[1, melBins, frames]` log-mel spectrogram features for NeMo/Parakeet. */
export function extractLogMelFeatures(audio16k: Float32Array, melBins = 128): { features: Float32Array; melBins: number; frames: number } {
  const frames = Math.max(1, Math.floor(Math.max(0, audio16k.length - WIN_LEN) / HOP_LEN) + 1);
  const bank = buildMelBank(melBins);
  const features = new Float32Array(melBins * frames);
  const pre = new Float32Array(audio16k.length);
  if (audio16k.length > 0) pre[0] = audio16k[0]!;
  for (let i = 1; i < audio16k.length; i += 1) pre[i] = audio16k[i]! - 0.97 * audio16k[i - 1]!;
  const winBuf = new Float32Array(WIN_LEN);
  const re = new Float32Array(N_FFT);
  const im = new Float32Array(N_FFT);
  const half = N_FFT / 2 + 1;
  for (let t = 0; t < frames; t += 1) {
    const start = t * HOP_LEN;
    for (let i = 0; i < WIN_LEN; i += 1) winBuf[i] = (pre[start + i] ?? 0) * hannWin[i]!;
    fftPower512(winBuf, re, im);
    for (let m = 0; m < melBins; m += 1) {
      let energy = 0;
      const filt = bank[m]!;
      for (let k = 0; k < half; k += 1) energy += (re[k]! * re[k]! + im[k]! * im[k]!) * filt[k]!;
      features[m * frames + t] = Math.log(Math.max(1e-10, energy) + 1e-6);
    }
  }
  for (let m = 0; m < melBins; m += 1) {
    const off = m * frames;
    let sum = 0;
    for (let t = 0; t < frames; t += 1) sum += features[off + t]!;
    const mean = sum / frames;
    let sq = 0;
    for (let t = 0; t < frames; t += 1) { const d = features[off + t]! - mean; sq += d * d; }
    const std = Math.max(Math.sqrt(sq / frames), 1e-5);
    for (let t = 0; t < frames; t += 1) features[off + t] = (features[off + t]! - mean) / std;
  }
  return { features, melBins, frames };
}

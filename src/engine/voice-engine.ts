// ============================================================
// MODULE: engine/voice-engine
// Purpose: Standalone on-device ASR runtime (`onnxruntime-node` Parakeet TDT 0.6B INT8 +
// `@huggingface/transformers` Whisper/Moonshine) over 16 kHz mono PCM16 buffers, with hot-swappable
// pipeline caching, GPU/CPU compute probing, and silence gating.
// ============================================================
// Why local ONNX in Electron Node/UtilityProcess: works offline on both Windows and macOS with
// zero WSL, Python, or cloud API requirement.

import fs from 'node:fs';
import type {
  VoiceComputeDevice,
  VoiceModelId,
  VoiceTextSegment,
  VoiceTranscribeParams,
  VoiceTranscribeResult,
} from '../shared/voice-types.js';
import {
  formatCpuBackendLabel,
  isVoiceComputeDevice,
  loadParakeetWithComputeDevice,
  loadTransformersWithComputeDevice,
  probeVoiceGpuBackends,
} from './voice-compute.js';
import {
  findVoiceModelDir,
  getVoiceModelDef,
  hasAnyInstalledVoiceModel,
  voiceModelsRoot,
} from './voice-models.js';
import { isWhisperSilenceHallucination, postprocessVoiceTranscript } from './voice-postprocess.js';

export type AsrCallable = (
  audio: Float32Array,
  opts?: Record<string, unknown>,
) => Promise<AsrOutput | AsrOutput[]>;

export interface AsrOutput {
  text?: string;
  /** Parakeet word timings. */
  segments?: VoiceTextSegment[];
  /** Transformers.js Whisper phrase timings, in seconds. */
  chunks?: Array<{ text: string; timestamp: [number, number | null] }>;
}

const ENERGY_WINDOW_SAMPLES = 4_800;

/** Loudest 300ms. Why not whole-clip RMS: one quiet word in a long pause would average out to "silence". */
export function loudestWindowRms(samples: Float32Array): number {
  let best = 0;
  for (let i = 0; i < samples.length; i += ENERGY_WINDOW_SAMPLES) {
    best = Math.max(best, measureAudioEnergy(samples.subarray(i, i + ENERGY_WINDOW_SAMPLES)).rms);
  }
  return best;
}

function toSegments(output: AsrOutput | undefined, durationMs: number): VoiceTextSegment[] | undefined {
  if (output?.segments?.length) return output.segments;
  if (!output?.chunks?.length) return undefined;
  return output.chunks.map((c) => ({
    text: c.text.trim(),
    startMs: Math.round(c.timestamp[0] * 1000),
    endMs: c.timestamp[1] === null ? durationMs : Math.round(c.timestamp[1] * 1000),
  }));
}

const MAX_PCM_BYTES = 28 * 1024 * 1024;
const SILENCE_PEAK_THRESHOLD = 0.009;
const SILENCE_RMS_THRESHOLD = 0.0022;
const MIN_SPEECH_DURATION_MS = 200;

export function measureAudioEnergy(samples: Float32Array): { rms: number; peak: number } {
  if (samples.length === 0) return { rms: 0, peak: 0 };
  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i]!;
    const abs = v < 0 ? -v : v;
    if (abs > peak) peak = abs;
    sumSq += v * v;
  }
  return { rms: Math.sqrt(sumSq / samples.length), peak };
}

let cachedModelId: VoiceModelId | null = null;
let cachedComputeDevice: VoiceComputeDevice | null = null;
let preferredComputeDevice: VoiceComputeDevice = 'auto';
let activeBackendLabel = formatCpuBackendLabel();
let cachedPipelinePromise: Promise<AsrCallable> | null = null;
let testRunnerOverride: AsrCallable | null = null;

export function setVoiceComputeDevice(device: VoiceComputeDevice): void {
  if (isVoiceComputeDevice(device)) preferredComputeDevice = device;
}

export async function getVoiceComputeStatus(): Promise<{
  computeDevice: VoiceComputeDevice;
  activeBackend: string;
  gpuAvailable: boolean;
}> {
  const probe = await probeVoiceGpuBackends();
  return { computeDevice: preferredComputeDevice, activeBackend: activeBackendLabel, gpuAvailable: probe.any };
}

export function setVoiceTestRunner(runner: AsrCallable | null): void {
  testRunnerOverride = runner;
}

export function decodePcm16Base64ToFloat32(base64: string): Float32Array {
  const buf = Buffer.from(base64, 'base64');
  if (buf.byteLength === 0 || buf.byteLength > MAX_PCM_BYTES || buf.byteLength % 2 !== 0) {
    throw new Error(`Invalid PCM16 buffer size: ${buf.byteLength} bytes`);
  }
  const samples = buf.byteLength / 2;
  const out = new Float32Array(samples);
  for (let i = 0; i < samples; i += 1) {
    out[i] = buf.readInt16LE(i * 2) / 32768;
  }
  return out;
}

export function resampleLinear(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || fromRate <= 0 || input.length === 0) return input;
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const pos = i * ratio;
    const lo = Math.floor(pos);
    const hi = Math.min(input.length - 1, lo + 1);
    const frac = pos - lo;
    out[i] = input[lo]! * (1 - frac) + input[hi]! * frac;
  }
  return out;
}

export async function loadPipeline(modelId: VoiceModelId, computeDevice?: VoiceComputeDevice): Promise<AsrCallable> {
  if (testRunnerOverride) return testRunnerOverride;
  const device: VoiceComputeDevice = isVoiceComputeDevice(computeDevice) ? computeDevice : preferredComputeDevice;
  preferredComputeDevice = device;
  if (cachedModelId === modelId && cachedComputeDevice === device && cachedPipelinePromise) return cachedPipelinePromise;
  if (cachedPipelinePromise) await disposeCachedVoiceModel();
  const def = getVoiceModelDef(modelId);
  const root = voiceModelsRoot();
  fs.mkdirSync(root, { recursive: true });
  cachedModelId = modelId;
  cachedComputeDevice = device;
  cachedPipelinePromise = (async () => {
    if (def.runtime === 'onnx') {
      const localDir = findVoiceModelDir(modelId, root);
      if (!localDir) throw new Error(`Model "${def.shortLabel}" is not downloaded yet. Open Settings → Models to download it.`);
      const loaded = await loadParakeetWithComputeDevice(localDir, device);
      activeBackendLabel = loaded.backend;
      return loaded.runner;
    }
    const loaded = await loadTransformersWithComputeDevice(def.hfRepo, root, device);
    activeBackendLabel = loaded.backend;
    return loaded.runner;
  })();
  cachedPipelinePromise.catch(() => {
    if (cachedModelId === modelId) {
      cachedModelId = null;
      cachedComputeDevice = null;
      cachedPipelinePromise = null;
    }
  });
  return cachedPipelinePromise;
}

export async function disposeCachedVoiceModel(targetModelId?: VoiceModelId): Promise<void> {
  if (targetModelId && cachedModelId !== targetModelId) return;
  const prev = cachedPipelinePromise;
  cachedModelId = null;
  cachedComputeDevice = null;
  cachedPipelinePromise = null;
  if (!prev) return;
  try { await ((await prev) as { dispose?: () => Promise<void> }).dispose?.(); } catch { /* ignore */ }
}

export async function restartVoiceEngine(preloadModelId?: VoiceModelId, computeDevice?: VoiceComputeDevice): Promise<void> {
  if (isVoiceComputeDevice(computeDevice)) preferredComputeDevice = computeDevice;
  await disposeCachedVoiceModel();
  if (preloadModelId && findVoiceModelDir(preloadModelId)) {
    await loadPipeline(preloadModelId, preferredComputeDevice);
  }
}

export const NO_VOICE_MODEL_ERROR =
  'no-voice-model-installed: No speech model downloaded yet. Open Settings → Models to install Parakeet or Whisper.';

export function assertVoiceModelInstalled(modelId?: VoiceModelId, root: string = voiceModelsRoot()): void {
  if (testRunnerOverride) return;
  if (modelId && findVoiceModelDir(modelId, root)) return;
  if (hasAnyInstalledVoiceModel(root)) return;
  throw new Error(NO_VOICE_MODEL_ERROR);
}

export async function transcribeFloat32Audio(
  audio16k: Float32Array,
  modelId: VoiceModelId,
  computeDevice?: VoiceComputeDevice,
): Promise<{ rawText: string; inferenceMs: number; rms: number; peak: number; durationMs: number; activeBackend: string; segments?: VoiceTextSegment[] }> {
  const durationMs = Math.round((audio16k.length / 16_000) * 1000);
  const { rms, peak } = measureAudioEnergy(audio16k);
  if (!testRunnerOverride && (durationMs < MIN_SPEECH_DURATION_MS || peak < SILENCE_PEAK_THRESHOLD || loudestWindowRms(audio16k) < SILENCE_RMS_THRESHOLD)) {
    return { rawText: '', inferenceMs: 1, rms, peak, durationMs, activeBackend: activeBackendLabel };
  }
  const started = Date.now();
  const pipe = await loadPipeline(modelId, computeDevice);
  const inferOpts = modelId.startsWith('whisper')
    ? { return_timestamps: true, ...(audio16k.length > 30 * 16_000 ? { chunk_length_s: 30, stride_length_s: 5 } : {}) }
    : undefined;
  let rawResult = inferOpts ? await pipe(audio16k, inferOpts) : await pipe(audio16k);
  let output = Array.isArray(rawResult) ? rawResult[0] : rawResult;
  if (inferOpts && !output?.text?.trim()) {
    // Whisper's timestamp mode occasionally gives up on perfectly audible speech; plain mode does not.
    const { return_timestamps: _timestamps, ...plainOpts } = inferOpts;
    rawResult = await pipe(audio16k, plainOpts);
    output = Array.isArray(rawResult) ? rawResult[0] : rawResult;
  }
  const inferenceMs = Math.max(1, Date.now() - started);
  const rawText = (output?.text ?? '').trim();
  if (!testRunnerOverride && isWhisperSilenceHallucination(rawText, rms, durationMs)) {
    return { rawText: '', inferenceMs, rms, peak, durationMs, activeBackend: activeBackendLabel };
  }
  return {
    rawText,
    inferenceMs,
    rms,
    peak,
    durationMs,
    activeBackend: activeBackendLabel,
    segments: toSegments(output, durationMs),
  };
}

export async function transcribeVoiceAudio(params: VoiceTranscribeParams): Promise<VoiceTranscribeResult> {
  assertVoiceModelInstalled(params.modelId);
  const pcm = decodePcm16Base64ToFloat32(params.audioPcm16Base64);
  const sampleRate = Math.min(Math.max(Math.round(params.sampleRate || 16_000), 8_000), 96_000);
  const audio16k = sampleRate === 16_000 ? pcm : resampleLinear(pcm, sampleRate, 16_000);
  const { rawText, inferenceMs, durationMs, activeBackend, segments } = await transcribeFloat32Audio(
    audio16k,
    params.modelId,
    params.computeDevice,
  );
  const text = rawText ? postprocessVoiceTranscript(rawText, params.mode, params.customVocabulary ?? []) : '';
  return {
    rawText,
    text,
    durationMs,
    inferenceMs,
    modelId: params.modelId,
    mode: params.mode,
    activeBackend,
    segments,
  };
}

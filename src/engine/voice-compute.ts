// ============================================================
// MODULE: engine/voice-compute
// Purpose: Cross-platform hardware acceleration resolver (Auto / GPU / CPU) for local ONNX
// Parakeet and Transformers.js Whisper/Moonshine sessions on Windows (CUDA/DirectML/CPU) and
// macOS (CoreML/Apple Silicon CPU) with silent CPU fallback and tuned thread counts.
// ============================================================

import os from 'node:os';
import type { VoiceComputeDevice } from '../shared/voice-types.js';
import type { AsrCallable } from './voice-engine.js';
import { loadParakeetOnnxSession } from './parakeet-onnx.js';

export interface VoiceGpuProbe {
  cuda: boolean;
  coreml: boolean;
  dml: boolean;
  webgpu: boolean;
  any: boolean;
}

let cachedProbe: VoiceGpuProbe | null = null;

export function isVoiceComputeDevice(value: unknown): value is VoiceComputeDevice {
  return value === 'auto' || value === 'gpu' || value === 'cpu';
}

/** Uses physical-core heuristic capped at 16 threads so CPU ONNX runs fast without starving UI. */
export function getOptimalCpuThreads(): number {
  const override = Number(process.env.CENTAUR_VOICE_CPU_THREADS);
  if (Number.isInteger(override) && override > 0) return override;
  const logical = Math.max(1, os.cpus().length);
  return Math.min(Math.max(2, Math.floor(logical / 2)), 16);
}

export async function probeVoiceGpuBackends(): Promise<VoiceGpuProbe> {
  if (cachedProbe) return cachedProbe;
  try {
    const ort = (await import('onnxruntime-node')) as {
      listSupportedBackends?: () => Array<{ name: string; bundled?: boolean }>;
    };
    const list = ort.listSupportedBackends?.() ?? [];
    const has = (name: string) => list.some((b) => b.name === name && b.bundled !== false);
    const cuda = has('cuda');
    const coreml = process.platform === 'darwin' && has('coreml');
    const dml = process.platform === 'win32' && has('dml');
    const webgpu = has('webgpu');
    cachedProbe = { cuda, coreml, dml, webgpu, any: cuda || coreml || dml || webgpu };
  } catch {
    cachedProbe = { cuda: false, coreml: false, dml: false, webgpu: false, any: false };
  }
  return cachedProbe;
}

export function formatCpuBackendLabel(threads = getOptimalCpuThreads()): string {
  const archTag = process.platform === 'darwin' && process.arch === 'arm64' ? 'Apple Silicon CPU' : 'CPU';
  return `${archTag} (${threads} threads)`;
}

export async function loadParakeetWithComputeDevice(
  modelDir: string,
  device: VoiceComputeDevice,
): Promise<{ runner: AsrCallable; backend: string }> {
  const threads = getOptimalCpuThreads();
  if (device !== 'cpu') {
    const probe = await probeVoiceGpuBackends();
    const candidates: Array<{ ep: string; label: string }> = [];
    if (probe.cuda) candidates.push({ ep: 'cuda', label: 'GPU (CUDA)' });
    if (probe.dml) candidates.push({ ep: 'dml', label: 'GPU (DirectML)' });
    if (probe.coreml) candidates.push({ ep: 'coreml', label: 'Apple Neural / CoreML' });
    if (device === 'gpu' && probe.webgpu) candidates.push({ ep: 'webgpu', label: 'GPU (WebGPU)' });
    for (const c of candidates) {
      try {
        const runner = await loadParakeetOnnxSession(
          modelDir,
          { executionProviders: [c.ep as 'cpu', 'cpu'], intraOpNumThreads: threads },
          c.ep === 'dml',
        );
        // Pay the one-time graph compile now (and prove the GPU works) instead of on the first dictation.
        if (c.ep === 'dml') await runner(new Float32Array(16_000));
        return { runner, backend: c.label };
      } catch {
        // Fall through cleanly to next GPU provider or multi-threaded CPU.
      }
    }
  }
  const runner = await loadParakeetOnnxSession(modelDir, {
    executionProviders: ['cpu'],
    intraOpNumThreads: threads,
  });
  return { runner, backend: formatCpuBackendLabel(threads) };
}

export async function loadTransformersWithComputeDevice(
  hfRepo: string,
  cacheDir: string,
  device: VoiceComputeDevice,
): Promise<{ runner: AsrCallable; backend: string }> {
  const mod = (await import('@huggingface/transformers')) as {
    env: { cacheDir: string; allowLocalModels: boolean; allowRemoteModels: boolean };
    pipeline: (task: string, model: string, opts?: Record<string, unknown>) => Promise<AsrCallable>;
  };
  mod.env.cacheDir = cacheDir;
  mod.env.allowLocalModels = true;
  mod.env.allowRemoteModels = false;

  if (device !== 'cpu') {
    const probe = await probeVoiceGpuBackends();
    const candidates: Array<{ dev: string; label: string }> = [];
    if (probe.cuda) candidates.push({ dev: 'cuda', label: 'GPU (CUDA)' });
    // DirectML is deliberately excluded: Moonshine returns garbled text and Whisper crashes on it.
    if (device === 'gpu' && probe.webgpu) candidates.push({ dev: 'webgpu', label: 'GPU (WebGPU)' });
    for (const c of candidates) {
      try {
        const runner = await mod.pipeline('automatic-speech-recognition', hfRepo, {
          dtype: 'q8',
          device: c.dev,
        });
        return { runner, backend: c.label };
      } catch {
        // Silently fall back to CPU on machines without usable GPU adapters.
      }
    }
  }
  const runner = await mod.pipeline('automatic-speech-recognition', hfRepo, {
    dtype: 'q8',
    device: 'cpu',
    session_options: { intraOpNumThreads: getOptimalCpuThreads() },
  });
  return { runner, backend: formatCpuBackendLabel() };
}

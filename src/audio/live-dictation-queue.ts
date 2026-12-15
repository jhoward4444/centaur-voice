// ============================================================
// MODULE: audio/live-dictation-queue
// Purpose: Incremental background transcription queue that slices long dictations at natural
// breath pauses while the user is still speaking, so hitting Stop pastes almost instantaneously.
// ============================================================

import type { VoiceModelId, VoiceTranscribeResult } from '../shared/voice-types.js';
import { floatToInt16, int16ToBase64 } from './audio-input-devices.js';
import { findQuietestSplitSample } from './voice-chunk-split.js';

const SAMPLE_RATE = 16_000;
const BASE_PAUSE_RMS = 0.008;
const SPEECH_RMS_THRESHOLD = 0.003;
const PAUSE_FLUSH_MS = 280;
const MIN_TAIL_SAMPLES = Math.round(SAMPLE_RATE * 0.25);

export type LiveSegmentTranscriber = (audioPcm16Base64: string, sampleRate: number) => Promise<VoiceTranscribeResult>;

interface SegmentJob {
  readonly index: number;
  readonly durationMs: number;
  promise: Promise<VoiceTranscribeResult>;
  done: boolean;
}

function frameRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i]!;
    sum += v * v;
  }
  return Math.sqrt(sum / samples.length);
}

function concatFloat32(chunks: readonly Float32Array[], total: number): Float32Array {
  const out = new Float32Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

export class LiveDictationQueue {
  private readonly minSegSamples: number;
  private readonly maxSegSamples: number;
  private readonly transcribe: LiveSegmentTranscriber;
  private pendingFrames: Float32Array[] = [];
  private pendingSamples = 0;
  private trailingSilenceMs = 0;
  private noiseFloorRms = 0.006;
  private segmentHasSpeech = false;
  private jobs: SegmentJob[] = [];
  private dispatchChain: Promise<void> = Promise.resolve();
  private nextIndex = 0;
  private cancelled = false;
  private finalized = false;

  constructor(modelId: VoiceModelId, transcribe: LiveSegmentTranscriber) {
    const isWhisper = modelId.startsWith('whisper');
    this.minSegSamples = Math.round(SAMPLE_RATE * (isWhisper ? 9 : 11));
    this.maxSegSamples = Math.round(SAMPLE_RATE * (isWhisper ? 24 : 34));
    this.transcribe = transcribe;
  }

  get dispatchedCount(): number {
    return this.jobs.length;
  }

  pushFrame(float16k: Float32Array): void {
    if (this.cancelled || this.finalized || float16k.length === 0) return;
    this.pendingFrames.push(float16k);
    this.pendingSamples += float16k.length;
    const rms = frameRms(float16k);
    const frameMs = (float16k.length / SAMPLE_RATE) * 1000;
    if (rms < this.noiseFloorRms) this.noiseFloorRms = this.noiseFloorRms * 0.75 + rms * 0.25;
    else if (rms < this.noiseFloorRms * 2.2) this.noiseFloorRms = Math.min(0.035, this.noiseFloorRms * 0.96 + rms * 0.04);
    const pauseThreshold = Math.max(BASE_PAUSE_RMS, this.noiseFloorRms * 1.9);
    if (rms >= Math.max(SPEECH_RMS_THRESHOLD, this.noiseFloorRms * 1.35)) this.segmentHasSpeech = true;
    if (rms < pauseThreshold) this.trailingSilenceMs += frameMs;
    else this.trailingSilenceMs = 0;

    if (this.pendingSamples >= this.minSegSamples && this.trailingSilenceMs >= PAUSE_FLUSH_MS) {
      if (this.segmentHasSpeech) {
        const buf = concatFloat32(this.pendingFrames, this.pendingSamples);
        this.pendingFrames = [];
        this.pendingSamples = 0;
        this.trailingSilenceMs = 0;
        this.segmentHasSpeech = false;
        this.enqueueSamples(buf);
      } else {
        this.pendingFrames = [];
        this.pendingSamples = 0;
        this.trailingSilenceMs = 0;
      }
      return;
    }

    if (this.pendingSamples >= this.maxSegSamples) {
      const full = concatFloat32(this.pendingFrames, this.pendingSamples);
      const pcm = floatToInt16(full);
      const searchStart = Math.max(this.minSegSamples, full.length - Math.round(SAMPLE_RATE * 4));
      const splitAt = findQuietestSplitSample(pcm, SAMPLE_RATE, searchStart, full.length);
      const head = full.subarray(0, splitAt);
      const tail = full.subarray(splitAt);
      this.pendingFrames = tail.length > 0 ? [new Float32Array(tail)] : [];
      this.pendingSamples = tail.length;
      this.trailingSilenceMs = 0;
      this.segmentHasSpeech = tail.length > 0 && frameRms(tail) >= SPEECH_RMS_THRESHOLD;
      if (head.length >= MIN_TAIL_SAMPLES) this.enqueueSamples(head);
    }
  }

  private enqueueSamples(samples: Float32Array): void {
    const index = this.nextIndex;
    this.nextIndex += 1;
    const durationMs = Math.round((samples.length / SAMPLE_RATE) * 1000);
    const b64 = int16ToBase64(floatToInt16(samples));

    const job: SegmentJob = {
      index,
      durationMs,
      done: false,
      promise: Promise.resolve(null as unknown as VoiceTranscribeResult),
    };

    const run = this.dispatchChain.then(async (): Promise<VoiceTranscribeResult> => {
      if (this.cancelled) throw new Error('voice-dictation-cancelled');
      try {
        return await this.transcribe(b64, SAMPLE_RATE);
      } finally {
        job.done = true;
      }
    });
    job.promise = run;
    this.dispatchChain = run.then(() => undefined, () => undefined);
    this.jobs.push(job);
  }

  async finalize(onRemaining?: (remaining: number, total: number) => void): Promise<VoiceTranscribeResult | null> {
    if (this.cancelled) return null;
    this.finalized = true;
    if (this.pendingSamples >= MIN_TAIL_SAMPLES && this.segmentHasSpeech) {
      const tail = concatFloat32(this.pendingFrames, this.pendingSamples);
      this.pendingFrames = [];
      this.pendingSamples = 0;
      this.enqueueSamples(tail);
    } else {
      this.pendingFrames = [];
      this.pendingSamples = 0;
    }

    if (this.jobs.length === 0) return null;

    const total = this.jobs.length;
    const reportRemaining = (): void => {
      const remaining = this.jobs.filter((j) => !j.done).length;
      if (remaining > 0) onRemaining?.(remaining, total);
    };
    reportRemaining();

    const settled: Array<{ index: number; ok: VoiceTranscribeResult; durationMs: number }> = [];
    for (const job of this.jobs) {
      const ok = await job.promise;
      if (this.cancelled) return null;
      settled.push({ index: job.index, ok, durationMs: job.durationMs });
      reportRemaining();
    }

    settled.sort((a, b) => a.index - b.index);
    const texts: string[] = [];
    const rawTexts: string[] = [];
    let totalDurationMs = 0;
    let totalInferenceMs = 0;
    let last = settled[settled.length - 1]!.ok;
    for (const item of settled) {
      if (item.ok.text?.trim()) texts.push(item.ok.text.trim());
      if (item.ok.rawText?.trim()) rawTexts.push(item.ok.rawText.trim());
      totalDurationMs += item.ok.durationMs || item.durationMs;
      totalInferenceMs += item.ok.inferenceMs || 1;
      last = item.ok;
    }
    return {
      text: texts.join(' ').trim(),
      rawText: rawTexts.join(' ').trim(),
      durationMs: totalDurationMs,
      inferenceMs: Math.max(1, totalInferenceMs),
      modelId: last.modelId,
      mode: last.mode,
      activeBackend: last.activeBackend,
    };
  }

  cancel(): void {
    this.cancelled = true;
    this.pendingFrames = [];
    this.pendingSamples = 0;
  }
}

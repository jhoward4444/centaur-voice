// ============================================================
// MODULE: audio/live-dictation-queue
// Purpose: Transcribes long dictations in the background while the user is still speaking, so
// Stop only has to process the last few seconds regardless of total length.
// ============================================================
// Why sentence-aligned commits: ASR models end every clip as if it were a finished sentence, so
// cutting at a breath pause inserts false periods and capitals mid-thought. Instead we transcribe
// everything since the last commit, keep only text up to the last sentence the model finished
// *inside* that audio, and carry the unfinished remainder (audio, not text) into the next pass.

import type { VoiceTextSegment, VoiceTranscribeResult } from '../shared/voice-types.js';
import { floatToInt16, int16ToBase64 } from './audio-input-devices.js';
import { findQuietestSplitSample } from './voice-chunk-split.js';

const SAMPLE_RATE = 16_000;
const sec = (s: number): number => Math.round(SAMPLE_RATE * s);

const BASE_PAUSE_RMS = 0.008;
/** Models with word/segment timestamps: a pause only triggers a pass; the cut lands on a sentence end. */
const MIN_PASS_SAMPLES = sec(12);
const PASS_PAUSE_MS = 280;
/** Models without timestamps must cut at the pause itself, so require a longer, deliberate one. */
const MIN_BLIND_PASS_SAMPLES = sec(15);
const BLIND_PAUSE_MS = 700;
/** Whisper and the fixed GPU input see at most 30s at once; pass + context must stay below that. */
const MAX_PASS_SAMPLES = sec(24);
/** Already-committed audio replayed before a pass so its first words are heard in context. */
const CONTEXT_SAMPLES = sec(3);
const CLEAR_GAP_MS = 400;
/** One 80ms encoder frame. */
const TIMING_SLACK_MS = 80;
const RETRY_AFTER_SAMPLES = sec(5);
const SILENCE_CARRY_SAMPLES = sec(2);
const MIN_TAIL_SAMPLES = sec(0.2);
/** An empty answer for audio louder than this is a model failure, not silence. */
const AUDIBLE_RMS = 0.01;
const SECOND_TRY_SAMPLES = sec(12);
const SKIPPED_ENDING_SAMPLES = sec(3);

const SENTENCE_END_RE = /[.?!]["'”’)\]]*$/;
const ABBREVIATION_RE = /(?:^|\s)(?:mr|mrs|ms|dr|st|vs|etc|e\.g|i\.e|no|[a-z])\.$/i;
const LOWERCASE_CONTINUATION_RE =
  /^(?:The|A|An|And|But|Or|So|To|Of|In|On|At|For|With|From|That|This|It|We|You|They|He|She|If|When|Which|Because|Is|Are|Was)\b/;

export type LiveSegmentTranscriber = (audioPcm16Base64: string, sampleRate: number) => Promise<VoiceTranscribeResult>;

function rmsOf(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) sum += samples[i]! * samples[i]!;
  return Math.sqrt(sum / samples.length);
}

const bareWord = (word: string): string => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Parakeet reports words; Whisper reports phrases, which may straddle a cut and so cannot be de-duplicated. */
function isWordLevel(segments: readonly VoiceTextSegment[]): boolean {
  return segments.length > 0 && segments.every((s) => !/\s/.test(s.text.trim()));
}

function isAudible(samples: Float32Array): boolean {
  const window = sec(0.3);
  for (let i = 0; i < samples.length; i += window) {
    if (rmsOf(samples.subarray(i, i + window)) >= AUDIBLE_RMS) return true;
  }
  return false;
}

function endsSentence(text: string): boolean {
  const trimmed = text.trim();
  return SENTENCE_END_RE.test(trimmed) && !ABBREVIATION_RE.test(trimmed);
}

/**
 * Index of the last sentence end that is followed by more speech, or -1.
 * Prefers one with an audible pause after it so the cut cannot clip the next word.
 */
export function findLastInternalSentenceEnd(segments: readonly VoiceTextSegment[]): number {
  let fallback = -1;
  for (let i = segments.length - 2; i >= 0; i -= 1) {
    if (!endsSentence(segments[i]!.text)) continue;
    if (segments[i + 1]!.startMs - segments[i]!.endMs >= CLEAR_GAP_MS) return i;
    if (fallback < 0) fallback = i;
  }
  return fallback;
}

/** Index before the widest silence in the second half; used only when nobody finishes a sentence. */
function findWidestGap(segments: readonly VoiceTextSegment[]): number {
  let best = -1;
  let bestGap = -1;
  for (let i = Math.floor(segments.length / 2); i < segments.length - 1; i += 1) {
    const gap = segments[i + 1]!.startMs - segments[i]!.endMs;
    if (gap >= bestGap) {
      bestGap = gap;
      best = i;
    }
  }
  return best;
}

/** Joins raw pieces so capitals match whether the previous piece actually ended a sentence. */
export function joinTranscriptPieces(pieces: readonly string[]): string {
  let out = '';
  for (const piece of pieces) {
    const text = piece.trim();
    if (!text) continue;
    if (!out) {
      out = text;
      continue;
    }
    let first = text[0]!;
    if (SENTENCE_END_RE.test(out)) first = first.toUpperCase();
    else if (LOWERCASE_CONTINUATION_RE.test(text)) first = first.toLowerCase();
    out += ` ${first}${text.slice(1)}`;
  }
  return out;
}

export class LiveDictationQueue {
  private readonly transcribe: LiveSegmentTranscriber;
  private readonly finish: (rawText: string) => string;
  private frames: Float32Array[] = [];
  private pendingSamples = 0;
  private context = new Float32Array(0);
  private totalSamples = 0;
  private nextPassAt = MIN_PASS_SAMPLES;
  private trailingSilenceMs = 0;
  private noiseFloorRms = 0.006;
  private pieces: string[] = [];
  private inferenceMs = 0;
  private last: VoiceTranscribeResult | null = null;
  /** null until the first result reveals whether this model reports timestamps. */
  private hasTimestamps: boolean | null = null;
  private inFlight: Promise<void> | null = null;
  private cancelled = false;
  private finalized = false;

  /** `finish` runs exactly once, on the complete raw transcript (cleanup, vocabulary, formatting). */
  constructor(transcribe: LiveSegmentTranscriber, finish: (rawText: string) => string) {
    this.transcribe = transcribe;
    this.finish = finish;
  }

  pushFrame(float16k: Float32Array): void {
    if (this.cancelled || this.finalized || float16k.length === 0) return;
    this.append(float16k);
    const rms = rmsOf(float16k);
    if (rms < this.noiseFloorRms) this.noiseFloorRms = this.noiseFloorRms * 0.75 + rms * 0.25;
    else if (rms < this.noiseFloorRms * 2.2) this.noiseFloorRms = Math.min(0.035, this.noiseFloorRms * 0.96 + rms * 0.04);
    if (rms < Math.max(BASE_PAUSE_RMS, this.noiseFloorRms * 1.9)) {
      this.trailingSilenceMs += (float16k.length / SAMPLE_RATE) * 1000;
    } else {
      this.trailingSilenceMs = 0;
    }

    if (this.inFlight) return;
    const blind = this.hasTimestamps === false;
    const minSamples = blind ? Math.max(this.nextPassAt, MIN_BLIND_PASS_SAMPLES) : this.nextPassAt;
    const pauseMs = blind ? BLIND_PAUSE_MS : PASS_PAUSE_MS;
    const atPause = this.pendingSamples >= minSamples && this.trailingSilenceMs >= pauseMs;
    const atLimit = this.pendingSamples >= Math.max(MAX_PASS_SAMPLES, this.nextPassAt);
    if (!atPause && !atLimit) return;

    // A failed background pass keeps its audio; it is retried on the next pass or at Stop.
    this.inFlight = this.runPass(atPause && blind)
      .catch(() => {
        this.nextPassAt = this.pendingSamples + RETRY_AFTER_SAMPLES;
      })
      .finally(() => {
        this.inFlight = null;
      });
  }

  private append(samples: Float32Array): void {
    this.frames.push(samples);
    this.pendingSamples += samples.length;
    this.totalSamples += samples.length;
  }

  private pendingAudio(): Float32Array {
    if (this.frames.length !== 1) {
      const merged = new Float32Array(this.pendingSamples);
      let offset = 0;
      for (const frame of this.frames) {
        merged.set(frame, offset);
        offset += frame.length;
      }
      this.frames = [merged];
    }
    return this.frames[0]!;
  }

  /** Drops committed audio from the front. Frames that arrived during inference are preserved. */
  private commit(text: string, consumedSamples: number, keepContext = false): void {
    if (text.trim()) this.pieces.push(text.trim());
    // Always advance, so a zero-length cut can never stall the drain loop in finalize().
    const consumed = Math.max(consumedSamples, MIN_TAIL_SAMPLES);
    const pending = this.pendingAudio();
    this.context = keepContext ? pending.slice(Math.max(0, consumed - CONTEXT_SAMPLES), consumed) : new Float32Array(0);
    const rest = pending.slice(consumed);
    this.frames = rest.length > 0 ? [rest] : [];
    this.pendingSamples = rest.length;
    this.nextPassAt = MIN_PASS_SAMPLES;
  }

  private async infer(audio: Float32Array): Promise<VoiceTranscribeResult> {
    const context = this.context;
    const clip = new Float32Array(context.length + audio.length);
    clip.set(context);
    clip.set(audio, context.length);
    let result = await this.transcribe(int16ToBase64(floatToInt16(clip)), SAMPLE_RATE);
    if (this.cancelled) throw new Error('voice-dictation-cancelled');
    if (context.length > 0 && result.segments) {
      // Keep words that start after the cut. Timings wobble by a frame between passes, so allow that
      // much slack and then drop the last committed word if it slipped through.
      const offsetMs = (context.length / SAMPLE_RATE) * 1000;
      const segments = result.segments
        .map((s) => ({ text: s.text, startMs: s.startMs - offsetMs, endMs: s.endMs - offsetMs }))
        .filter((s) => s.startMs >= -TIMING_SLACK_MS);
      const previousWord = this.pieces[this.pieces.length - 1]?.split(/\s+/).pop() ?? '';
      if (segments[0] && segments[0].startMs < TIMING_SLACK_MS && bareWord(segments[0].text) === bareWord(previousWord)) {
        segments.shift();
      }
      result = { ...result, segments, rawText: segments.map((s) => s.text).join(' ') };
    }
    this.last = result;
    this.inferenceMs += result.inferenceMs || 0;
    if (result.rawText.trim()) this.hasTimestamps = Boolean(result.segments?.length);
    return result;
  }

  private quietestCut(audio: Float32Array, from: number, to: number): number {
    const lo = Math.max(0, Math.min(from, audio.length));
    const hi = Math.max(lo, Math.min(to, audio.length));
    if (hi - lo < sec(0.08)) return Math.round((lo + hi) / 2);
    return Math.min(audio.length, lo + findQuietestSplitSample(floatToInt16(audio.slice(lo, hi)), SAMPLE_RATE, 0, hi - lo));
  }

  private async runPass(endsAtPause: boolean): Promise<void> {
    const pending = this.pendingAudio();
    const full = pending.length >= MAX_PASS_SAMPLES;
    let audio = pending.slice(0, Math.min(pending.length, MAX_PASS_SAMPLES));
    if (this.hasTimestamps === false && full && !endsAtPause) {
      audio = audio.slice(0, this.quietestCut(audio, audio.length - sec(8), audio.length));
    }

    const result = await this.infer(audio);
    const segments = result.segments ?? [];

    if (!result.rawText.trim()) {
      if (!isAudible(audio)) {
        this.commit('', Math.max(0, audio.length - SILENCE_CARRY_SAMPLES));
      } else if (full) {
        await this.secondTry(audio);
      } else {
        this.nextPassAt = this.pendingSamples + RETRY_AFTER_SAMPLES;
      }
      return;
    }
    if (segments.length === 0) {
      // First pass of a timestamp-less model may have been triggered by a short breath: re-listen later.
      if (endsAtPause || full) this.commit(result.rawText, audio.length);
      return;
    }

    let cutAfter = findLastInternalSentenceEnd(segments);
    if (cutAfter < 0 && full) cutAfter = findWidestGap(segments);
    if (cutAfter < 0) {
      if (full) this.commit(result.rawText, audio.length);
      else this.nextPassAt = this.pendingSamples + RETRY_AFTER_SAMPLES;
      return;
    }
    const from = Math.round((segments[cutAfter]!.endMs / 1000) * SAMPLE_RATE);
    const to = Math.round((segments[cutAfter + 1]!.startMs / 1000) * SAMPLE_RATE);
    this.commit(
      segments.slice(0, cutAfter + 1).map((s) => s.text.trim()).join(' '),
      this.quietestCut(audio, from, to),
      isWordLevel(segments),
    );
  }

  /** The model returned nothing for audible sound: ask again about a shorter stretch before letting go of it. */
  private async secondTry(audio: Float32Array): Promise<void> {
    const limit = Math.min(SECOND_TRY_SAMPLES, Math.round(audio.length * 0.7));
    const cut = this.quietestCut(audio, Math.round(limit * 0.7), limit);
    this.context = new Float32Array(0);
    const result = await this.infer(audio.slice(0, cut));
    this.commit(result.rawText, cut);
  }

  /** Transcribes the uncommitted remainder, including any ending the model skipped over. */
  private async drainTail(): Promise<void> {
    while (this.pendingSamples >= MIN_TAIL_SAMPLES) {
      const tail = this.pendingAudio();
      const result = await this.infer(tail);
      if (!result.rawText.trim() && isAudible(tail) && tail.length > SKIPPED_ENDING_SAMPLES) {
        await this.secondTry(tail);
        continue;
      }
      const lastEnd = result.segments?.[result.segments.length - 1]?.endMs;
      const covered = lastEnd === undefined ? tail.length : Math.round((lastEnd / 1000) * SAMPLE_RATE);
      const skipped = tail.length - covered >= SKIPPED_ENDING_SAMPLES && isAudible(tail.subarray(covered + sec(1)));
      this.commit(result.rawText, skipped ? covered : tail.length);
      if (!result.rawText.trim()) return;
    }
  }

  /** Transcribes whatever is left and returns the finished text, or null if there was no audio. */
  async finalize(): Promise<VoiceTranscribeResult | null> {
    if (this.cancelled) return null;
    this.finalized = true;
    await this.inFlight;
    while (!this.cancelled && this.pendingSamples > MAX_PASS_SAMPLES) await this.runPass(false);
    if (this.cancelled) return null;

    await this.drainTail();
    if (this.cancelled) return null;
    if (!this.last) return null;

    const rawText = joinTranscriptPieces(this.pieces);
    return {
      rawText,
      text: rawText ? this.finish(rawText) : '',
      durationMs: Math.round((this.totalSamples / SAMPLE_RATE) * 1000),
      inferenceMs: Math.max(1, this.inferenceMs),
      modelId: this.last.modelId,
      mode: this.last.mode,
      activeBackend: this.last.activeBackend,
    };
  }

  /** Runs a complete, already-recorded clip through the same path (used by Retry). */
  async transcribeAll(samples: Float32Array): Promise<VoiceTranscribeResult | null> {
    this.append(samples);
    return this.finalize();
  }

  cancel(): void {
    this.cancelled = true;
    this.frames = [];
    this.pendingSamples = 0;
  }
}

// ============================================================
// MODULE: engine/parakeet-onnx
// Purpose: ONNX Runtime encoder + fused/split TDT & CTC greedy decoder for local Parakeet TDT
// 0.6B v2/v3 INT8 weights (`nemo128.onnx`, `encoder*.onnx`, `decoder_joint*.onnx` or split).
// ============================================================
// Why fused `decoder_joint` + `nemo128.onnx` support: `istupakov/parakeet-tdt-0.6b-v2/v3-onnx`
// packages NeMo's mel extractor (`nemo128.onnx`) and a fused `decoder_joint-model.int8.onnx`;
// running both natively in ONNX eliminates JS STFT overhead and fixes blank-frame TDT decoding.

import fs from 'node:fs';
import path from 'node:path';
import type { VoiceTextSegment } from '../shared/voice-types.js';
import type { AsrCallable } from './voice-engine.js';
import { extractLogMelFeatures } from './parakeet-mel.js';

export { extractLogMelFeatures };

/** `<unk>` stands for a letter the model cannot spell (e.g. the "ç" in Provençal); it must never reach the user. */
const SKIPPED_TOKENS = new Set(['<blk>', '<blank>', '<pad>', '<unk>', '']);
const MAX_TOKENS_PER_STEP = 10;

export function loadVocab(modelDir: string, files: string[]): { vocab: string[]; blankId: number } {
  const vocabPath = files.find((f) => /vocab.*\.txt$/i.test(f) || /tokens\.txt$/i.test(f));
  if (!vocabPath) return { vocab: [], blankId: 0 };
  const rawLines = fs.readFileSync(path.join(modelDir, vocabPath), 'utf8').split(/\r?\n/).filter((l) => l.length > 0);
  const vocab: string[] = [];
  for (const line of rawLines) {
    const m = line.match(/^(.+)\s+(\d+)$/);
    if (m) vocab[Number(m[2])] = m[1]!; else vocab.push(line);
  }
  // v3's vocabulary also has an unrelated <pad> near the start, so look for the real blank by name first.
  let blankIdx = vocab.findIndex((t) => t === '<blk>' || t === '<blank>');
  if (blankIdx < 0) blankIdx = vocab.findIndex((t) => t !== '<unk>' && SKIPPED_TOKENS.has(t ?? ''));
  return { vocab, blankId: blankIdx >= 0 ? blankIdx : Math.max(0, vocab.length - 1) };
}

function decodeCtcLogits(data: ArrayLike<number>, dims: readonly number[], vocab: string[], blankId: number): string {
  const d1 = dims[1] ?? 1; const d2 = dims[2] ?? vocab.length;
  const vocabFirst = d1 === vocab.length && d2 !== vocab.length;
  const frames = vocabFirst ? d2 : d1; const classes = vocabFirst ? d1 : d2;
  const words: string[] = []; let prev = -1;
  for (let t = 0; t < frames; t += 1) {
    let best = 0; let bestScore = -Infinity;
    for (let v = 0; v < classes; v += 1) {
      const score = Number(data[vocabFirst ? v * frames + t : t * classes + v] ?? -Infinity);
      if (score > bestScore) { bestScore = score; best = v; }
    }
    if (best !== blankId && best !== prev) { const tok = vocab[best] ?? ''; if (!SKIPPED_TOKENS.has(tok)) words.push(tok); }
    prev = best;
  }
  return words.join('').replace(/▁/g, ' ').replace(/\s+/g, ' ').trim();
}

function argmaxRange(data: ArrayLike<number>, start: number, len: number): number {
  let best = 0; let bestScore = -Infinity;
  for (let i = 0; i < len; i += 1) { const s = Number(data[start + i] ?? -Infinity); if (s > bestScore) { bestScore = s; best = i; } }
  return best;
}

function joinTokens(tokens: readonly string[]): string {
  return tokens.join('').replace(/▁/g, ' ').replace(/\s+/g, ' ').trim();
}

const ENCODER_FRAME_MS = 80;
/** 30s of 10ms mel frames; live passes are capped at 28s so they always fit. */
const FIXED_MEL_FRAMES = 3_000;

/** Zero-pads [1, bins, frames] features. The true length is passed separately, so output is unaffected. */
function padFeatures(data: Float32Array, bins: number, frames: number, target: number): Float32Array {
  const out = new Float32Array(bins * target);
  for (let b = 0; b < bins; b += 1) out.set(data.subarray(b * frames, (b + 1) * frames), b * target);
  return out;
}

function tokensToWords(tokens: readonly string[], frames: readonly number[]): VoiceTextSegment[] {
  const words: VoiceTextSegment[] = [];
  tokens.forEach((token, i) => {
    const atMs = frames[i]! * ENCODER_FRAME_MS;
    const current = words[words.length - 1];
    if (!current || token.startsWith('▁')) {
      words.push({ text: token.replace(/▁/g, ''), startMs: atMs, endMs: atMs });
    } else {
      current.text += token;
      current.endMs = atMs;
    }
  });
  return words.filter((w) => w.text.length > 0);
}

/** Loads `onnxruntime-node` Parakeet TDT/CTC sessions with optional `nemo128.onnx` preprocessor. */
export async function loadParakeetOnnxSession(
  modelDir: string,
  sessionOptions?: import('onnxruntime-node').InferenceSession.SessionOptions,
  /** DirectML recompiles the graph (~450ms) for every new input length, so give it only one. */
  fixedInputLength = false,
): Promise<AsrCallable> {
  const ort = await import('onnxruntime-node');
  const files = fs.readdirSync(modelDir);
  const preprocFile = files.find((f) => /^nemo\d+\.onnx$/i.test(f));
  const encFile = files.find((f) => /encoder.*int8.*\.onnx$/i.test(f) || /encoder.*\.onnx$/i.test(f))
    ?? files.find((f) => /\.onnx$/i.test(f) && !/decoder|joiner|^nemo\d+/i.test(f));
  if (!encFile) throw new Error(`No ONNX encoder weights found in ${modelDir}`);
  const decJointFile = files.find((f) => /decoder_joint.*int8.*\.onnx$/i.test(f) || /decoder_joint.*\.onnx$/i.test(f));
  const decFile = decJointFile ? undefined : files.find((f) => /decoder.*int8.*\.onnx$/i.test(f) || /decoder.*\.onnx$/i.test(f));
  const joinFile = decJointFile ? undefined : files.find((f) => /joiner.*int8.*\.onnx$/i.test(f) || /joiner.*\.onnx$/i.test(f));

  const cpuOpts: import('onnxruntime-node').InferenceSession.SessionOptions = {
    executionProviders: ['cpu'],
    intraOpNumThreads: sessionOptions?.intraOpNumThreads,
  };
  const preproc = preprocFile ? await ort.InferenceSession.create(path.join(modelDir, preprocFile), cpuOpts) : null;
  const encoder = await ort.InferenceSession.create(path.join(modelDir, encFile), sessionOptions);
  const decJoint = decJointFile ? await ort.InferenceSession.create(path.join(modelDir, decJointFile), cpuOpts) : null;
  const decoder = decFile ? await ort.InferenceSession.create(path.join(modelDir, decFile), cpuOpts) : null;
  const joiner = joinFile ? await ort.InferenceSession.create(path.join(modelDir, joinFile), cpuOpts) : null;
  const { vocab, blankId } = loadVocab(modelDir, files);
  let melBins = 128;
  try {
    const cfg = files.find((f) => /config\.json$/i.test(f));
    if (cfg) {
      const parsed = JSON.parse(fs.readFileSync(path.join(modelDir, cfg), 'utf8')) as { num_mel_bins?: number; features_size?: number };
      melBins = parsed.num_mel_bins ?? parsed.features_size ?? 128;
    }
  } catch { /* default 128 */ }

  const fn: AsrCallable & { dispose?: () => Promise<void> } = async (audio) => {
    let featTensor: import('onnxruntime-node').Tensor;
    let lenTensor: import('onnxruntime-node').Tensor;
    if (preproc) {
      const pOut = await preproc.run({
        [preproc.inputNames[0] ?? 'waveforms']: new ort.Tensor('float32', audio, [1, audio.length]),
        [preproc.inputNames[1] ?? 'waveforms_lens']: new ort.Tensor('int64', BigInt64Array.from([BigInt(audio.length)]), [1]),
      });
      const vals = Object.values(pOut);
      featTensor = pOut.features ?? vals[0]!;
      lenTensor = pOut.features_lens ?? vals[1]!;
    } else {
      const mel = extractLogMelFeatures(audio, melBins);
      featTensor = new ort.Tensor('float32', mel.features, [1, mel.melBins, mel.frames]);
      lenTensor = new ort.Tensor('int64', BigInt64Array.from([BigInt(mel.frames)]), [1]);
    }

    const [, bins = melBins, frames = 0] = featTensor.dims;
    if (fixedInputLength && frames < FIXED_MEL_FRAMES) {
      const padded = padFeatures(featTensor.data as Float32Array, bins, frames, FIXED_MEL_FRAMES);
      featTensor = new ort.Tensor('float32', padded, [1, bins, FIXED_MEL_FRAMES]);
    }

    const feeds: Record<string, import('onnxruntime-node').Tensor> = {
      [encoder.inputNames[0] ?? 'audio_signal']: featTensor,
    };
    if (encoder.inputNames[1]) feeds[encoder.inputNames[1]] = lenTensor;
    const encRes = await encoder.run(feeds);
    const encVals = Object.values(encRes);
    const encOut = encRes.outputs ?? encVals[0];
    if (!encOut || !vocab.length) return { text: '' };
    if (!decJoint && (!decoder || !joiner)) {
      return { text: decodeCtcLogits(encOut.data as ArrayLike<number>, encOut.dims as number[], vocab, blankId) };
    }

    const dims = encOut.dims as number[];
    const encData = encOut.data as Float32Array;
    const encDim = dims[1] ?? 1024;
    const encFrames = dims[2] ?? 1;
    const encLenTensor = encRes.encoded_lengths ?? encVals[1];
    const validFrames = encLenTensor ? Math.min(encFrames, Number((encLenTensor.data as BigInt64Array | Int32Array)[0] ?? encFrames)) : encFrames;

    let s1: import('onnxruntime-node').Tensor = new ort.Tensor('float32', new Float32Array(2 * 1 * 640), [2, 1, 640]);
    let s2: import('onnxruntime-node').Tensor = new ort.Tensor('float32', new Float32Array(2 * 1 * 640), [2, 1, 640]);
    const targetLenTensor = new ort.Tensor('int32', Int32Array.from([1]), [1]);
    const frameVec = new Float32Array(encDim);
    let lastTok = blankId;
    let cachedDecOut: import('onnxruntime-node').Tensor | null = null;
    let cachedNextS1: import('onnxruntime-node').Tensor | null = null;
    let cachedNextS2: import('onnxruntime-node').Tensor | null = null;
    const tokens: string[] = [];
    const tokenFrames: number[] = [];

    for (let t = 0, emitted = 0; t < validFrames; ) {
      for (let d = 0; d < encDim; d += 1) frameVec[d] = encData[d * encFrames + t] ?? 0;
      const encFrameTensor = new ort.Tensor('float32', frameVec, [1, encDim, 1]);
      let logits: ArrayLike<number>;
      let nextS1: import('onnxruntime-node').Tensor | null = null;
      let nextS2: import('onnxruntime-node').Tensor | null = null;

      if (decJoint) {
        const res = await decJoint.run({
          encoder_outputs: encFrameTensor,
          targets: new ort.Tensor('int32', Int32Array.from([lastTok]), [1, 1]),
          target_length: targetLenTensor,
          input_states_1: s1,
          input_states_2: s2,
        });
        const rVals = Object.values(res);
        logits = (res.outputs ?? rVals[0]!).data as ArrayLike<number>;
        nextS1 = res.output_states_1 ?? rVals[1] ?? null;
        nextS2 = res.output_states_2 ?? rVals[2] ?? null;
      } else {
        if (!cachedDecOut) {
          const decIn: Record<string, import('onnxruntime-node').Tensor> = {
            [decoder!.inputNames[0] ?? 'targets']: new ort.Tensor('int32', Int32Array.from([lastTok]), [1, 1]),
            [decoder!.inputNames[1] ?? 'target_length']: targetLenTensor,
          };
          if (decoder!.inputNames[2]) decIn[decoder!.inputNames[2]] = s1;
          if (decoder!.inputNames[3]) decIn[decoder!.inputNames[3]] = s2;
          const dVals = Object.values(await decoder!.run(decIn));
          cachedDecOut = dVals[0]!;
          cachedNextS1 = dVals[1] ?? null;
          cachedNextS2 = dVals[2] ?? null;
        }
        const jOut = Object.values(await joiner!.run({
          [joiner!.inputNames[0] ?? 'encoder_outputs']: encFrameTensor,
          [joiner!.inputNames[1] ?? 'decoder_outputs']: cachedDecOut,
        }))[0]!;
        logits = jOut.data as ArrayLike<number>;
        nextS1 = cachedNextS1;
        nextS2 = cachedNextS2;
      }

      const tokId = argmaxRange(logits, 0, Math.min(vocab.length, logits.length));
      // TDT models also predict how far to jump. Plain RNN-T (Parakeet Unified) stays on a frame until it says blank.
      const dur = logits.length > vocab.length ? argmaxRange(logits, vocab.length, logits.length - vocab.length) : 0;
      if (tokId !== blankId) {
        const tok = vocab[tokId] ?? '';
        if (!SKIPPED_TOKENS.has(tok)) { tokens.push(tok); tokenFrames.push(t); }
        lastTok = tokId;
        if (nextS1) s1 = nextS1;
        if (nextS2) s2 = nextS2;
        cachedDecOut = null;
      }
      if (dur > 0) { t += dur; emitted = 0; }
      else if (tokId === blankId) { t += 1; emitted = 0; }
      else if (++emitted >= MAX_TOKENS_PER_STEP) { t += 1; emitted = 0; }
    }
    return { text: joinTokens(tokens), segments: tokensToWords(tokens, tokenFrames) };
  };

  fn.dispose = async () => {
    await Promise.all([preproc?.release?.(), encoder.release?.(), decJoint?.release?.(), decoder?.release?.(), joiner?.release?.()]);
  };
  return fn;
}

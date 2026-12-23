// ============================================================
// MODULE: scripts/bench-accuracy
// Purpose: Repeatable speech accuracy check through the app's real engine and live queue.
// Usage: npm run bench:accuracy -- [--models=id,id] [--clips=24] [--device=auto|cpu|gpu] [--models-dir=path] [--speech-dir=path] [--dump=path]
// `--speech-dir` uses your own `0.pcm` (16 kHz mono PCM16) + `0.txt` pairs; `--dump` saves each model's text for comparison.
// Needs ffmpeg on PATH. Downloads public test speech (distil-whisper/meanwhile) into out/bench.
// ============================================================

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LiveDictationQueue } from '../src/audio/live-dictation-queue.js';
import { disposeCachedVoiceModel, transcribeVoiceAudio } from '../src/engine/voice-engine.js';
import { configureVoiceModelsPaths, downloadVoiceModelWithProgress, findVoiceModelDir } from '../src/engine/voice-models.js';
import { postprocessVoiceTranscript } from '../src/engine/voice-postprocess.js';
import type { VoiceComputeDevice } from '../src/shared/voice-types.js';

// Defaults are gentle so a run does not starve the machine it is on.
os.setPriority(os.constants.priority.PRIORITY_LOW);
process.env.CENTAUR_VOICE_CPU_THREADS ??= '4';

const RATE = 16_000;
const FRAME = 683;
// npm on Windows mangles options whose path has a space; ignoring those once ran this against the wrong models.
for (const a of process.argv.slice(2)) {
  if (!/^--(models|clips|device|models-dir|speech-dir|dump)=/.test(a)) {
    throw new Error(`Unknown option ${a}. For paths with spaces run: node out/bench-accuracy.mjs <options>`);
  }
}
const arg = (name: string, fallback: string): string =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;

const dataDir = path.resolve(arg('speech-dir', 'out/bench'));
const dumpDir = arg('dump', '');
const clipCount = Number(arg('clips', '24'));
const device = arg('device', 'auto') as VoiceComputeDevice;
const modelsDir = arg('models-dir', '');
if (modelsDir) configureVoiceModelsPaths({ modelsDir });

interface Clip { text: string; audio: Float32Array }

function readPcm(file: string): Float32Array {
  const buf = fs.readFileSync(file);
  return Float32Array.from({ length: buf.length >> 1 }, (_, i) => buf.readInt16LE(i * 2) / 32768);
}

async function loadClips(): Promise<Clip[]> {
  fs.mkdirSync(dataDir, { recursive: true });
  const url = `https://datasets-server.huggingface.co/rows?dataset=distil-whisper%2Fmeanwhile&config=default&split=test&offset=0&length=${clipCount}`;
  const missing = Array.from({ length: clipCount }, (_, i) => i).some((i) => !fs.existsSync(path.join(dataDir, `${i}.pcm`)));
  if (missing) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Test speech download failed (${res.status})`);
    const { rows } = (await res.json()) as { rows: Array<{ row: { text: string; audio: Array<{ src: string }> } }> };
    for (const [i, { row }] of rows.entries()) {
      const source = path.join(dataDir, `${i}.src`);
      const audio = await fetch(row.audio[0]!.src);
      if (!audio.ok) throw new Error(`Clip ${i} download failed (${audio.status})`);
      fs.writeFileSync(source, Buffer.from(await audio.arrayBuffer()));
      fs.writeFileSync(path.join(dataDir, `${i}.txt`), row.text);
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', source, '-ar', String(RATE), '-ac', '1', '-f', 's16le', path.join(dataDir, `${i}.pcm`)]);
    }
  }
  return Array.from({ length: clipCount }, (_, i) => ({
    text: fs.readFileSync(path.join(dataDir, `${i}.txt`), 'utf8'),
    audio: readPcm(path.join(dataDir, `${i}.pcm`)),
  }));
}

function words(text: string): Array<{ word: string; ends: boolean }> {
  return text
    .replace(/[-–—]/g, ' ')
    .split(/\s+/)
    .map((w) => ({ word: w.toLowerCase().replace(/[^a-z0-9']/g, ''), ends: /[.?!]["')]*$/.test(w) }))
    .filter((w) => w.word);
}

/** Word errors plus sentence ends the reference does not have, via Levenshtein alignment. */
function score(reference: string, hypothesis: string) {
  const ref = words(reference);
  const hyp = words(hypothesis);
  const d = Array.from({ length: ref.length + 1 }, (_, i) => Int32Array.from({ length: hyp.length + 1 }, (_v, j) => (i ? (j ? 0 : i) : j)));
  const same = (i: number, j: number): number => (ref[i - 1]!.word === hyp[j - 1]!.word ? 0 : 1);
  for (let i = 1; i <= ref.length; i += 1) {
    for (let j = 1; j <= hyp.length; j += 1) {
      d[i]![j] = Math.min(d[i - 1]![j - 1]! + same(i, j), d[i - 1]![j]! + 1, d[i]![j - 1]! + 1);
    }
  }
  let i = ref.length;
  let j = hyp.length;
  let falseStops = 0;
  while (i > 0 && j > 0) {
    if (d[i]![j] === d[i - 1]![j - 1]! + same(i, j)) {
      if (hyp[j - 1]!.ends && !ref[i - 1]!.ends) falseStops += 1;
      i -= 1;
      j -= 1;
    } else if (d[i]![j] === d[i - 1]![j]! + 1) i -= 1;
    else {
      if (hyp[j - 1]!.ends) falseStops += 1;
      j -= 1;
    }
  }
  return { errors: d[ref.length]![hyp.length]!, words: ref.length, falseStops };
}

async function dictate(audio: Float32Array, modelId: string) {
  let pending: Promise<unknown> = Promise.resolve();
  let slowestPassMs = 0;
  let backend = '';
  const queue = new LiveDictationQueue(
    (audioPcm16Base64, sampleRate) => {
      const started = performance.now();
      const run = transcribeVoiceAudio({ audioPcm16Base64, sampleRate, modelId, mode: 'raw', computeDevice: device });
      pending = run.then(
        (r) => { slowestPassMs = Math.max(slowestPassMs, performance.now() - started); backend = r.activeBackend; },
        () => undefined,
      );
      return run;
    },
    (raw) => postprocessVoiceTranscript(raw, 'clean'),
  );
  for (let i = 0; i < audio.length; i += FRAME) {
    queue.pushFrame(audio.slice(i, i + FRAME));
    await pending;
    await new Promise((resolve) => setImmediate(resolve));
  }
  const stopped = performance.now();
  const result = await queue.finalize();
  return { text: result?.text ?? '', stopMs: performance.now() - stopped, slowestPassMs, backend };
}

const clips = await loadClips();
const longAudio = new Float32Array(clips.reduce((n, c) => n + c.audio.length, 0));
clips.reduce((offset, c) => { longAudio.set(c.audio, offset); return offset + c.audio.length; }, 0);
const longText = clips.map((c) => c.text).join(' ');

for (const modelId of arg('models', 'parakeet-tdt-0.6b-int8').split(',')) {
  try {
    if (!findVoiceModelDir(modelId)) {
      if (!modelsDir) throw new Error('Not installed. Pass --models-dir to download it somewhere other than the real app folder.');
      await downloadVoiceModelWithProgress(modelId);
    }
    await dictate(clips[0]!.audio.slice(0, RATE * 5), modelId);
    const total = { errors: 0, words: 0, falseStops: 0 };
    const stops: number[] = [];
    const texts: string[] = [];
    let slowest = 0;
    for (const clip of clips) {
      const run = await dictate(clip.audio, modelId);
      const s = score(clip.text, run.text);
      texts.push(run.text);
      total.errors += s.errors;
      total.words += s.words;
      total.falseStops += s.falseStops;
      stops.push(run.stopMs);
      slowest = Math.max(slowest, run.slowestPassMs);
    }
    if (dumpDir) {
      fs.mkdirSync(dumpDir, { recursive: true });
      fs.writeFileSync(path.join(dumpDir, `${modelId.replace(/[^\w.-]/g, '_')}.json`), JSON.stringify(texts, null, 1));
    }
    stops.sort((a, b) => a - b);
    const long = await dictate(longAudio, modelId);
    const ls = score(longText, long.text);
    console.log(
      `${modelId} [${long.backend}] words wrong ${((100 * total.errors) / total.words).toFixed(1)}% | false stops ${total.falseStops}` +
        ` | wait after Stop: median ${Math.round(stops[stops.length >> 1]!)}ms, max ${Math.round(stops[stops.length - 1]!)}ms, slowest pass ${Math.round(slowest)}ms` +
        ` | ${(longAudio.length / RATE / 60).toFixed(1)} min in one go: words wrong ${((100 * ls.errors) / ls.words).toFixed(1)}%, false stops ${ls.falseStops}, wait ${Math.round(long.stopMs)}ms`,
    );
  } catch (err) {
    console.log(`${modelId} FAILED: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
  await disposeCachedVoiceModel();
}
process.exit();

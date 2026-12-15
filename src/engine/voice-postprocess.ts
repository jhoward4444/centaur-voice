// ============================================================
// MODULE: engine/voice-postprocess
// Purpose: Pure transcript post-processor for SuperWhisper-style modes (`raw`, `clean`,
// `prompt`) plus user-defined technical vocabulary and spoken replacement rules (`from -> to`).
// ============================================================
// Why pure and dependency-free: runs immediately after ONNX inference in <0.5ms with zero extra
// RAM/VRAM (no LLM/Ollama required) and deterministic unit testing across Windows and macOS.

import type { VoiceDictationMode } from '../shared/voice-types.js';

const BLANK_MARKER_RE = /\[(BLANK_AUDIO|inaudible|music|silence|applause|laughter)\]|\((blank audio|silence|music)\)|[♪♫]+/gi;
const FILLER_RE = /\b(?:um+|uh+|er+|ah+|hmm+)\b[,\s]*/gi;
const STUTTER_RE = /\b([a-z]{1,16})\s+\1\b/gi;

/** Known Whisper/Moonshine phantom phrases emitted on quiet room tone or dead air. */
const SILENCE_HALLUCINATIONS = new Set([
  'you', 'you.', 'you!', 'you?',
  'thank you', 'thank you.', 'thank you!', 'thanks', 'thanks.',
  'thanks for watching', 'thanks for watching.', 'thanks for watching!',
  'thank you for watching', 'thank you for watching.',
  'bye', 'bye.', 'bye-bye', 'bye-bye.', 'goodbye', 'goodbye.',
  'okay', 'okay.', 'ok', 'ok.', 'yeah', 'yeah.', 'uh', 'um', 'hmm',
  'the end', 'the end.', 'subtitles by the amara.org community',
]);

/**
 * Detects Whisper phantom output produced on silence or very low microphone energy.
 * Why: Whisper tiny/base models frequently emit "you" or "Thank you." on empty/silent clips.
 */
export function isWhisperSilenceHallucination(rawText: string, rms: number, durationMs = 1000): boolean {
  const normalized = rawText
    .replace(BLANK_MARKER_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!normalized) return true;
  if (/^[\s.,!?;:\-_'"]+$/.test(normalized)) return true;
  if (SILENCE_HALLUCINATIONS.has(normalized)) {
    if (rms < 0.022 || (normalized.replace(/[.!?]/g, '') === 'you' && rms < 0.035 && durationMs < 2600)) {
      return true;
    }
  }
  if (/^(?:subtitles by|transcribed by|amara\.org|mbc news)/i.test(normalized) && rms < 0.025) {
    return true;
  }
  return false;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function boundaryRegex(phrase: string): RegExp {
  const escaped = escapeRegExp(phrase);
  return new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, 'gi');
}

export function applyCustomVocabulary(input: string, vocabulary: readonly string[]): string {
  let text = input;
  for (const rawEntry of vocabulary) {
    const entry = rawEntry.trim();
    if (!entry) continue;
    const arrow = entry.indexOf('->');
    if (arrow > 0) {
      const from = entry.slice(0, arrow).trim();
      const to = entry.slice(arrow + 2).trim();
      if (from && to) {
        text = text.replace(boundaryRegex(from), () => to);
      }
    } else {
      text = text.replace(boundaryRegex(entry), () => entry);
    }
  }
  return text;
}

function capitalizeSentences(input: string): string {
  const lines = input.split('\n').map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return '';
    return trimmed.replace(/(^|[.!?]\s+)([a-z])/g, (_, prefix: string, ch: string) => prefix + ch.toUpperCase());
  });
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function cleanDictation(text: string): string {
  let out = text
    .replace(FILLER_RE, ' ')
    .replace(/\bnew paragraph\b[.,]?\s*/gi, '\n\n')
    .replace(/\bnext paragraph\b[.,]?\s*/gi, '\n\n')
    .replace(/\bnew line\b[.,]?\s*/gi, '\n')
    .replace(STUTTER_RE, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;!?])/g, '$1');
  out = capitalizeSentences(out);
  if (out.length > 0 && !/[.!?:"')\]\n]$/.test(out)) out += '.';
  return out;
}

function formatAsPrompt(cleaned: string): string {
  if (!cleaned) return '';
  const sentences = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length <= 2) return cleaned;
  const lead = sentences[0]!;
  const details = sentences.slice(1).map((s) => `- ${s}`);
  return `${lead}\n\n${details.join('\n')}`;
}

export function postprocessVoiceTranscript(
  rawText: string,
  mode: VoiceDictationMode,
  vocabulary: readonly string[] = [],
): string {
  const stripped = rawText.replace(BLANK_MARKER_RE, ' ').replace(/[ \t]{2,}/g, ' ').trim();
  if (!stripped) return '';
  const withVocab = applyCustomVocabulary(stripped, vocabulary);
  if (mode === 'raw') return withVocab;
  const cleaned = cleanDictation(withVocab);
  if (mode === 'clean') return cleaned;
  return formatAsPrompt(cleaned);
}

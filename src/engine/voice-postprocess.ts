// ============================================================
// MODULE: engine/voice-postprocess
// Purpose: Pure transcript post-processor for the dictation modes (`raw`, `clean`,
// `prompt`) plus user-defined technical vocabulary and spoken replacement rules (`from -> to`).
// ============================================================
// Why pure and dependency-free: runs immediately after ONNX inference in <0.5ms with zero extra
// RAM/VRAM (no LLM/Ollama required) and deterministic unit testing across Windows and macOS.

import type { VoiceDictationMode } from '../shared/voice-types.js';
import { fixNearMisses } from './near-miss-vocabulary.js';
import { endWithPunctuation } from './sentence-ending.js';
import { applyScratchThat, formatSpokenList } from './spoken-commands.js';

/** Sound descriptions such as "[BLANK_AUDIO]", "(dramatic music)" or "[ Cheers and applause ]". */
const BLANK_MARKER_RE =
  /[[(]\s*(?:[a-z]+\s+){0,3}(?:blank[_ ]audio|inaudible|music|silence|applause|laughter|laughs|cheering)(?:\s+[a-z]+){0,2}\s*[\])]|[♪♫]+/gi;
const FILLER_RE = /\b(?:[Uu]+[Mm]+|[Uu]+[Hh]+|[Ee]r+|[Aa]h+|[Hh]mm+)\b[,\s]*/g;
/** Only words that are never doubled on purpose; "had had", "that that" and "very very" are real speech. */
const STUTTER_RE = /\b(i|a|an|the|to|of|and|we|my|it|for|with)(?:\s+\1\b(?!['’-]))+/gi;
const COMMA_STUTTER_RE = /\b(i|a|an|the|and)(?:,\s+\1\b(?!['’-]))+/gi;
/** "new line" is a command unless it is being talked about ("a new line item", "the new line of shoes"). */
const NOT_A_COMMAND_BEFORE = "(?<!\\b(?:a|an|the|this|that|these|those|each|every|another|any|one|our|my|your|their|its|brand|whole|entire)\\s)";
const NOT_A_COMMAND_AFTER = '(?!\\s+(?:items?|of|characters?|breaks?|commands?|is|was|has)\\b)';
const NEW_PARAGRAPH_RE = new RegExp(`${NOT_A_COMMAND_BEFORE}\\b(?:new|next) paragraph\\b${NOT_A_COMMAND_AFTER}[.,]?\\s*`, 'gi');
const NEW_LINE_RE = new RegExp(`${NOT_A_COMMAND_BEFORE}\\bnew line\\b${NOT_A_COMMAND_AFTER}[.,]?\\s*`, 'gi');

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
  // Near misses first, so a `from -> to` rule always has the last word.
  let text = fixNearMisses(input, vocabulary.map((v) => v.trim()).filter((v) => v.indexOf('->') <= 0));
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
  const spoken = text
    .replace(FILLER_RE, ' ')
    .replace(NEW_PARAGRAPH_RE, '\n\n')
    .replace(NEW_LINE_RE, '\n');
  const out = applyScratchThat(spoken)
    .replace(STUTTER_RE, '$1')
    .replace(COMMA_STUTTER_RE, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    // Removing a filler can strand its punctuation: "the prompt, um. Is" -> "the prompt,. Is".
    .replace(/[,;]\s*([.!?])/g, '$1')
    .replace(/([.!?,])\s+[.,](?=\s|$)/g, '$1')
    .replace(/^\s*[,.;]\s+/, '')
    .replace(/\s+([,.;!?])(?=\s|$)/g, '$1')
    .replace(/[,;]\s*$/, '');
  return capitalizeSentences(out);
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
  /** Off for `raw` by default: the live queue joins raw pieces, and a period may only go after the last one. */
  addEnding = mode !== 'raw',
): string {
  const finish = (text: string): string => (addEnding ? endWithPunctuation(text) : text);
  const stripped = rawText.replace(BLANK_MARKER_RE, ' ').replace(/[ \t]{2,}/g, ' ').trim();
  if (!stripped) return '';
  const withVocab = applyCustomVocabulary(stripped, vocabulary);
  if (mode === 'raw') return finish(withVocab);
  const cleaned = finish(cleanDictation(withVocab));
  const listed = formatSpokenList(cleaned);
  if (listed) return listed;
  return mode === 'clean' ? cleaned : formatAsPrompt(cleaned);
}

// ============================================================
// MODULE: engine/near-miss-vocabulary
// Purpose: Fixes slightly misheard versions of the user's own terms ("Superbase" -> "Supabase").
// ============================================================
// Why the word list: "nation" is one letter from "Notion" and "clause" from "Claude". Real English words are
// never changed; a term that is heard as one still needs its own `from -> to` rule.

import common10 from 'wordlist-english/english-words-10.json';
import common20 from 'wordlist-english/english-words-20.json';
import common35 from 'wordlist-english/english-words-35.json';
import common40 from 'wordlist-english/english-words-40.json';
import common50 from 'wordlist-english/english-words-50.json';
import american20 from 'wordlist-english/american-words-20.json';
import american35 from 'wordlist-english/american-words-35.json';
import american50 from 'wordlist-english/american-words-50.json';
import british20 from 'wordlist-english/british-words-20.json';
import british35 from 'wordlist-english/british-words-35.json';
import british50 from 'wordlist-english/british-words-50.json';

/** Shorter words have too many neighbours one letter away. */
const MIN_LENGTH = 5;
/** From this length on, two wrong letters still leave a word recognizable. */
const TWO_EDITS_LENGTH = 8;
const MAX_JOINED_WORDS = 3;

/** Whole words only, never part of an address, path, file name or identifier. */
const WORD_RE = /(?<![\w@/\\.\-#])[A-Za-z]+(?![\w@/\\\-]|\.\w)/g;

let englishWords: Set<string> | null = null;
function isEnglishWord(word: string): boolean {
  englishWords ??= new Set(
    [
      common10, common20, common35, common40, common50,
      american20, american35, american50, british20, british35, british50,
    ].flat(),
  );
  return englishWords.has(word);
}

function keyOf(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Letters to add, drop, change or swap to turn `a` into `b`. */
export function editDistance(a: string, b: string): number {
  const rows: number[][] = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(rows[i - 1]![j]! + 1, row[j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, rows[i - 2]![j - 2]! + 1);
      }
      row.push(best);
    }
    rows.push(row);
  }
  return rows[a.length]![b.length]!;
}

interface Term {
  text: string;
  key: string;
}

function closestTerm(word: string, terms: readonly Term[]): Term | null {
  let best: Term | null = null;
  let bestDistance = Infinity;
  let tied = false;
  for (const term of terms) {
    if (term.key[0] !== word[0]) continue;
    // "Parakeets" and "Centaurian" are built on the term, not mishearings of it.
    if (word.startsWith(term.key) || term.key.startsWith(word)) continue;
    const allowed = Math.min(word.length, term.key.length) >= TWO_EDITS_LENGTH ? 2 : 1;
    if (Math.abs(word.length - term.key.length) > allowed) continue;
    const distance = editDistance(word, term.key);
    if (distance > allowed || distance > bestDistance) continue;
    tied = distance === bestDistance;
    best = term;
    bestDistance = distance;
  }
  return tied ? null : best;
}

/** `terms` are the plain vocabulary entries, without `from -> to` rules. */
export function fixNearMisses(input: string, terms: readonly string[]): string {
  const usable = terms
    .map((text) => ({ text, key: keyOf(text) }))
    .filter(({ key }) => key.length >= MIN_LENGTH && /^[a-z]+$/.test(key));
  if (usable.length === 0) return input;
  const byKey = new Map(usable.map((term) => [term.key, term]));

  const words = [...input.matchAll(WORD_RE)].map((m) => ({ text: m[0], start: m.index, end: m.index + m[0].length }));
  let out = '';
  let copied = 0;
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]!;
    let match: Term | null = null;
    let end = word.end;

    // One term heard as several words: "super whisper" -> "SuperWhisper". Letters must match exactly.
    let joined = word.text;
    for (let n = 1; n < MAX_JOINED_WORDS && words[i + n]; n += 1) {
      if (!/^ +$/.test(input.slice(words[i + n - 1]!.end, words[i + n]!.start))) break;
      joined += words[i + n]!.text;
      const term = byKey.get(joined.toLowerCase());
      if (term) {
        match = term;
        end = words[i + n]!.end;
      }
    }

    const key = word.text.toLowerCase();
    if (!match && key.length >= MIN_LENGTH && !byKey.has(key) && !isEnglishWord(key)) match = closestTerm(key, usable);
    if (!match) continue;
    out += input.slice(copied, word.start) + match.text;
    copied = end;
    while (words[i + 1] && words[i + 1]!.start < end) i += 1;
  }
  return out + input.slice(copied);
}

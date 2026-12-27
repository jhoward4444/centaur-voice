// ============================================================
// MODULE: engine/sentence-ending
// Purpose: Adds the closing `.` or `?` a speech model left off the end of a dictation.
// ============================================================
// Why rules instead of the model: Parakeet Unified left the last period off 36 of 82 real dictations, and
// padding the audio with silence made that worse. Older models add one even to unfinished sentences.

/** Below this, the text is more likely a name, a search or a command than a sentence. */
const MIN_WORDS = 4;

/** Nobody finishes a sentence on these, so the speaker stopped mid-thought. */
const UNFINISHED_WORDS = new Set(
  ('a an the and or but because if than to of for with from into by as i we they my your our their its ' +
    'whose until unless whether although while am be may might must very just um uh').split(' '),
);
const UNFINISHED_PHRASE_RE = /\b(?:so that|and so|but then|(?:think|feel|believe|hope|means) that)$/i;

const LEAD_IN = "(?:(?:and|so|but|or|also|okay|ok|well|then|now|yeah|hey),?\\s+)*";
const SUBJECT = '(?:i|you|we|they|he|she|it|this|that|these|those|there|the|my|your|our|their|any|anyone|everything)';
const HELPER = "(?:is|are|was|were|do|does|did|can|could|should|would|will|have|has|had)(?:n['’]t)?";
/** "Is it", "Can you", "What do", "Why isn't". Not "Do that", "What I want is" or "When you finish". */
const QUESTION_RE = new RegExp(
  `^${LEAD_IN}(?:(?:is|are|was|were|does|did|can|could|should|would|will|has)(?:n['’]t)?\\s+${SUBJECT}` +
    `|(?:do|have|don['’]t|haven['’]t)\\s+(?:i|you|we|they)|(?:what|why|how|where|when|who)\\s+${HELPER}|how\\s+(?:many|much|long|often)|(?:what|how)\\s+about)\\b`,
  'i',
);

export function endWithPunctuation(text: string): string {
  const trimmed = text.trimEnd();
  if (!trimmed || !/[\p{L}\p{N}%"')\]]$/u.test(trimmed) || /[.!?…。！？]["'”’)\]]+$/.test(trimmed)) return text;

  const words = trimmed.split(/\s+/);
  if (words.length < MIN_WORDS) return text;
  const last = words[words.length - 1]!;
  // A period glued to an address, path or file name can break it when it is copied or clicked.
  if (/[@/\\_]|\w\.\w/.test(last)) return text;
  if (UNFINISHED_WORDS.has(last.toLowerCase()) || UNFINISHED_PHRASE_RE.test(trimmed)) return text;

  const sentence = trimmed.split(/(?<=[.!?])\s+|\n+/).pop()!.replace(/^[-\s]+/, '');
  return trimmed + (QUESTION_RE.test(sentence) ? '?' : '.');
}

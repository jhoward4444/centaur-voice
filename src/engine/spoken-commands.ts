// ============================================================
// MODULE: engine/spoken-commands
// Purpose: "Scratch that" removes the sentence before it; "number one ... number two ..." becomes a list.
// ============================================================
// Why so cautious: a missed command leaves words the user can delete, a false one deletes words they wanted.

/** Must open a sentence or follow a comma, so "we decided to scratch that" is left alone. */
const LEAD_IN = '(?:(?:no|oh|wait|actually|sorry|okay|ok|well|so|and|um|uh),?\\s+)*';
/** "Scratch that idea" and "scratch that off the list" are ordinary speech. */
const NOT_A_COMMAND =
  '(?!\\s+(?:itch|idea|plan|part|one|line|thing|section|sentence|paragraph|item|bit|point|word|name|number|record|surface|' +
  'spot|last|first|whole|entire|off|out|from|and|or|for|to|if|because|until|when|was|is|would|will)\\b)';
const SCRATCH_RE = new RegExp(`(^|[.!?,;:]\\s+|\\n\\s*)${LEAD_IN}scratch that\\b${NOT_A_COMMAND}[.,;:!?]*\\s*`, 'i');

export function hasScratchCommand(text: string): boolean {
  return SCRATCH_RE.test(text);
}

/** Start of the last sentence in `text`, which never reaches back over a line break. */
function lastSentenceStart(text: string): number {
  const body = text.replace(/[\s.!?,;:]+$/, '');
  let start = 0;
  for (const m of body.matchAll(/[.!?]["')\]]*\s+|\n+/g)) start = m.index + m[0].length;
  return start;
}

export function applyScratchThat(input: string): string {
  let text = input;
  for (let m = SCRATCH_RE.exec(text); m; m = SCRATCH_RE.exec(text)) {
    const before = text.slice(0, m.index + m[1]!.length);
    text = before.slice(0, lastSentenceStart(before)) + text.slice(m.index + m[0].length);
  }
  return text;
}

const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
/** "Our number one priority" and "number two is cost" talk about a ranking instead of listing things. */
const MARKER_RE = new RegExp(
  `(?<!\\b(?:a|an|the|this|that|my|your|our|his|her|their|its|is|was|are|be|phone|room|line)\\s)` +
    `\\bnumber\\s+(${NUMBER_WORDS.join('|')}|\\d{1,2})\\b(?!\\s+(?:is|was|are|were|priority|reason|choice|rule|thing|in|on|of|for)\\b)[.,:;]?\\s*`,
  'gi',
);

interface Marker {
  start: number;
  end: number;
}

/** Markers counting 1, 2, 3... where the first opens a sentence or clause. */
function findListMarkers(text: string): Marker[] {
  const found: Marker[] = [];
  for (const m of text.matchAll(MARKER_RE)) {
    const spoken = m[1]!.toLowerCase();
    const value = NUMBER_WORDS.includes(spoken) ? NUMBER_WORDS.indexOf(spoken) + 1 : Number(spoken);
    if (value !== found.length + 1) continue;
    if (found.length === 0 && !/(?:^|[.!?,;:]\s+|\n\s*)$/.test(text.slice(0, m.index))) continue;
    found.push({ start: m.index, end: m.index + m[0].length });
  }
  return found;
}

/** Returns null when the text holds no spoken list of at least two items. */
export function formatSpokenList(text: string): string | null {
  const markers = findListMarkers(text);
  if (markers.length < 2) return null;

  // A new paragraph after the last item ends the list.
  const last = markers[markers.length - 1]!;
  const breakAt = text.indexOf('\n\n', last.end);
  const listEnd = breakAt < 0 ? text.length : breakAt;

  const items = markers.map((marker, i) =>
    text
      .slice(marker.end, markers[i + 1]?.start ?? listEnd)
      .trim()
      .replace(/(?:[,;]|,?\s+and)$/i, ''),
  );
  if (items.some((item) => !/[\p{L}\p{N}]/u.test(item))) return null;
  // The model often ends only the last item with a period.
  if (!items.slice(0, -1).some((item) => /[.!?]$/.test(item))) {
    items[items.length - 1] = items[items.length - 1]!.replace(/\.$/, '');
  }

  const intro = text.slice(0, markers[0]!.start).trim().replace(/[,;]$/, ':');
  const list = items.map((item, i) => `${i + 1}. ${item[0]!.toUpperCase()}${item.slice(1)}`).join('\n');
  return (intro ? `${intro}\n` : '') + list + text.slice(listEnd);
}

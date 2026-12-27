import { describe, expect, it } from 'vitest';
import { endWithPunctuation } from '../src/engine/sentence-ending.js';
import { postprocessVoiceTranscript } from '../src/engine/voice-postprocess.js';
import { sanitizePreferences } from '../src/main/stores/preferences-store.js';

describe('endWithPunctuation', () => {
  it.each([
    'All your recommendations are fine. I would like for you to do that',
    'Just let me know what I need to consider here',
    'Double-check that as well and how we approach this',
    'What I would like to see is a smaller button',
    'When you finish push it to the branch',
    'Do that again for the other page',
    'It said it gave me an error. And so it did not work that well',
    'We can move that up to version 2',
  ])('adds a period: %s', (text) => expect(endWithPunctuation(text)).toBe(`${text}.`));

  it.each([
    'Can you check whether that is still working',
    'I looked at it. So what do you think we should do next',
    "And why isn't it showing up in the list",
    'Do we need to change anything else',
    'How many of these are left',
  ])('adds a question mark: %s', (text) => expect(endWithPunctuation(text)).toBe(`${text}?`));

  it.each([
    'I want to make sure that we get the',
    'It gave me an error and so',
    'Make the button bigger so that',
    'That works fine but I think that',
    'I keep scrolling back because',
    'quarterly sales report',
    'send it over to josh@example.com',
    'open the file called src/main/index.ts',
    'It already has one.',
    'Is this already one?',
    'He told me "that is fine."',
    'here is what I need:',
    'we went there, then,',
    '',
  ])('leaves alone: %s', (text) => expect(endWithPunctuation(text)).toBe(text));
});

describe('End with a Period setting', () => {
  const said = 'um let me know what i need to consider here';

  it('works in raw mode without touching the words, and never inside the live queue pieces', () => {
    expect(postprocessVoiceTranscript(said, 'raw', [], true)).toBe(`${said}.`);
    expect(postprocessVoiceTranscript(said, 'raw')).toBe(said);
  });

  it('can be turned off in every mode', () => {
    expect(postprocessVoiceTranscript(said, 'raw', [], false)).toBe(said);
    expect(postprocessVoiceTranscript(said, 'clean', [], false)).toBe('Let me know what i need to consider here');
  });

  it('is on for people upgrading from a version without it', () => {
    expect(sanitizePreferences({ mode: 'raw' }).endWithPeriod).toBe(true);
    expect(sanitizePreferences({ endWithPeriod: false }).endWithPeriod).toBe(false);
  });
});

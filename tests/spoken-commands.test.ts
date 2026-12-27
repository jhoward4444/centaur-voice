import { describe, expect, it } from 'vitest';
import { hasScratchCommand } from '../src/engine/spoken-commands.js';
import { postprocessVoiceTranscript } from '../src/engine/voice-postprocess.js';

const clean = (text: string) => postprocessVoiceTranscript(text, 'clean');

describe('scratch that', () => {
  // The first three inputs are exactly what Parakeet Unified wrote for spoken commands.
  it.each([
    ['Send the report on Monday. Scratch that send the report on Tuesday.', 'Send the report on Tuesday.'],
    ['Send the report on Monday, scratch that, send the report on Tuesday.', 'Send the report on Tuesday.'],
    ['I like the blue one. No, scratch that. I like the green one', 'I like the green one.'],
    ['Keep this. Drop this one. Scratch that. Add this.', 'Keep this. Add this.'],
    ['One is here. Two is here. Scratch that. Scratch that. Three is here.', 'Three is here.'],
    ['Keep the first line. New line wrong words. Scratch that. Right words here now.', 'Keep the first line.\nRight words here now.'],
    ['Never mind all of this. Scratch that.', ''],
  ])('%j', (input, expected) => {
    expect(clean(input)).toBe(expected);
  });

  it.each([
    'I think we should scratch that idea and start over.',
    'We talked about it and decided to scratch that.',
    'It was a bad plan. Scratch that idea and start over.',
    'You can scratch that off the list.',
  ])('leaves ordinary speech alone: %j', (input) => {
    expect(clean(input)).toBe(input);
    expect(hasScratchCommand(input)).toBe(false);
  });

  it('keeps every word in raw mode', () => {
    expect(postprocessVoiceTranscript('Go left. Scratch that. Go right.', 'raw')).toBe('Go left. Scratch that. Go right.');
  });
});

describe('spoken lists', () => {
  it.each([
    [
      'Here is what I need. Number one, buy milk. Number two, call the bank. Number three, send the invoice.',
      'Here is what I need.\n1. Buy milk.\n2. Call the bank.\n3. Send the invoice.',
    ],
    ['Number 1 milk number 2 eggs number 3 bread', '1. Milk\n2. Eggs\n3. Bread'],
    ['I need two things, number one milk, and number two eggs.', 'I need two things:\n1. Milk\n2. Eggs'],
    [
      'Number one, milk. Number two, eggs. New paragraph that is all for now.',
      '1. Milk.\n2. Eggs.\n\nThat is all for now.',
    ],
  ])('%j', (input, expected) => {
    expect(clean(input)).toBe(expected);
    expect(postprocessVoiceTranscript(input, 'prompt')).toBe(expected);
  });

  it.each([
    'Our number one priority is speed, and number two is cost.',
    'Number one is speed. Number two is cost.',
    'Number one, we should ship it today.',
    'Call number two and then number three.',
  ])('leaves ordinary speech alone: %j', (input) => {
    expect(clean(input)).toBe(input);
  });
});

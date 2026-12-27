import { describe, expect, it } from 'vitest';
import { editDistance, fixNearMisses } from '../src/engine/near-miss-vocabulary.js';
import { applyCustomVocabulary } from '../src/engine/voice-postprocess.js';

describe('editDistance', () => {
  it.each([
    ['supabase', 'superbase', 2],
    ['centar', 'centaur', 1],
    ['parakete', 'parakeet', 1],
    ['same', 'same', 0],
  ])('%s to %s', (a, b, distance) => {
    expect(editDistance(a, b)).toBe(distance);
  });
});

describe('fixNearMisses', () => {
  const terms = ['Supabase', 'TypeScript', 'Parakeet', 'SuperWhisper', 'Centaur', 'Notion', 'Claude', 'Electron', 'ONNX', 'Linear'];

  it.each([
    // Exactly what Parakeet Unified wrote for spoken "Supabase".
    ['I use Superbase with TypeScript', 'I use Supabase with TypeScript'],
    ['the centar team', 'the Centaur team'],
    ["Centar's roadmap, please.", "Centaur's roadmap, please."],
    ['open super whisper and type script', 'open SuperWhisper and TypeScript'],
  ])('fixes %j', (input, expected) => {
    expect(fixNearMisses(input, terms)).toBe(expected);
  });

  it.each([
    'the nation needs a clause about electric liners',
    'the center of the room',
    'parakeets and centaurian art',
    'mail me at bob@superbase.io or open src/centar.ts',
    'see superbase.com and my_centar_file',
    'Super. Whisper it to me',
    'an onyx ring',
  ])('leaves alone %j', (input) => {
    expect(fixNearMisses(input, terms)).toBe(input);
  });

  it('does not guess between two equally close terms', () => {
    expect(fixNearMisses('ask marvik', ['Marvin', 'Marvis'])).toBe('ask marvik');
  });

  it('lets an exact rule win', () => {
    expect(applyCustomVocabulary('ask versal', ['Vercel', 'versal -> Vercel'])).toBe('ask Vercel');
    expect(applyCustomVocabulary('the superbase', ['superbase -> Superbase Inc'])).toBe('the Superbase Inc');
  });
});

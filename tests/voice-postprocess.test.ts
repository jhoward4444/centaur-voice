import { describe, expect, it } from 'vitest';
import {
  applyCustomVocabulary,
  isWhisperSilenceHallucination,
  postprocessVoiceTranscript,
} from '../src/engine/voice-postprocess.js';

describe('voice-postprocess', () => {
  describe('isWhisperSilenceHallucination', () => {
    it('flags blank markers, punctuation-only, and empty text as silence hallucinations', () => {
      expect(isWhisperSilenceHallucination('', 0.05)).toBe(true);
      expect(isWhisperSilenceHallucination('   ...   ', 0.05)).toBe(true);
      expect(isWhisperSilenceHallucination('[BLANK_AUDIO]', 0.05)).toBe(true);
      expect(isWhisperSilenceHallucination('(silence) ♪ ♫', 0.05)).toBe(true);
    });

    it('filters known Whisper phantom phrases on low RMS room tone', () => {
      expect(isWhisperSilenceHallucination('Thank you.', 0.01)).toBe(true);
      expect(isWhisperSilenceHallucination('Thanks for watching!', 0.015)).toBe(true);
      expect(isWhisperSilenceHallucination('Subtitles by the Amara.org community', 0.01)).toBe(true);
      expect(isWhisperSilenceHallucination('MBC news', 0.01)).toBe(true);
      expect(isWhisperSilenceHallucination('you', 0.03, 1200)).toBe(true);
    });

    it('preserves genuine speech when RMS energy is above silence thresholds', () => {
      expect(isWhisperSilenceHallucination('Thank you.', 0.08, 1200)).toBe(false);
      expect(isWhisperSilenceHallucination('you', 0.05, 1200)).toBe(false);
      expect(isWhisperSilenceHallucination('Open the settings window', 0.01)).toBe(false);
    });
  });

  describe('applyCustomVocabulary', () => {
    it('applies spoken arrow replacements and exact-casing terms with token boundaries', () => {
      const vocab = ['centar -> Centaur', 'TypeScript', 'Parakeet', 'SuperWhisper'];
      const input = 'we built centar voice in typescript with parakeet and superwhisper';
      expect(applyCustomVocabulary(input, vocab)).toBe(
        'we built Centaur voice in TypeScript with Parakeet and SuperWhisper',
      );
    });

    it('does not corrupt partial substrings inside unrelated words', () => {
      const vocab = ['centar -> Centaur', 'Parakeet'];
      const input = 'centar, parakeet! centaurian parakeets';
      expect(applyCustomVocabulary(input, vocab)).toBe('Centaur, Parakeet! centaurian parakeets');
    });
  });

  describe('postprocessVoiceTranscript', () => {
    it('strips blank markers and applies vocabulary in raw mode without rewriting casing or fillers', () => {
      const result = postprocessVoiceTranscript(
        '  [BLANK_AUDIO] um hello centar in typescript ♪ ',
        'raw',
        ['centar -> Centaur', 'TypeScript'],
      );
      expect(result).toBe('um hello Centaur in TypeScript');
    });

    it('removes fillers, collapses stutters, capitalizes, and adds terminal period in clean mode', () => {
      const result = postprocessVoiceTranscript(
        'um hello the the centar team uh this uses typescript and parakeet',
        'clean',
        ['centar -> Centaur', 'TypeScript', 'Parakeet'],
      );
      expect(result).toBe('Hello the Centaur team this uses TypeScript and Parakeet.');
    });

    it('converts spoken new line and new paragraph commands in clean mode', () => {
      const result = postprocessVoiceTranscript(
        'first line new line second line new paragraph next section',
        'clean',
      );
      expect(result).toBe('First line\nSecond line\n\nNext section.');
    });

    it('formats multi-sentence dictations into lead + bullet list in prompt mode', () => {
      const result = postprocessVoiceTranscript(
        'implement the audio worker. add unit tests for centar. verify typescript builds cleanly',
        'prompt',
        ['centar -> Centaur', 'TypeScript'],
      );
      expect(result).toBe(
        'Implement the audio worker.\n\n- Add unit tests for Centaur.\n- Verify TypeScript builds cleanly.',
      );
    });

    it('keeps two or fewer sentences inline in prompt mode', () => {
      const result = postprocessVoiceTranscript(
        'check parakeet latency. report results',
        'prompt',
        ['Parakeet'],
      );
      expect(result).toBe('Check Parakeet latency. Report results.');
    });

    it.each([
      ['I had had enough of it', 'I had had enough of it.'],
      ['he said that that was very very good', 'He said that that was very very good.'],
      ['if it it\'s broken', "If it it's broken."],
      ['the, the thing I I want', 'The thing I want.'],
      ['add a new line item to the invoice', 'Add a new line item to the invoice.'],
      ['the ER doctor called', 'The ER doctor called.'],
      ['do the entire prompt, um. Is that it', 'Do the entire prompt. Is that it?'],
      ['Um. So I think, uh, yes', 'So I think, yes.'],
      ['that is it. (dramatic music) [ Cheers and applause ] Meanwhile', 'That is it. Meanwhile.'],
      ['I stopped right there,', 'I stopped right there.'],
      ['edit the .env file and wait ... then go', 'Edit the .env file and wait ... Then go.'],
    ])('keeps real words and tidy punctuation: %s', (input, expected) => {
      expect(postprocessVoiceTranscript(input, 'clean')).toBe(expected);
    });

    it('returns empty string when input contains only blank markers', () => {
      expect(postprocessVoiceTranscript('[BLANK_AUDIO] (music) ♪', 'clean')).toBe('');
      expect(postprocessVoiceTranscript('   ', 'raw')).toBe('');
    });
  });
});

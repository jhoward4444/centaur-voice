import { describe, expect, it, vi } from 'vitest';
import { pasteText } from '../src/main/paste-text.js';

function setup(initial: string) {
  let content = initial;
  const pastedInto: string[] = [];
  const clipboard = {
    readText: vi.fn(async () => content),
    writeText: vi.fn(async (text: string) => {
      await new Promise((r) => setTimeout(r, 20));
      content = text;
    }),
  };
  const platform = {
    checkAccessibilityPermission: () => true,
    pasteClipboardIntoActiveApp: async () => {
      pastedInto.push(content);
      return { pasted: true, accessibilityGranted: true };
    },
  };
  return { clipboard, platform, pastedInto, copy: (t: string) => { content = t; }, current: () => content };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('pasteText', () => {
  it('waits for a slow clipboard so the dictation is pasted, not the previous copy', async () => {
    const s = setup('old copy');
    await pasteText(s.clipboard, s.platform, 'dictation ', { restorePrevious: false });
    expect(s.pastedInto).toEqual(['dictation ']);
    expect(s.current()).toBe('dictation ');
  });

  it('restores the previous clipboard, unless something new was copied', async () => {
    const s = setup('old copy');
    await pasteText(s.clipboard, s.platform, 'one ', { restorePrevious: true });
    await wait(260);
    expect(s.current()).toBe('old copy');
    await pasteText(s.clipboard, s.platform, 'two ', { restorePrevious: true });
    s.copy('new copy');
    await wait(260);
    expect(s.current()).toBe('new copy');
  });

  it('does not send the paste keystroke when the clipboard is locked', async () => {
    const s = setup('old copy');
    s.clipboard.writeText.mockRejectedValueOnce(new Error('locked'));
    const res = await pasteText(s.clipboard, s.platform, 'dictation ', { restorePrevious: false });
    expect(res).toMatchObject({ pasted: false, clipboardUpdated: false });
    expect(s.pastedInto).toEqual([]);
  });
});

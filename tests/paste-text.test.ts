import { describe, expect, it, vi } from 'vitest';
import { pasteText, wrapClipboard, type ClipboardContents } from '../src/main/paste-text.js';

function setup(initial: ClipboardContents[]) {
  let content = initial;
  const pastedInto: unknown[] = [];
  const clipboard = {
    readText: vi.fn(async () => String(content[0]?.['text/plain'] ?? '')),
    writeText: vi.fn(async (text: string) => {
      await new Promise((r) => setTimeout(r, 20));
      content = [{ 'text/plain': text }];
    }),
    readAll: vi.fn(async () => content),
    writeAll: vi.fn(async (items: ClipboardContents[]) => {
      content = items;
    }),
  };
  const pasteClipboardIntoActiveApp = vi.fn(async (_opts?: { thenEnter?: boolean }) => {
    pastedInto.push(content[0]?.['text/plain']);
    return { pasted: true, accessibilityGranted: true };
  });
  const platform = { checkAccessibilityPermission: () => true, pasteClipboardIntoActiveApp };
  return {
    clipboard,
    platform,
    pastedInto,
    copy: (text: string) => {
      content = [{ 'text/plain': text }];
    },
    current: () => content,
  };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const text = (value: string) => [{ 'text/plain': value }];

describe('pasteText', () => {
  it('waits for a slow clipboard so the dictation is pasted, not the previous copy', async () => {
    const s = setup(text('old copy'));
    await pasteText(s.clipboard, s.platform, 'dictation ', { restorePrevious: false });
    expect(s.pastedInto).toEqual(['dictation ']);
    expect(s.current()).toEqual(text('dictation '));
    expect(s.clipboard.readAll).not.toHaveBeenCalled();
  });

  it.each([
    ['text', text('old copy')],
    ['an image', [{ 'image/png': 'pixels' }]],
    ['formatted text', [{ 'text/plain': 'bold', 'text/html': '<b>bold</b>' }]],
  ])('puts back %s', async (_name, before) => {
    const s = setup(before);
    await pasteText(s.clipboard, s.platform, 'one ', { restorePrevious: true });
    await wait(260);
    expect(s.current()).toEqual(before);
  });

  it('keeps something newer the user copied', async () => {
    const s = setup(text('old copy'));
    await pasteText(s.clipboard, s.platform, 'two ', { restorePrevious: true });
    s.copy('new copy');
    await wait(260);
    expect(s.current()).toEqual(text('new copy'));
  });

  it('still pastes when the previous clipboard cannot be read', async () => {
    const s = setup(text('old copy'));
    s.clipboard.readAll.mockRejectedValueOnce(new Error('locked'));
    const res = await pasteText(s.clipboard, s.platform, 'dictation ', { restorePrevious: true });
    expect(res.pasted).toBe(true);
  });

  it('does not send the paste keystroke when the clipboard is locked', async () => {
    const s = setup(text('old copy'));
    s.clipboard.writeText.mockRejectedValueOnce(new Error('locked'));
    const res = await pasteText(s.clipboard, s.platform, 'dictation ', { restorePrevious: false });
    expect(res).toMatchObject({ pasted: false, clipboardUpdated: false });
    expect(s.pastedInto).toEqual([]);
  });

  it('asks for Enter only when the setting is on', async () => {
    const s = setup([]);
    await pasteText(s.clipboard, s.platform, 'one', { restorePrevious: false });
    await pasteText(s.clipboard, s.platform, 'two', { restorePrevious: false, pressEnter: true });
    expect(s.platform.pasteClipboardIntoActiveApp.mock.calls).toEqual([[{ thenEnter: false }], [{ thenEnter: true }]]);
  });
});

describe('wrapClipboard', () => {
  it('skips unreadable and private formats but keeps the rest', async () => {
    const item = {
      types: ['text/plain', 'broken', 'electron application/osclipboard;format="DataObject"'],
      getType: async (type: string) => {
        if (type === 'broken') throw new Error('gone');
        return type;
      },
    };
    const clip = wrapClipboard(
      { readText: async () => '', writeText: async () => {}, read: async () => [item], write: async () => {} },
      () => item,
    );
    expect(await clip.readAll()).toEqual([{ 'text/plain': 'text/plain' }]);
  });
});

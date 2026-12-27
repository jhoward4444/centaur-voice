// ============================================================
// MODULE: main/paste-text
// Purpose: Puts text on the clipboard, pastes it into the active app, and optionally restores
// the previous clipboard. Clipboard access is asynchronous since Electron 44.
// ============================================================

import type { DesktopPlatformAdapter, PasteResult } from './platform/types.js';

const RESTORE_DELAY_MS = 180;
/** Handles that only mean something to the app that copied them, so writing them back could mislead other apps. */
const PRIVATE_FORMAT_RE = /format="(?:DataObject|Ole Private Data)"/i;

/** Everything one clipboard entry holds, by type: text, formatted text, images, copied files. */
export type ClipboardContents = Record<string, unknown>;

export interface TextClipboard {
  readText(): Promise<string>;
  writeText(text: string): Promise<void>;
  readAll(): Promise<ClipboardContents[]>;
  writeAll(items: ClipboardContents[]): Promise<void>;
}

interface ClipboardItemLike {
  readonly types: string[];
  getType(type: string): Promise<unknown>;
}

/** Wraps Electron's clipboard so whole contents can be saved and put back. */
export function wrapClipboard<Item extends ClipboardItemLike>(
  clipboard: {
    readText(): Promise<string>;
    writeText(text: string): Promise<void>;
    read(): Promise<Item[]>;
    write(items: Item[]): Promise<void>;
  },
  createItem: (contents: ClipboardContents) => Item,
): TextClipboard {
  return {
    readText: () => clipboard.readText(),
    writeText: (text) => clipboard.writeText(text),
    async readAll() {
      const saved: ClipboardContents[] = [];
      for (const item of await clipboard.read()) {
        const contents: ClipboardContents = {};
        for (const type of item.types) {
          if (PRIVATE_FORMAT_RE.test(type)) continue;
          try {
            contents[type] = await item.getType(type);
          } catch {
            // One unreadable format must not cost the others.
          }
        }
        if (Object.keys(contents).length > 0) saved.push(contents);
      }
      return saved;
    },
    writeAll: (items) => clipboard.write(items.map(createItem)),
  };
}

/** Returns false instead of throwing when another app has the clipboard locked. */
export async function tryWriteClipboard(
  clipboard: Pick<TextClipboard, 'writeText'>,
  text: string,
): Promise<boolean> {
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export async function pasteText(
  clipboard: TextClipboard,
  platform: Pick<DesktopPlatformAdapter, 'pasteClipboardIntoActiveApp' | 'checkAccessibilityPermission'>,
  text: string,
  opts: { restorePrevious: boolean; pressEnter?: boolean },
): Promise<PasteResult & { clipboardUpdated: boolean }> {
  const previous = opts.restorePrevious ? await clipboard.readAll().catch(() => []) : [];

  // The write must finish first, or the keystroke would paste whatever was copied before.
  if (!(await tryWriteClipboard(clipboard, text))) {
    return {
      clipboardUpdated: false,
      pasted: false,
      accessibilityGranted: platform.checkAccessibilityPermission(false),
      reason: 'The clipboard is in use by another app. Try Paste again.',
    };
  }

  const result = await platform.pasteClipboardIntoActiveApp({ thenEnter: Boolean(opts.pressEnter) });
  if (result.pasted && previous.length > 0) {
    setTimeout(() => {
      void (async () => {
        // Leave the clipboard alone if the user has copied something else in the meantime.
        if ((await clipboard.readText()) === text) await clipboard.writeAll(previous);
      })().catch(() => {});
    }, RESTORE_DELAY_MS);
  }
  return { ...result, clipboardUpdated: true };
}

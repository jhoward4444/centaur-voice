// ============================================================
// MODULE: main/paste-text
// Purpose: Puts text on the clipboard, pastes it into the active app, and optionally restores
// the previous clipboard. Clipboard access is asynchronous since Electron 44.
// ============================================================

import type { DesktopPlatformAdapter, PasteResult } from './platform/types.js';

const RESTORE_DELAY_MS = 180;

export interface TextClipboard {
  readText(): Promise<string>;
  writeText(text: string): Promise<void>;
}

/** Returns false instead of throwing when another app has the clipboard locked. */
export async function tryWriteClipboard(clipboard: TextClipboard, text: string): Promise<boolean> {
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
  opts: { restorePrevious: boolean },
): Promise<PasteResult & { clipboardUpdated: boolean }> {
  const previous = opts.restorePrevious ? await clipboard.readText().catch(() => null) : null;

  // The write must finish first, or the keystroke would paste whatever was copied before.
  if (!(await tryWriteClipboard(clipboard, text))) {
    return {
      clipboardUpdated: false,
      pasted: false,
      accessibilityGranted: platform.checkAccessibilityPermission(false),
      reason: 'The clipboard is in use by another app. Try Paste again.',
    };
  }

  const result = await platform.pasteClipboardIntoActiveApp();
  if (result.pasted && previous !== null) {
    setTimeout(() => {
      void (async () => {
        // Leave the clipboard alone if the user has copied something else in the meantime.
        if ((await clipboard.readText()) === text) await clipboard.writeText(previous);
      })().catch(() => {});
    }, RESTORE_DELAY_MS);
  }
  return { ...result, clipboardUpdated: true };
}

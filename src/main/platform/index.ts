// ============================================================
// MODULE: main/platform/index
// Purpose: Platform adapter factory selecting Win32, macOS, or Linux fallback.
// ============================================================

import type { DesktopPlatformAdapter } from './types.js';
import { createDarwinPlatformAdapter } from './darwin.js';
import { createWin32PlatformAdapter } from './win32.js';

export type { DesktopPlatformAdapter, PasteOptions, PasteResult } from './types.js';

class LinuxFallbackAdapter implements DesktopPlatformAdapter {
  readonly platform = 'linux' as const;

  initAppChrome(): void {}

  checkAccessibilityPermission(_promptIfNeeded: boolean): boolean {
    return true;
  }

  async pasteClipboardIntoActiveApp() {
    return {
      pasted: false,
      accessibilityGranted: true,
      reason: 'Auto-paste is not supported on this platform.',
    };
  }

  isShortcutKeyPhysicallyDown(_accelerator: string): boolean | null {
    return null;
  }

  async muteSystemAudio() {
    return null;
  }

  async unmuteSystemAudio() {}
}

export function createPlatformAdapter(platform: NodeJS.Platform = process.platform): DesktopPlatformAdapter {
  if (platform === 'win32') return createWin32PlatformAdapter();
  if (platform === 'darwin') return createDarwinPlatformAdapter();
  return new LinuxFallbackAdapter();
}

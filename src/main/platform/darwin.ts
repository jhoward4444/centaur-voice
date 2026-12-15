// ============================================================
// MODULE: main/platform/darwin
// Purpose: macOS native adapter (`app.dock.hide()`, Accessibility checks,
// `osascript` Cmd+V paste, and tap-toggle PTT fallback).
// Uses injectable dependencies so all branches are unit-testable on Windows.
// ============================================================

import { execFile as nodeExecFile } from 'node:child_process';
import { createRequire } from 'node:module';
import type { DesktopPlatformAdapter, PasteResult } from './types.js';

export interface DarwinAppLike {
  dock?: {
    hide?: () => void;
  };
}

export interface DarwinSystemPreferencesLike {
  isTrustedAccessibilityClient?: (prompt: boolean) => boolean;
}

export type DarwinExecFileFn = (
  file: string,
  args: string[],
  callback: (error: Error | null) => void,
) => void;

export interface DarwinPlatformDeps {
  app?: DarwinAppLike;
  systemPreferences?: DarwinSystemPreferencesLike;
  execFile?: DarwinExecFileFn;
}

function resolveDefaultElectronModule(): {
  app?: DarwinAppLike;
  systemPreferences?: DarwinSystemPreferencesLike;
} {
  try {
    const req = createRequire(import.meta.url);
    return req('electron') as {
      app?: DarwinAppLike;
      systemPreferences?: DarwinSystemPreferencesLike;
    };
  } catch {
    return {};
  }
}

export class DarwinPlatformAdapter implements DesktopPlatformAdapter {
  readonly platform = 'darwin' as const;
  private readonly deps: DarwinPlatformDeps;

  constructor(deps: DarwinPlatformDeps = {}) {
    this.deps = deps;
  }

  private getApp(): DarwinAppLike | undefined {
    return this.deps.app ?? resolveDefaultElectronModule().app;
  }

  private getSystemPreferences(): DarwinSystemPreferencesLike | undefined {
    return this.deps.systemPreferences ?? resolveDefaultElectronModule().systemPreferences;
  }

  private getExecFile(): DarwinExecFileFn {
    if (this.deps.execFile) return this.deps.execFile;
    return (file, args, cb) => {
      nodeExecFile(file, args, (err) => cb(err));
    };
  }

  initAppChrome(): void {
    try {
      this.getApp()?.dock?.hide?.();
    } catch {
      // Ignore if dock API is unavailable in headless/test runs.
    }
  }

  checkAccessibilityPermission(promptIfNeeded: boolean): boolean {
    try {
      const sysPrefs = this.getSystemPreferences();
      if (!sysPrefs?.isTrustedAccessibilityClient) return false;
      return Boolean(sysPrefs.isTrustedAccessibilityClient(promptIfNeeded));
    } catch {
      return false;
    }
  }

  async pasteClipboardIntoActiveApp(): Promise<PasteResult> {
    if (!this.checkAccessibilityPermission(false)) {
      return {
        pasted: false,
        accessibilityGranted: false,
        reason: 'Grant Accessibility permission in System Settings to auto-paste.',
      };
    }

    const execFile = this.getExecFile();
    return new Promise<PasteResult>((resolve) => {
      execFile(
        'osascript',
        ['-e', 'tell application "System Events" to keystroke "v" using command down'],
        (err) => {
          if (err) {
            const msg = err.message || '';
            const isAutomationDenied =
              msg.includes('-1743') || /not authorized to send apple events/i.test(msg);
            resolve({
              pasted: false,
              accessibilityGranted: true,
              reason: isAutomationDenied
                ? 'Enable Automation for Centaur Voice → System Events in System Settings → Privacy & Security.'
                : msg || 'osascript paste failed',
            });
            return;
          }
          resolve({ pasted: true, accessibilityGranted: true });
        },
      );
    });
  }

  isShortcutKeyPhysicallyDown(_accelerator: string): boolean | null {
    // macOS falls back to tap-toggle for Push-to-Talk without native event tap permissions.
    return null;
  }
}

export function createDarwinPlatformAdapter(deps: DarwinPlatformDeps = {}): DesktopPlatformAdapter {
  return new DarwinPlatformAdapter(deps);
}

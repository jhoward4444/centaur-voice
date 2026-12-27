// ============================================================
// MODULE: main/platform/darwin
// Purpose: macOS native adapter (`app.dock.hide()`, Accessibility checks,
// `osascript` Cmd+V paste, and tap-toggle PTT fallback).
// Uses injectable dependencies so all branches are unit-testable on Windows.
// ============================================================

import { execFile as nodeExecFile } from 'node:child_process';
import { createRequire } from 'node:module';
import type { DesktopPlatformAdapter, PasteOptions, PasteResult } from './types.js';

const PASTE_SCRIPT = 'tell application "System Events" to keystroke "v" using command down';
/** Presses Return after the paste has landed, unless the user has switched apps by then. */
const PASTE_THEN_RETURN_SCRIPT = `tell application "System Events"
  set target to unix id of first process whose frontmost is true
  keystroke "v" using command down
  delay 0.15
  if (unix id of first process whose frontmost is true) is target then key code 36
end tell`;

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
  callback: (error: Error | null, stdout?: string) => void,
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
      nodeExecFile(file, args, (err, stdout) => cb(err, stdout));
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

  async pasteClipboardIntoActiveApp(opts: PasteOptions = {}): Promise<PasteResult> {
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
        ['-e', opts.thenEnter ? PASTE_THEN_RETURN_SCRIPT : PASTE_SCRIPT],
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

  private runScript(script: string): Promise<string> {
    return new Promise((resolve, reject) => {
      this.getExecFile()('osascript', ['-e', script], (err, stdout) => (err ? reject(err) : resolve(stdout ?? '')));
    });
  }

  async muteSystemAudio(): Promise<(() => Promise<void>) | null> {
    try {
      // "missing value" means the output has no mute switch, as with some USB audio interfaces.
      if ((await this.runScript('output muted of (get volume settings)')).trim() !== 'false') return null;
      await this.runScript('set volume with output muted');
      return () => this.unmuteSystemAudio();
    } catch {
      return null;
    }
  }

  async unmuteSystemAudio(): Promise<void> {
    await this.runScript('set volume without output muted');
  }
}

export function createDarwinPlatformAdapter(deps: DarwinPlatformDeps = {}): DesktopPlatformAdapter {
  return new DarwinPlatformAdapter(deps);
}

// ============================================================
// MODULE: main/platform/types
// Purpose: Cross-platform native OS adapter contract (Win32 / macOS / Linux)
// for app chrome, clipboard auto-paste, accessibility checks, and PTT key polling.
// ============================================================

export interface PasteResult {
  pasted: boolean;
  accessibilityGranted: boolean;
  reason?: string;
}

export interface DesktopPlatformAdapter {
  readonly platform: 'win32' | 'darwin' | 'linux';
  initAppChrome(): void;
  pasteClipboardIntoActiveApp(): Promise<PasteResult>;
  isShortcutKeyPhysicallyDown(accelerator: string): boolean | null;
  checkAccessibilityPermission(promptIfNeeded: boolean): boolean;
}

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

export interface PasteOptions {
  /** Press Enter once the paste has landed, unless the user has switched windows by then. */
  thenEnter?: boolean;
}

export interface DesktopPlatformAdapter {
  readonly platform: 'win32' | 'darwin' | 'linux';
  initAppChrome(): void;
  pasteClipboardIntoActiveApp(opts?: PasteOptions): Promise<PasteResult>;
  isShortcutKeyPhysicallyDown(accelerator: string): boolean | null;
  checkAccessibilityPermission(promptIfNeeded: boolean): boolean;
  /** Mutes the speakers and returns how to undo it, or null when they were already muted or can't be. */
  muteSystemAudio(): Promise<(() => Promise<void>) | null>;
  /** Unmutes the current speakers. Only for cleaning up after a crash. */
  unmuteSystemAudio(): Promise<void>;
}

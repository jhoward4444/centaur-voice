import { describe, expect, it, vi } from 'vitest';
import { createDarwinPlatformAdapter, DarwinPlatformAdapter } from '../src/main/platform/darwin.js';

describe('platform-darwin', () => {
  it('hides dock icon in initAppChrome() and handles missing dock gracefully', () => {
    const hide = vi.fn();
    const adapter = createDarwinPlatformAdapter({
      app: { dock: { hide } },
    });

    expect(adapter.platform).toBe('darwin');
    adapter.initAppChrome();
    expect(hide).toHaveBeenCalledTimes(1);

    const noDockAdapter = new DarwinPlatformAdapter({});
    expect(() => noDockAdapter.initAppChrome()).not.toThrow();
  });

  it('delegates checkAccessibilityPermission to systemPreferences.isTrustedAccessibilityClient', () => {
    const isTrustedAccessibilityClient = vi.fn((prompt: boolean) => prompt);
    const adapter = createDarwinPlatformAdapter({
      systemPreferences: { isTrustedAccessibilityClient },
    });

    expect(adapter.checkAccessibilityPermission(false)).toBe(false);
    expect(adapter.checkAccessibilityPermission(true)).toBe(true);
    expect(isTrustedAccessibilityClient).toHaveBeenNthCalledWith(1, false);
    expect(isTrustedAccessibilityClient).toHaveBeenNthCalledWith(2, true);
  });

  it('returns accessibilityGranted: false without invoking osascript when Accessibility is denied', async () => {
    const execFile = vi.fn();
    const adapter = createDarwinPlatformAdapter({
      systemPreferences: { isTrustedAccessibilityClient: () => false },
      execFile,
    });

    const res = await adapter.pasteClipboardIntoActiveApp();
    expect(res.pasted).toBe(false);
    expect(res.accessibilityGranted).toBe(false);
    expect(res.reason).toContain('Accessibility');
    expect(execFile).not.toHaveBeenCalled();
  });

  it('invokes osascript Cmd+V when Accessibility is granted', async () => {
    const execFile = vi.fn((file: string, args: string[], cb: (err: Error | null) => void) => {
      expect(file).toBe('osascript');
      expect(args).toEqual(['-e', 'tell application "System Events" to keystroke "v" using command down']);
      cb(null);
    });

    const adapter = createDarwinPlatformAdapter({
      systemPreferences: { isTrustedAccessibilityClient: () => true },
      execFile,
    });

    const res = await adapter.pasteClipboardIntoActiveApp();
    expect(res).toEqual({ pasted: true, accessibilityGranted: true });
    expect(execFile).toHaveBeenCalledTimes(1);
  });

  it('reports pasted: false if osascript returns an execution error', async () => {
    const execFile = vi.fn((_file: string, _args: string[], cb: (err: Error | null) => void) => {
      cb(new Error('osascript failed'));
    });

    const adapter = createDarwinPlatformAdapter({
      systemPreferences: { isTrustedAccessibilityClient: () => true },
      execFile,
    });

    const res = await adapter.pasteClipboardIntoActiveApp();
    expect(res).toEqual({
      pasted: false,
      accessibilityGranted: true,
      reason: 'osascript failed',
    });
  });

  it('returns null for isShortcutKeyPhysicallyDown() to enable tap-toggle fallback on macOS', () => {
    const adapter = createDarwinPlatformAdapter();
    expect(adapter.isShortcutKeyPhysicallyDown('Ctrl+Shift+Space')).toBeNull();
  });
});

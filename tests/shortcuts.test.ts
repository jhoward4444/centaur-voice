import { beforeEach, describe, expect, it, vi } from 'vitest';

const os = vi.hoisted(() => ({ held: new Map<string, () => void>(), taken: new Set<string>() }));
vi.mock('electron', () => ({
  globalShortcut: {
    register: (key: string, cb: () => void) => {
      if (os.taken.has(key) || os.held.has(key)) return false;
      os.held.set(key, cb);
      return true;
    },
    unregister: (key: string) => os.held.delete(key),
    unregisterAll: () => os.held.clear(),
  },
}));

import { ShortcutsController } from '../src/main/shortcuts.js';

describe('cancel shortcut', () => {
  let state: 'idle' | 'recording';
  const onCancelRecording = vi.fn();
  const create = () =>
    new ShortcutsController({ isShortcutKeyPhysicallyDown: () => null } as never, {
      getRecordingState: () => state,
      onStartRecording: () => true,
      onStopRecording: () => {},
      onCancelRecording,
    });

  beforeEach(() => {
    os.held.clear();
    os.taken.clear();
    onCancelRecording.mockClear();
    state = 'idle';
  });

  it('replaces Escape and is held only while recording', () => {
    const shortcuts = create();
    shortcuts.apply('Alt+Space', '', 'Ctrl+Alt+X');
    expect([...os.held.keys()]).toEqual(['Alt+Space']);
    state = 'recording';
    shortcuts.setCancelActive(true);
    expect(os.held.has('Escape')).toBe(false);
    os.held.get('Ctrl+Alt+X')!();
    expect(onCancelRecording).toHaveBeenCalledOnce();
    shortcuts.setCancelActive(false);
    expect(os.held.has('Ctrl+Alt+X')).toBe(false);
  });

  it('takes effect when changed mid-recording and can be disabled', () => {
    const shortcuts = create();
    state = 'recording';
    shortcuts.apply('Alt+Space', '', 'Escape');
    expect(os.held.has('Escape')).toBe(true);
    shortcuts.apply('Alt+Space', '', '');
    expect([...os.held.keys()]).toEqual(['Alt+Space']);
  });

  it('reports conflicts without breaking the other shortcuts', () => {
    const shortcuts = create();
    expect(shortcuts.apply('Alt+Space', '', 'Alt+Space')).toMatchObject({ toggleRegistered: true, cancelError: expect.stringContaining('Toggle') });
    os.taken.add('Ctrl+Alt+X');
    expect(shortcuts.apply('Alt+Space', '', 'Ctrl+Alt+X').cancelError).toContain('already in use');
  });
});

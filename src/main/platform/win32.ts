// ============================================================
// MODULE: main/platform/win32
// Purpose: Windows native adapter via `koffi` (`user32.dll` `SendInput` & `GetAsyncKeyState`)
// for <1ms Ctrl+V paste injection and 25ms Push-to-Talk key-release polling.
// ============================================================

import { createRequire } from 'node:module';
import type { DesktopPlatformAdapter, PasteResult } from './types.js';

const INPUT_KEYBOARD = 1;
const KEYEVENTF_KEYUP = 0x0002;

const VK_SHIFT = 0x10;
const VK_CONTROL = 0x11;
const VK_MENU = 0x12;
const VK_LWIN = 0x5b;
const VK_RWIN = 0x5c;
const VK_V = 0x56;

const MODIFIER_WAIT_VKS = [VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN] as const;

interface Win32Bindings {
  inputSize: number;
  SendInput: (cInputs: number, pInputs: unknown[], cbSize: number) => number;
  GetAsyncKeyState: (vKey: number) => number;
}

let cachedBindings: Win32Bindings | null = null;

function getWin32Bindings(): Win32Bindings {
  if (cachedBindings) return cachedBindings;

  const req = createRequire(import.meta.url);
  const koffi = req('koffi') as typeof import('koffi');

  const MOUSEINPUT = koffi.struct('MOUSEINPUT', {
    dx: 'long',
    dy: 'long',
    mouseData: 'uint32',
    dwFlags: 'uint32',
    time: 'uint32',
    dwExtraInfo: 'uintptr_t',
  });

  const KEYBDINPUT = koffi.struct('KEYBDINPUT', {
    wVk: 'uint16',
    wScan: 'uint16',
    dwFlags: 'uint32',
    time: 'uint32',
    dwExtraInfo: 'uintptr_t',
  });

  const HARDWAREINPUT = koffi.struct('HARDWAREINPUT', {
    uMsg: 'uint32',
    wParamL: 'uint16',
    wParamH: 'uint16',
  });

  const INPUT_UNION = koffi.union('INPUT_UNION', {
    mi: MOUSEINPUT,
    ki: KEYBDINPUT,
    hi: HARDWAREINPUT,
  });

  const INPUT = koffi.struct('INPUT', {
    type: 'uint32',
    u: INPUT_UNION,
  });

  const inputSize = koffi.sizeof(INPUT);
  const user32 = koffi.load('user32.dll');
  const SendInput = user32.func('uint32 __stdcall SendInput(uint32 cInputs, INPUT *pInputs, int cbSize)');
  const GetAsyncKeyState = user32.func('int16 __stdcall GetAsyncKeyState(int vKey)');

  cachedBindings = {
    inputSize,
    SendInput: (cInputs, pInputs, cbSize) => Number(SendInput(cInputs, pInputs, cbSize)),
    GetAsyncKeyState: (vKey) => Number(GetAsyncKeyState(vKey)),
  };
  return cachedBindings;
}

export function verifyWin32Koffi(): { ok: boolean; inputSize: number; error?: string } {
  try {
    const b = getWin32Bindings();
    return {
      ok: b.inputSize === 40 || process.arch !== 'x64',
      inputSize: b.inputSize,
    };
  } catch (err) {
    return {
      ok: false,
      inputSize: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function mapAcceleratorToVirtualKey(accelerator: string): number | null {
  const parts = accelerator
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;

  const key = parts[parts.length - 1]!.toLowerCase();

  if (key === 'space' || key === 'spacebar') return 0x20;
  if (key === 'tab') return 0x09;
  if (key === 'enter' || key === 'return') return 0x0d;
  if (key === 'backspace') return 0x08;
  if (key === 'escape' || key === 'esc') return 0x1b;
  if (key === 'insert') return 0x2d;
  if (key === 'delete' || key === 'del') return 0x2e;
  if (key === 'home') return 0x24;
  if (key === 'end') return 0x23;
  if (key === 'pageup') return 0x21;
  if (key === 'pagedown') return 0x22;
  if (key === 'up') return 0x26;
  if (key === 'down') return 0x28;
  if (key === 'left') return 0x25;
  if (key === 'right') return 0x27;
  if (key === 'capslock') return 0x14;
  if (key === 'numlock') return 0x90;
  if (key === 'scrolllock') return 0x91;
  if (key === 'pause') return 0x13;
  if (key === 'printscreen') return 0x2c;

  if (/^[a-z]$/.test(key)) {
    return key.toUpperCase().charCodeAt(0);
  }
  if (/^[0-9]$/.test(key)) {
    return key.charCodeAt(0);
  }
  const fMatch = /^f([1-9]|1[0-9]|2[0-4])$/.exec(key);
  if (fMatch) {
    return 0x70 + (Number(fMatch[1]) - 1);
  }
  const numMatch = /^num([0-9])$/.exec(key);
  if (numMatch) {
    return 0x60 + Number(numMatch[1]);
  }

  switch (key) {
    case ';':
    case 'semicolon':
      return 0xba;
    case '=':
    case 'equal':
      return 0xbb;
    case ',':
    case 'comma':
      return 0xbc;
    case '-':
    case 'minus':
      return 0xbd;
    case '.':
    case 'period':
      return 0xbe;
    case '/':
    case 'slash':
      return 0xbf;
    case '`':
    case 'backquote':
      return 0xc0;
    case '[':
    case 'bracketleft':
      return 0xdb;
    case '\\':
    case 'backslash':
      return 0xdc;
    case ']':
    case 'bracketright':
      return 0xdd;
    case "'":
    case 'quote':
      return 0xde;
    default:
      return null;
  }
}

function keyInputEvent(wVk: number, dwFlags: number) {
  return {
    type: INPUT_KEYBOARD,
    u: {
      ki: {
        wVk,
        wScan: 0,
        dwFlags,
        time: 0,
        dwExtraInfo: 0,
      },
    },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class Win32PlatformAdapter implements DesktopPlatformAdapter {
  readonly platform = 'win32' as const;

  initAppChrome(): void {
    // Windows taskbar hiding is configured via `skipTaskbar: true` on each BrowserWindow.
  }

  checkAccessibilityPermission(_promptIfNeeded: boolean): boolean {
    return true;
  }

  async pasteClipboardIntoActiveApp(): Promise<PasteResult> {
    try {
      const { inputSize, SendInput, GetAsyncKeyState } = getWin32Bindings();

      // Wait up to 120ms for user's shortcut modifiers (Alt/Shift/Win) to release cleanly
      // so Ctrl+V isn't turned into Alt+Ctrl+V or Shift+Ctrl+V.
      const deadline = Date.now() + 120;
      while (Date.now() < deadline) {
        const anyModifierHeld = MODIFIER_WAIT_VKS.some((vk) => (GetAsyncKeyState(vk) & 0x8000) !== 0);
        if (!anyModifierHeld) break;
        await sleep(10);
      }

      const events = [
        keyInputEvent(VK_CONTROL, 0),
        keyInputEvent(VK_V, 0),
        keyInputEvent(VK_V, KEYEVENTF_KEYUP),
        keyInputEvent(VK_CONTROL, KEYEVENTF_KEYUP),
      ];

      const sent = SendInput(events.length, events, inputSize);
      if (sent !== events.length) {
        return {
          pasted: false,
          accessibilityGranted: true,
          reason: `SendInput injected ${sent}/${events.length} keyboard events.`,
        };
      }
      return { pasted: true, accessibilityGranted: true };
    } catch (err) {
      return {
        pasted: false,
        accessibilityGranted: true,
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  }

  isShortcutKeyPhysicallyDown(accelerator: string): boolean | null {
    const vk = mapAcceleratorToVirtualKey(accelerator);
    if (vk === null) return null;
    try {
      const { GetAsyncKeyState } = getWin32Bindings();
      return (GetAsyncKeyState(vk) & 0x8000) !== 0;
    } catch {
      return null;
    }
  }
}

export function createWin32PlatformAdapter(): DesktopPlatformAdapter {
  return new Win32PlatformAdapter();
}

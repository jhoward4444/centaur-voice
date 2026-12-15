import { Keyboard, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

export interface KeycapBadgeProps {
  label: string;
}

export function KeycapBadge({ label }: KeycapBadgeProps) {
  return (
    <kbd
      className="cv-mono inline-flex items-center justify-center rounded-[4px]"
      style={{
        padding: '2px 6px',
        fontSize: '11px',
        lineHeight: 1.3,
        color: 'var(--cv-text-primary)',
        backgroundColor: '#18181b',
        border: '1px solid rgba(255, 255, 255, 0.12)',
      }}
    >
      {label}
    </kbd>
  );
}

const MODIFIER_CODES = new Set([
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'ShiftLeft',
  'ShiftRight',
  'MetaLeft',
  'MetaRight',
]);

function mapKeyboardCodeToAcceleratorKey(e: KeyboardEvent): string | null {
  const { code, key } = e;
  if (MODIFIER_CODES.has(code)) return null;

  if (code === 'Space') return 'Space';
  if (code === 'Tab') return 'Tab';
  if (code === 'Enter' || code === 'NumpadEnter') return 'Enter';
  if (code === 'Backspace') return 'Backspace';
  if (code === 'Insert') return 'Insert';
  if (code === 'Delete') return 'Delete';
  if (code === 'Home') return 'Home';
  if (code === 'End') return 'End';
  if (code === 'PageUp') return 'PageUp';
  if (code === 'PageDown') return 'PageDown';
  if (code === 'ArrowUp') return 'Up';
  if (code === 'ArrowDown') return 'Down';
  if (code === 'ArrowLeft') return 'Left';
  if (code === 'ArrowRight') return 'Right';

  if (/^Key([A-Z])$/.test(code)) {
    return code.slice(3);
  }
  if (/^Digit([0-9])$/.test(code)) {
    return code.slice(5);
  }
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) {
    return code;
  }

  switch (code) {
    case 'Backquote':
      return '`';
    case 'Minus':
      return '-';
    case 'Equal':
      return '=';
    case 'BracketLeft':
      return '[';
    case 'BracketRight':
      return ']';
    case 'Backslash':
      return '\\';
    case 'Semicolon':
      return ';';
    case 'Quote':
      return "'";
    case 'Comma':
      return ',';
    case 'Period':
      return '.';
    case 'Slash':
      return '/';
    default:
      break;
  }

  if (/^[a-zA-Z0-9]$/.test(key)) {
    return key.toUpperCase();
  }
  return null;
}

export interface KeycapRecorderProps {
  value: string;
  onChange: (nextShortcut: string) => void;
  presets?: readonly string[];
  platform?: NodeJS.Platform;
  onCaptureActiveChange?: (active: boolean) => void;
}

export function KeycapRecorder({
  value,
  onChange,
  presets = [],
  platform = 'win32',
  onCaptureActiveChange,
}: KeycapRecorderProps) {
  const [listening, setListening] = useState(false);
  const [heldMods, setHeldMods] = useState<string[]>([]);
  const [hint, setHint] = useState<string | null>(null);
  const captureRef = useRef<HTMLButtonElement | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onCaptureRef = useRef(onCaptureActiveChange);
  onCaptureRef.current = onCaptureActiveChange;

  const stopListening = () => {
    setListening(false);
    setHeldMods([]);
    setHint(null);
    onCaptureRef.current?.(false);
  };

  useEffect(() => {
    return () => {
      onCaptureRef.current?.(false);
    };
  }, []);

  useEffect(() => {
    if (!listening) return;

    const extractModifiers = (e: KeyboardEvent): string[] => {
      const mods: string[] = [];
      if (e.ctrlKey || e.code === 'ControlLeft' || e.code === 'ControlRight') mods.push('Ctrl');
      if (e.altKey || e.code === 'AltLeft' || e.code === 'AltRight') mods.push('Alt');
      if (e.shiftKey || e.code === 'ShiftLeft' || e.code === 'ShiftRight') mods.push('Shift');
      if (e.metaKey || e.code === 'MetaLeft' || e.code === 'MetaRight') {
        mods.push(platform === 'darwin' ? 'Command' : 'Super');
      }
      return mods;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        stopListening();
        return;
      }

      const mods = extractModifiers(e);
      setHeldMods(mods);
      setHint(null);

      const primary = mapKeyboardCodeToAcceleratorKey(e);
      if (!primary) {
        return;
      }

      const isFunctionKey = /^F([1-9]|1[0-9]|2[0-4])$/.test(primary);
      if (mods.length === 0 && !isFunctionKey) {
        setHint('Hold Ctrl, Alt, or Shift + key');
        return;
      }

      const accelerator = [...mods, primary].join('+');
      stopListening();
      onChangeRef.current(accelerator);
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const mods: string[] = [];
      if (e.ctrlKey) mods.push('Ctrl');
      if (e.altKey) mods.push('Alt');
      if (e.shiftKey) mods.push('Shift');
      if (e.metaKey) mods.push(platform === 'darwin' ? 'Command' : 'Super');
      setHeldMods(mods);
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (captureRef.current && !captureRef.current.contains(e.target as Node)) {
        stopListening();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('keyup', handleKeyUp, true);
    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('keyup', handleKeyUp, true);
      document.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [listening, platform]);

  const tokens = value
    .split('+')
    .map((t) => t.trim())
    .filter(Boolean);

  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex items-center gap-1.5">
        <button
          ref={captureRef}
          type="button"
          onClick={() => {
            if (listening) {
              stopListening();
            } else {
              setHint(null);
              setHeldMods([]);
              setListening(true);
              onCaptureRef.current?.(true);
            }
          }}
          className="flex cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 transition-colors duration-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
          style={{
            height: '30px',
            minWidth: '188px',
            backgroundColor: listening ? 'var(--cv-bg-control-hover)' : 'var(--cv-bg-elevated)',
            border: listening
              ? '1px solid var(--cv-border-strong)'
              : '1px solid var(--cv-border-default)',
          }}
        >
          <Keyboard
            size={13}
            strokeWidth={1.75}
            className="shrink-0"
            style={{ color: listening ? 'var(--cv-text-primary)' : 'var(--cv-text-muted)' }}
          />
          {listening ? (
            heldMods.length > 0 ? (
              <span className="flex items-center gap-1">
                {heldMods.map((mod) => (
                  <KeycapBadge key={mod} label={mod} />
                ))}
                <span style={{ fontSize: '11px', color: 'var(--cv-text-secondary)' }}>+ key…</span>
              </span>
            ) : (
              <span style={{ fontSize: '11.5px', color: 'var(--cv-text-primary)' }}>
                {hint ?? 'Press key chord…'}
              </span>
            )
          ) : tokens.length > 0 ? (
            <span className="flex items-center gap-1">
              {tokens.map((tok, idx) => (
                <KeycapBadge key={`${tok}-${idx}`} label={tok} />
              ))}
            </span>
          ) : (
            <span style={{ fontSize: '11.5px', color: 'var(--cv-text-muted)' }}>
              Click to record
            </span>
          )}
        </button>

        {value ? (
          <button
            type="button"
            title="Clear shortcut"
            aria-label="Clear shortcut"
            onClick={() => {
              stopListening();
              onChange('');
            }}
            className="flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[6px] transition-colors duration-100 hover:bg-[#222226] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
            style={{
              backgroundColor: 'var(--cv-bg-elevated)',
              border: '1px solid var(--cv-border-default)',
              color: 'var(--cv-text-secondary)',
            }}
          >
            <X size={13} strokeWidth={1.75} />
          </button>
        ) : null}
      </div>

      {presets.length > 0 ? (
        <div className="flex flex-wrap items-center justify-end gap-1">
          {presets.map((preset) => {
            const isCurrent = preset.toLowerCase() === value.toLowerCase();
            return (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  stopListening();
                  onChange(preset);
                }}
                className="cv-mono cursor-pointer rounded-[4px] px-1.5 py-0.5 transition-colors duration-100 hover:bg-[#222226] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
                style={{
                  fontSize: '10.5px',
                  color: isCurrent ? 'var(--cv-text-primary)' : 'var(--cv-text-muted)',
                  backgroundColor: isCurrent ? 'rgba(255, 255, 255, 0.08)' : 'transparent',
                  border: '1px solid var(--cv-border-subtle)',
                }}
              >
                {preset}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

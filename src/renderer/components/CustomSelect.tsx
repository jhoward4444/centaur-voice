import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface CustomSelectOption<T extends string = string> {
  value: T;
  label: string;
  meta?: string;
  disabled?: boolean;
}

export interface CustomSelectProps<T extends string = string> {
  value: T;
  options: readonly CustomSelectOption<T>[];
  onChange: (value: T) => void;
  placeholder?: string;
  disabled?: boolean;
  minWidth?: number;
  ariaLabel?: string;
}

export function CustomSelect<T extends string = string>({
  value,
  options,
  onChange,
  placeholder = 'Select…',
  disabled = false,
  minWidth = 200,
  ariaLabel,
}: CustomSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();

  const selected = options.find((opt) => opt.value === value);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;

    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const estimatedItemHeight = 30;
      const estimatedMenuHeight = Math.min(220, options.length * estimatedItemHeight + 8);
      const spaceBelow = window.innerHeight - rect.bottom - 8;
      const spaceAbove = rect.top - 8;
      const openUpward = spaceBelow < Math.min(estimatedMenuHeight, 150) && spaceAbove > spaceBelow;

      const maxHeight = Math.max(
        96,
        Math.min(240, openUpward ? spaceAbove : spaceBelow),
      );
      const actualHeight = Math.min(estimatedMenuHeight, maxHeight);
      const width = Math.max(rect.width, minWidth);
      const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
      const top = openUpward
        ? Math.max(8, rect.top - actualHeight - 4)
        : Math.min(window.innerHeight - actualHeight - 8, rect.bottom + 4);

      setMenuPos({ top, left, width, maxHeight });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, options.length, minWidth]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => {
          if (!disabled) setOpen((prev) => !prev);
        }}
        className="flex cursor-pointer items-center justify-between gap-2 rounded-[6px] px-2.5 text-left transition-colors duration-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25 disabled:cursor-not-allowed disabled:opacity-50"
        style={{
          height: '30px',
          minWidth: `${minWidth}px`,
          maxWidth: '280px',
          backgroundColor: open ? 'var(--cv-bg-control-hover)' : 'var(--cv-bg-elevated)',
          border: open ? '1px solid var(--cv-border-strong)' : '1px solid var(--cv-border-default)',
          color: selected ? 'var(--cv-text-primary)' : 'var(--cv-text-muted)',
          fontSize: '12px',
          fontWeight: 500,
        }}
      >
        <span className="truncate">{selected ? selected.label : placeholder}</span>
        <ChevronDown
          size={13}
          strokeWidth={1.75}
          className="shrink-0 transition-transform duration-150"
          style={{
            color: 'var(--cv-text-secondary)',
            transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
          }}
        />
      </button>

      {open && menuPos
        ? createPortal(
            <div
              ref={menuRef}
              id={listboxId}
              role="listbox"
              className="fixed z-50 overflow-y-auto rounded-[8px] p-1"
              style={{
                top: `${menuPos.top}px`,
                left: `${menuPos.left}px`,
                width: `${menuPos.width}px`,
                maxHeight: `${menuPos.maxHeight}px`,
                backgroundColor: '#18181b',
                border: '1px solid var(--cv-border-strong)',
                boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
              }}
            >
              {options.length === 0 ? (
                <div
                  className="px-2.5 py-2"
                  style={{ fontSize: '11.5px', color: 'var(--cv-text-muted)' }}
                >
                  No options available
                </div>
              ) : (
                options.map((opt) => {
                  const active = opt.value === value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={active}
                      disabled={opt.disabled}
                      onClick={() => {
                        if (opt.disabled) return;
                        onChange(opt.value);
                        setOpen(false);
                        triggerRef.current?.focus();
                      }}
                      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[5px] px-2 py-1.5 text-left transition-colors duration-75 hover:bg-[#222226] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25 disabled:cursor-not-allowed disabled:opacity-45"
                      style={{
                        backgroundColor: active ? 'rgba(255, 255, 255, 0.06)' : 'transparent',
                        color: active ? 'var(--cv-text-primary)' : 'var(--cv-text-secondary)',
                        fontSize: '12px',
                        fontWeight: active ? 500 : 400,
                      }}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                          {active ? (
                            <Check size={12} strokeWidth={2} style={{ color: 'var(--cv-text-primary)' }} />
                          ) : null}
                        </span>
                        <span className="truncate">{opt.label}</span>
                      </span>
                      {opt.meta ? (
                        <span
                          className="cv-mono shrink-0"
                          style={{ fontSize: '10.5px', color: 'var(--cv-text-muted)' }}
                        >
                          {opt.meta}
                        </span>
                      ) : null}
                    </button>
                  );
                })
              )}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

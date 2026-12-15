export interface SegmentedOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
  title?: string;
}

export interface SegmentedControlProps<T extends string = string> {
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
  ariaLabel?: string;
}

export function SegmentedControl<T extends string = string>({
  value,
  options,
  onChange,
  ariaLabel,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="inline-flex items-center rounded-[6px] p-[2px]"
      style={{
        backgroundColor: 'var(--cv-bg-sidebar)',
        border: '1px solid var(--cv-border-default)',
      }}
    >
      {options.map((opt) => {
        const active = opt.value === value && !opt.disabled;
        const isDisabled = Boolean(opt.disabled);
        return (
          <span
            key={opt.value}
            title={opt.title}
            className={isDisabled ? 'inline-flex cursor-not-allowed' : 'inline-flex'}
          >
            <button
              type="button"
              role="radio"
              aria-checked={active}
              aria-disabled={isDisabled}
              disabled={isDisabled}
              onClick={() => {
                if (!isDisabled && !active) onChange(opt.value);
              }}
              className={`rounded-[4px] px-2.5 transition-colors duration-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25 ${
                isDisabled ? 'pointer-events-none opacity-40' : 'cursor-pointer'
              }`}
              style={{
                height: '24px',
                minWidth: '48px',
                fontSize: '11.5px',
                fontWeight: 500,
                color: isDisabled
                  ? 'var(--cv-text-muted)'
                  : active
                    ? 'var(--cv-text-primary)'
                    : 'var(--cv-text-secondary)',
                backgroundColor: active ? 'var(--cv-bg-control-hover)' : 'transparent',
                border: active ? '1px solid rgba(255, 255, 255, 0.12)' : '1px solid transparent',
              }}
            >
              {opt.label}
            </button>
          </span>
        );
      })}
    </div>
  );
}

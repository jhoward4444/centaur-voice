export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}

export function Switch({ checked, onChange, disabled = false, ariaLabel }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className="relative inline-flex shrink-0 cursor-pointer items-center rounded-full transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25 disabled:cursor-not-allowed disabled:opacity-45"
      style={{
        width: '32px',
        height: '18px',
        padding: '2px',
        backgroundColor: checked ? '#f4f4f5' : '#27272a',
        border: checked ? '1px solid #f4f4f5' : '1px solid rgba(255, 255, 255, 0.08)',
      }}
    >
      <span
        className="pointer-events-none block rounded-full transition-transform duration-150"
        style={{
          width: '12px',
          height: '12px',
          backgroundColor: checked ? '#09090b' : '#a1a1aa',
          transform: checked ? 'translateX(14px)' : 'translateX(0px)',
        }}
      />
    </button>
  );
}

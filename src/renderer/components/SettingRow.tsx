import type { ReactNode } from 'react';

export interface SettingRowProps {
  label: string;
  description?: string;
  children: ReactNode;
  below?: ReactNode;
  noBorder?: boolean;
  align?: 'center' | 'start';
}

export function SettingRow({
  label,
  description,
  children,
  below,
  noBorder = false,
  align = 'center',
}: SettingRowProps) {
  return (
    <div
      style={{
        padding: '11px 0',
        borderBottom: noBorder ? 'none' : '1px solid var(--cv-border-subtle)',
      }}
    >
      <div
        className={`flex justify-between gap-4 ${align === 'start' ? 'items-start' : 'items-center'}`}
      >
        <div className="min-w-0 flex-1">
          <div
            style={{
              fontSize: '12.5px',
              fontWeight: 500,
              color: 'var(--cv-text-primary)',
              lineHeight: 1.35,
            }}
          >
            {label}
          </div>
          {description ? (
            <div
              style={{
                marginTop: '2px',
                fontSize: '11.5px',
                lineHeight: 1.4,
                color: 'var(--cv-text-secondary)',
              }}
            >
              {description}
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">{children}</div>
      </div>
      {below ? <div className="mt-2">{below}</div> : null}
    </div>
  );
}

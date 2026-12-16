import type { ReactNode } from 'react';

interface AlertProps {
  variant?: 'error' | 'info' | 'success' | 'warning';
  title: string;
  detail?: string;
  children?: ReactNode;
}

const STYLES: Record<NonNullable<AlertProps['variant']>, string> = {
  error: 'border-danger/30 bg-danger-soft text-danger',
  warning: 'border-accent/30 bg-amber-50 text-accent-hover',
  info: 'border-line bg-surface-muted text-ink',
  success: 'border-success/30 bg-success-soft text-success',
};

export function Alert({ variant = 'error', title, detail, children }: AlertProps) {
  return (
    <div
      role={variant === 'error' ? 'alert' : 'status'}
      className={`flex flex-col gap-2 rounded-lg border px-4 py-3 text-sm ${STYLES[variant]}`}
    >
      <p className="font-heading text-base font-semibold">{title}</p>
      {detail && <p>{detail}</p>}
      {children}
    </div>
  );
}

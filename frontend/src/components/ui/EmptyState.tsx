import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

export interface EmptyStateProps {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export default function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'cs-glass-card flex flex-col items-center justify-center rounded-[20px] px-6 py-10 text-center',
        className
      )}
    >
      {icon ? (
        <div
          className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--cs-border)] bg-[var(--cs-surface-solid)] text-[var(--cs-logo-emerald)]"
          aria-hidden="true"
        >
          {icon}
        </div>
      ) : null}

      <h2 className="text-base font-semibold text-[var(--cs-navy)]">{title}</h2>

      {description ? (
        <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-[var(--cs-muted)]">
          {description}
        </p>
      ) : null}

      {action ? <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">{action}</div> : null}
    </div>
  );
}

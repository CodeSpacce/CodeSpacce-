import { AlertCircle } from 'lucide-react';

interface AuthErrorAlertProps {
  message?: string | null;
  variant?: 'error' | 'info';
}

export default function AuthErrorAlert({
  message,
  variant = 'error',
}: AuthErrorAlertProps) {
  if (!message) return null;

  const isError = variant === 'error';

  return (
    <div
      role={isError ? 'alert' : 'status'}
      className={`mt-3 flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-left text-xs leading-relaxed ${
        isError
          ? 'border-[var(--cs-coral)]/55 bg-[var(--cs-coral)]/10 text-[var(--cs-coral-text)]'
          : 'border-[var(--cs-border)] bg-[var(--cs-surface)] text-[var(--cs-muted)]'
      }`}
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

import { Check, Circle } from 'lucide-react';
import { evaluatePasswordStrength } from '../../utils/validation';

interface PasswordStrengthMeterProps {
  password: string;
}

const SEGMENT_COLORS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-[var(--cs-border)]',
  1: 'bg-[var(--cs-coral)]',
  2: 'bg-amber-500',
  3: 'bg-[var(--cs-emerald)]/75',
  4: 'bg-[var(--cs-logo-emerald)]',
};

const LABEL_COLORS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'text-[var(--cs-muted)]',
  1: 'text-[var(--cs-coral-text)]',
  2: 'text-amber-600 dark:text-amber-400',
  3: 'text-[var(--cs-logo-emerald)]',
  4: 'text-[var(--cs-logo-emerald)]',
};

export default function PasswordStrengthMeter({ password }: PasswordStrengthMeterProps) {
  if (!password) return null;

  const { score, label, checks } = evaluatePasswordStrength(password);
  const barColor = SEGMENT_COLORS[score];

  const rules = [
    { ok: checks.minLength, text: '8+ characters' },
    { ok: checks.hasUpper && checks.hasLower, text: 'Upper & lowercase' },
    { ok: checks.hasNumber, text: 'Number' },
    { ok: checks.hasSymbol, text: 'Symbol' },
  ];

  return (
    <div
      className="mb-3 rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] px-3 py-2.5 text-left"
      aria-live="polite"
    >
      <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-[var(--cs-muted)]">Password strength</span>
        <span className={`font-semibold ${LABEL_COLORS[score]}`}>{label}</span>
      </div>

      <div className="grid grid-cols-4 gap-1.5" role="progressbar" aria-valuenow={score} aria-valuemin={0} aria-valuemax={4} aria-label="Password strength">
        {[1, 2, 3, 4].map((step) => (
          <span
            key={step}
            className={`h-1.5 rounded-full transition-colors ${
              score >= step ? barColor : 'bg-[var(--cs-border)]'
            }`}
          />
        ))}
      </div>

      <ul className="mt-2 grid grid-cols-2 gap-x-2 gap-y-1 text-[11px]">
        {rules.map((rule) => (
          <li
            key={rule.text}
            className={`flex items-center gap-1.5 ${
              rule.ok ? 'text-[var(--cs-logo-emerald)]' : 'text-[var(--cs-muted)]'
            }`}
          >
            {rule.ok ? (
              <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
            ) : (
              <Circle className="h-2.5 w-2.5 shrink-0 opacity-50" aria-hidden="true" />
            )}
            <span>{rule.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

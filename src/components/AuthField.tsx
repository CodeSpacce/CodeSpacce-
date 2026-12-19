import { Eye, EyeOff, type LucideIcon } from 'lucide-react';
import { type InputHTMLAttributes, useId, useState } from 'react';

interface AuthFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label: string;
  icon: LucideIcon;
  error?: string;
  helperText?: string;
  isPassword?: boolean;
  heightClass?: string;
  animationClass?: string;
}

export default function AuthField({
  label,
  icon: Icon,
  error,
  helperText,
  isPassword = false,
  heightClass = 'h-[56px]',
  animationClass = '',
  className = '',
  ...inputProps
}: AuthFieldProps) {
  const inputId = useId();
  const errorId = `${inputId}-error`;
  const helperId = `${inputId}-helper`;
  const [showPassword, setShowPassword] = useState(false);

  const resolvedType = isPassword ? (showPassword ? 'text' : 'password') : inputProps.type ?? 'text';
  const describedBy = [error ? errorId : null, helperText ? helperId : null]
    .filter(Boolean)
    .join(' ') || undefined;

  return (
    <div className={`mb-2.5 text-left sm:mb-3 ${animationClass}`}>
      <label htmlFor={inputId} className="sr-only">
        {label}
      </label>

      <div className={`cs-field ${heightClass} ${error ? 'is-invalid' : ''}`}>
        <Icon className="cs-field-icon" aria-hidden="true" />
        <input
          id={inputId}
          {...inputProps}
          type={resolvedType}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          className={`h-full w-full min-w-0 bg-transparent text-[15px] text-[var(--cs-navy)] placeholder:text-[var(--cs-placeholder)] focus:outline-none sm:text-[16px] ${className}`}
        />

        {isPassword ? (
          <button
            type="button"
            onClick={() => setShowPassword((prev) => !prev)}
            aria-label={showPassword ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
            aria-pressed={showPassword}
            className="ml-auto inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--cs-muted)] transition-colors hover:text-[var(--cs-emerald)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--cs-coral)]"
          >
            {showPassword ? (
              <EyeOff className="h-[19px] w-[19px]" aria-hidden="true" />
            ) : (
              <Eye className="h-[19px] w-[19px]" aria-hidden="true" />
            )}
          </button>
        ) : null}
      </div>

      {helperText && !error ? (
        <p id={helperId} className="mt-1.5 px-1 text-xs text-[var(--cs-muted)]">
          {helperText}
        </p>
      ) : null}

      {error ? (
        <p id={errorId} role="alert" className="mt-1.5 px-1 text-xs font-medium text-[var(--cs-coral-text)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

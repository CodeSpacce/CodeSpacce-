import { Eye, EyeOff } from 'lucide-react';
import { forwardRef, type InputHTMLAttributes, type ReactNode, useId, useState } from 'react';
import { cn } from '../../utils/cn';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label?: string;
  hideLabel?: boolean;
  error?: string;
  helperText?: string;
  leftIcon?: ReactNode;
  rightElement?: ReactNode;
  isPassword?: boolean;
  heightClass?: string;
  containerClassName?: string;
}

const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    label,
    hideLabel = false,
    error,
    helperText,
    leftIcon,
    rightElement,
    isPassword = false,
    heightClass = 'h-12',
    containerClassName,
    className,
    type,
    ...inputProps
  },
  ref
) {
  const inputId = useId();
  const errorId = `${inputId}-error`;
  const helperId = `${inputId}-helper`;
  const [showPassword, setShowPassword] = useState(false);

  const resolvedType = isPassword ? (showPassword ? 'text' : 'password') : type ?? 'text';
  const describedBy =
    [error ? errorId : null, helperText && !error ? helperId : null]
      .filter(Boolean)
      .join(' ') || undefined;

  return (
    <div className={cn('text-left', containerClassName)}>
      {label ? (
        <label
          htmlFor={inputId}
          className={cn(
            hideLabel
              ? 'sr-only'
              : 'mb-1.5 block px-0.5 text-xs font-medium text-[var(--cs-muted)]'
          )}
        >
          {label}
        </label>
      ) : null}

      <div className={cn('cs-field', heightClass, error && 'is-invalid')}>
        {leftIcon ? (
          <span className="inline-flex shrink-0 text-[var(--cs-muted)]" aria-hidden="true">
            {leftIcon}
          </span>
        ) : null}

        <input
          ref={ref}
          id={inputId}
          {...inputProps}
          type={resolvedType}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          className={cn(
            'h-full w-full min-w-0 bg-transparent text-[15px] text-[var(--cs-navy)] placeholder:text-[var(--cs-placeholder)] focus:outline-none sm:text-[16px]',
            className
          )}
        />

        {isPassword ? (
          <button
            type="button"
            onClick={() => setShowPassword((prev) => !prev)}
            aria-label={
              showPassword
                ? `Hide ${(label ?? 'password').toLowerCase()}`
                : `Show ${(label ?? 'password').toLowerCase()}`
            }
            aria-pressed={showPassword}
            className="ml-auto inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--cs-muted)] transition-colors hover:text-[var(--cs-emerald)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--cs-coral)]"
          >
            {showPassword ? (
              <EyeOff className="h-[19px] w-[19px]" aria-hidden="true" />
            ) : (
              <Eye className="h-[19px] w-[19px]" aria-hidden="true" />
            )}
          </button>
        ) : rightElement ? (
          <span className="ml-auto inline-flex shrink-0 items-center">{rightElement}</span>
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
});

export default Input;

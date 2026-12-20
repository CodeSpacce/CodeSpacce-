import { type ButtonHTMLAttributes, forwardRef, type ReactNode } from 'react';
import type { ButtonSize, ButtonVariant } from '../../types/ui';
import { cn } from '../../utils/cn';
import Spinner from './Spinner';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  loadingText?: string;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  fullWidth?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'border border-[var(--cs-primary-border)] bg-[var(--cs-primary-glass)] text-[var(--cs-oat)] shadow-[inset_0_1px_0_rgba(247,244,240,0.36),0_12px_24px_-12px_rgba(26,123,107,0.52)] hover:bg-[var(--cs-primary-glass-hover)]',
  secondary:
    'border border-[var(--cs-border)] bg-[var(--cs-surface)] text-[var(--cs-navy)] shadow-[inset_0_1px_0_var(--cs-glass-highlight),0_8px_20px_-12px_rgba(31,36,35,0.14)] hover:border-[var(--cs-border-hover)] hover:text-[var(--cs-logo-emerald)]',
  ghost:
    'border border-transparent bg-transparent text-[var(--cs-muted)] hover:bg-[var(--cs-surface)] hover:text-[var(--cs-navy)]',
  danger:
    'border border-[var(--cs-coral)]/50 bg-[var(--cs-coral)]/15 text-[var(--cs-coral-text)] hover:bg-[var(--cs-coral)]/25',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-9 rounded-xl px-3.5 text-xs gap-1.5',
  md: 'h-11 rounded-[14px] px-4 text-sm gap-2',
  lg: 'h-[54px] rounded-[14px] px-5 text-[16px] gap-2.5',
};

const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    loadingText,
    leftIcon,
    rightIcon,
    fullWidth = false,
    disabled,
    type = 'button',
    className,
    children,
    ...props
  },
  ref
) {
  const isDisabled = disabled || loading;

  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex items-center justify-center font-medium backdrop-blur-[14px] transition-[background-color,border-color,color,transform,opacity] duration-200 active:translate-y-[1px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cs-coral)] disabled:pointer-events-none disabled:opacity-60',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        fullWidth && 'w-full',
        className
      )}
      {...props}
    >
      {loading ? (
        <>
          <Spinner size="sm" label={loadingText ?? 'Loading'} className="[&_svg]:text-current" />
          <span>{loadingText ?? children}</span>
        </>
      ) : (
        <>
          {leftIcon ? <span className="inline-flex shrink-0">{leftIcon}</span> : null}
          <span>{children}</span>
          {rightIcon ? <span className="inline-flex shrink-0">{rightIcon}</span> : null}
        </>
      )}
    </button>
  );
});

export default Button;

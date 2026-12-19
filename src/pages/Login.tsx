import { ArrowRight, Lock, Mail } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import AuthField from '../components/AuthField';
import { CodeSpaceMark, usePrimaryHover } from '../components/AuthShell';
import type { LoginErrors } from '../types/auth';
import { hasValidationErrors, validateLoginForm } from '../utils/validation';

export default function Login() {
  const setPrimaryHover = usePrimaryHover();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<LoginErrors>({});
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setStatusMessage(null);

    const nextErrors = validateLoginForm({ email, password });

    if (hasValidationErrors(nextErrors)) {
      setErrors(nextErrors);
      return;
    }

    setErrors({});
    setStatusMessage(
      'Frontend validation passed. Backend authentication is not connected in Phase 2.'
    );
  };

  return (
    <div className="flex flex-col items-center">
      <CodeSpaceMark className="cs-mark cs-rise h-12 w-12 sm:h-16 sm:w-16" />

      <h1 className="cs-rise cs-delay-1 mt-3 mb-1.5 text-[28px] font-bold leading-[1.05] tracking-[-0.03em] text-[var(--cs-navy)] sm:mt-5 sm:mb-2 sm:text-[40px]">
        Welcome back.
      </h1>

      <p className="cs-rise cs-delay-2 mb-5 text-[14.5px] text-[var(--cs-muted)] sm:mb-7 sm:text-[17px]">
        Sign in with your CodeSpacce credentials.
      </p>

      <form onSubmit={handleSubmit} noValidate className="w-full">
        <AuthField
          label="Email address"
          icon={Mail}
          type="email"
          name="email"
          autoComplete="email"
          placeholder="Email address"
          heightClass="h-[48px] sm:h-[56px]"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (errors.email) setErrors((prev) => ({ ...prev, email: undefined }));
          }}
          error={errors.email}
          animationClass="cs-rise cs-delay-3"
        />

        <AuthField
          label="CodeSpacce password"
          icon={Lock}
          isPassword
          name="password"
          autoComplete="current-password"
          placeholder="CodeSpacce password"
          helperText="Enter your CodeSpacce password (not your Gmail password)."
          heightClass="h-[48px] sm:h-[56px]"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (errors.password) setErrors((prev) => ({ ...prev, password: undefined }));
          }}
          error={errors.password}
          animationClass="cs-rise cs-delay-4"
        />

        <div className="cs-rise cs-delay-4 mt-1 flex justify-end">
          <a
            href="#forgot-password"
            onClick={(e) => {
              e.preventDefault();
              setStatusMessage('Password recovery is a placeholder in Phase 2.');
            }}
            className="text-[13px] text-[var(--cs-muted)] underline decoration-[var(--cs-coral)]/60 underline-offset-[3px] transition-colors hover:text-[var(--cs-logo-emerald)]"
          >
            Forgot password?
          </a>
        </div>

        <button
          type="submit"
          onPointerEnter={() => setPrimaryHover(true)}
          onPointerLeave={() => setPrimaryHover(false)}
          className="cs-primary cs-rise cs-delay-5 mt-4 sm:mt-5"
        >
          <span>Sign In</span>
          <ArrowRight className="cs-arrow" aria-hidden="true" />
        </button>

        {statusMessage ? (
          <p
            role="status"
            className="mt-3 rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] px-3.5 py-2.5 text-xs text-[var(--cs-muted)]"
          >
            {statusMessage}
          </p>
        ) : null}
      </form>

      <p className="cs-rise cs-delay-5 mt-4 text-[13.5px] text-[var(--cs-muted)] sm:mt-6 sm:text-[14px]">
        Don&apos;t have an account?{' '}
        <Link
          to="/register"
          className="font-medium text-[var(--cs-logo-emerald)] underline decoration-[var(--cs-coral)]/70 underline-offset-[3px] transition-colors hover:text-[var(--cs-navy)]"
        >
          Create an account.
        </Link>
      </p>
    </div>
  );
}

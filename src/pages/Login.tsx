import { ArrowRight, Lock, Mail } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import AuthField from '../components/AuthField';
import AuthShell, { CodeSpaceMark, usePrimaryHover } from '../components/AuthShell';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface LoginErrors {
  email?: string;
  password?: string;
}

function LoginForm() {
  const setPrimaryHover = usePrimaryHover();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<LoginErrors>({});
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setStatusMessage(null);

    const nextErrors: LoginErrors = {};
    const trimmedEmail = email.trim();

    if (!trimmedEmail) {
      nextErrors.email = 'Email address is required.';
    } else if (!EMAIL_PATTERN.test(trimmedEmail)) {
      nextErrors.email = 'Enter a valid email address.';
    }

    if (!password) {
      nextErrors.password = 'CodeSpacce password is required.';
    }

    if (Object.keys(nextErrors).length > 0) {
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
      <CodeSpaceMark />

      <h1 className="cs-rise cs-delay-1 mt-5 mb-2 text-[34px] font-bold leading-[1.05] tracking-[-0.03em] text-[var(--cs-navy)] sm:text-[40px]">
        Welcome back.
      </h1>

      <p className="cs-rise cs-delay-2 mb-7 text-[16px] text-[var(--cs-muted)] sm:text-[17px]">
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
          className="cs-primary cs-rise cs-delay-5 mt-5"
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

      <p className="cs-rise cs-delay-5 mt-6 text-[14px] text-[var(--cs-muted)]">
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

export default function Login() {
  return (
    <AuthShell
      headerAction={
        <>
          <span className="hidden sm:inline">New to CodeSpacce?</span>
          <Link to="/register" className="cs-pill-link">
            <span>Create account</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </>
      }
    >
      <LoginForm />
    </AuthShell>
  );
}

import { ArrowRight, Lock, Mail } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiClientError } from '../api/client';
import AuthField from '../components/AuthField';
import { CodeSpaceMark, usePrimaryHover } from '../components/AuthShell';
import AuthErrorAlert from '../components/auth/AuthErrorAlert';
import GoogleSignInButton from '../components/auth/GoogleSignInButton';
import { Spinner, useToast } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { authService } from '../services/authService';
import type { AuthRouteLocationState, LoginErrors } from '../types/auth';
import {
  hasValidationErrors,
  mapAuthErrorMessage,
  mapOAuthErrorParam,
  validateLoginForm,
} from '../utils/validation';

export default function Login() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { notify } = useToast();
  const setPrimaryHover = usePrimaryHover();
  const {
    authError,
    rememberedEmail,
    setRememberedEmail,
    setBackendSession,
    clearAuthError,
  } = useAuth();

  const routeState = location.state as AuthRouteLocationState | null;
  const oauthErrorParam = searchParams.get('oauth_error');
  const legacyOAuthError = searchParams.get('error');
  const oauthQueryError =
    mapOAuthErrorParam(oauthErrorParam) ??
    (legacyOAuthError ? `Google sign-in failed: ${legacyOAuthError}` : null);

  const [email, setEmail] = useState(() => rememberedEmail);
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(() => Boolean(rememberedEmail));
  const [errors, setErrors] = useState<LoginErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(
    () => routeState?.error ?? oauthQueryError ?? authError ?? null
  );
  const [needsVerificationEmail, setNeedsVerificationEmail] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(
    () => routeState?.notice ?? null
  );
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (routeState?.error) {
      setSubmitError(routeState.error);
    } else if (oauthQueryError) {
      setSubmitError(oauthQueryError);
    } else if (authError) {
      setSubmitError(authError);
    }
  }, [routeState?.error, oauthQueryError, authError]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;

    setSubmitError(null);
    setStatusMessage(null);
    setNeedsVerificationEmail(null);
    clearAuthError();

    const nextErrors = validateLoginForm({ email, password });
    if (hasValidationErrors(nextErrors)) {
      setErrors(nextErrors);
      return;
    }

    setErrors({});
    setRememberedEmail(rememberMe ? email.trim() : null);

    if (!authService.isBackendConfigured()) {
      const msg =
        'Backend authentication service is not configured (VITE_API_BASE_URL is unset). Connect the backend API or use local workspace preview routes.';
      setSubmitError(msg);
      notify({ variant: 'error', message: msg });
      return;
    }

    setIsSubmitting(true);
    try {
      const tokenData = await authService.login({
        email: email.trim(),
        password,
      });

      setBackendSession(tokenData);
      notify({ variant: 'success', message: 'Signed in successfully.' });
      navigate(routeState?.from || '/dashboard', { replace: true });
    } catch (error) {
      const friendly = mapAuthErrorMessage(error, 'login');
      if (error instanceof ApiClientError && error.status === 403) {
        setNeedsVerificationEmail(email.trim());
      }
      setSubmitError(friendly);
      notify({ variant: 'error', message: friendly });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGoogleError = (message: string) => {
    setSubmitError(message);
    notify({ variant: 'error', message });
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

      <form onSubmit={(e) => void handleSubmit(e)} noValidate className="w-full">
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
            if (submitError) setSubmitError(null);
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
            if (submitError) setSubmitError(null);
          }}
          error={errors.password}
          animationClass="cs-rise cs-delay-4"
        />

        <div className="cs-rise cs-delay-4 mt-1 flex items-center justify-between gap-2 text-[13px]">
          <label
            htmlFor="login-remember-email"
            className="inline-flex cursor-pointer items-center gap-2 text-[var(--cs-muted)] select-none"
          >
            <input
              id="login-remember-email"
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => {
                const checked = e.target.checked;
                setRememberMe(checked);
                if (!checked) setRememberedEmail(null);
              }}
              className="h-4 w-4 rounded border-[var(--cs-border)] accent-[var(--cs-emerald)]"
            />
            <span>Remember email</span>
          </label>

          <Link
            to="/forgot-password"
            className="text-[var(--cs-muted)] underline decoration-[var(--cs-coral)]/60 underline-offset-[3px] transition-colors hover:text-[var(--cs-logo-emerald)]"
          >
            Forgot password?
          </Link>
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          aria-busy={isSubmitting || undefined}
          onPointerEnter={() => setPrimaryHover(true)}
          onPointerLeave={() => setPrimaryHover(false)}
          className="cs-primary cs-rise cs-delay-5 mt-4 disabled:cursor-not-allowed disabled:opacity-65 sm:mt-5"
        >
          {isSubmitting ? (
            <>
              <Spinner size="sm" label="Signing in" className="[&_svg]:text-white" />
              <span>Signing In...</span>
            </>
          ) : (
            <>
              <span>Sign In</span>
              <ArrowRight className="cs-arrow" aria-hidden="true" />
            </>
          )}
        </button>

        <AuthErrorAlert message={submitError} variant="error" />
        {needsVerificationEmail ? (
          <div className="mt-2 text-center text-xs text-[var(--cs-muted)]">
            Email not verified yet?{' '}
            <button
              type="button"
              onClick={() =>
                navigate('/verify-otp', {
                  state: { email: needsVerificationEmail, demoFlow: false },
                })
              }
              className="font-semibold text-[var(--cs-logo-emerald)] underline underline-offset-2 hover:text-[var(--cs-navy)]"
            >
              Enter or resend verification OTP
            </button>
          </div>
        ) : null}
        <AuthErrorAlert message={statusMessage} variant="info" />
      </form>

      <div className="cs-rise cs-delay-5 my-4 flex w-full items-center gap-3 text-xs text-[var(--cs-muted)]">
        <span className="h-[1px] flex-1 bg-[var(--cs-border)]" aria-hidden="true" />
        <span>or</span>
        <span className="h-[1px] flex-1 bg-[var(--cs-border)]" aria-hidden="true" />
      </div>

      <div className="cs-rise cs-delay-5 w-full">
        <GoogleSignInButton intent="login" disabled={isSubmitting} onError={handleGoogleError} />
      </div>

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

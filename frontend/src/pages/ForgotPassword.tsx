import { ArrowLeft, ArrowRight, CheckCircle2, Mail } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import AuthField from '../components/AuthField';
import { CodeSpaceMark, usePrimaryHover } from '../components/AuthShell';
import AuthErrorAlert from '../components/auth/AuthErrorAlert';
import { Button, Spinner, useToast } from '../components/ui';
import { authService } from '../services/authService';
import type { ForgotPasswordErrors } from '../types/auth';
import {
  hasValidationErrors,
  mapAuthErrorMessage,
  validateForgotPasswordForm,
} from '../utils/validation';

export default function ForgotPassword() {
  const { notify } = useToast();
  const setPrimaryHover = usePrimaryHover();

  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<ForgotPasswordErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [showPreviewConfirmation, setShowPreviewConfirmation] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;

    setBackendError(null);
    setSuccessMessage(null);

    const nextErrors = validateForgotPasswordForm(email);
    if (hasValidationErrors(nextErrors)) {
      setErrors(nextErrors);
      return;
    }

    setErrors({});
    setIsSubmitting(true);

    try {
      if (!authService.isPasswordResetSupported()) {
        const message =
          'Backend API base URL (VITE_API_BASE_URL) is not configured, so no reset email could be sent.';
        setBackendError(message);
        notify({ variant: 'warning', message: 'Configure VITE_API_BASE_URL to reach /auth/forgot-password.' });
        return;
      }

      const res = await authService.forgotPassword(email.trim());
      setSuccessMessage(res.message);
      setShowPreviewConfirmation(true);
      notify({ variant: 'success', message: res.message });
    } catch (error) {
      const friendly = mapAuthErrorMessage(error, 'session');
      setBackendError(friendly);
      notify({ variant: 'error', message: friendly });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (showPreviewConfirmation) {
    return (
      <div className="flex flex-col items-center">
        <CodeSpaceMark className="cs-mark cs-rise h-12 w-12 sm:h-16 sm:w-16" />

        <div className="cs-rise cs-delay-1 mt-5 inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--cs-border)] bg-[var(--cs-surface)] text-[var(--cs-logo-emerald)]">
          <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
        </div>

        <h1 className="cs-rise cs-delay-1 mt-4 mb-1.5 text-[26px] font-bold leading-[1.08] tracking-[-0.03em] text-[var(--cs-navy)] sm:text-[34px]">
          {successMessage ? 'Check your email' : 'Reset Confirmation UI'}
        </h1>

        <p className="cs-rise cs-delay-2 mb-4 max-w-[340px] text-[14px] leading-relaxed text-[var(--cs-muted)]">
          {successMessage ? (
            successMessage
          ) : (
            <>
              When <code className="font-mono text-xs">VITE_API_BASE_URL</code> is configured, reset
              instructions for <strong className="text-[var(--cs-navy)]">{email.trim()}</strong>{' '}
              will be sent here.
            </>
          )}
        </p>

        {!successMessage ? (
          <AuthErrorAlert
            variant="info"
            message="UI Preview Only: VITE_API_BASE_URL is unset, so no actual email was sent."
          />
        ) : null}

        <div className="cs-rise cs-delay-3 mt-6 flex w-full flex-col gap-3">
          <Link
            to="/login"
            onPointerEnter={() => setPrimaryHover(true)}
            onPointerLeave={() => setPrimaryHover(false)}
            className="cs-primary"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Return to Sign In</span>
          </Link>

          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setShowPreviewConfirmation(false);
              setBackendError(null);
            }}
          >
            Edit Email Address
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center">
      <CodeSpaceMark className="cs-mark cs-rise h-12 w-12 sm:h-16 sm:w-16" />

      <h1 className="cs-rise cs-delay-1 mt-3 mb-1.5 text-[28px] font-bold leading-[1.05] tracking-[-0.03em] text-[var(--cs-navy)] sm:mt-5 sm:mb-2 sm:text-[36px]">
        Reset password.
      </h1>

      <p className="cs-rise cs-delay-2 mb-5 max-w-[340px] text-[14px] leading-relaxed text-[var(--cs-muted)] sm:mb-7 sm:text-[16px]">
        Enter your account email to request password recovery instructions.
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
            if (backendError) setBackendError(null);
          }}
          error={errors.email}
          animationClass="cs-rise cs-delay-3"
        />

        <button
          type="submit"
          disabled={isSubmitting}
          aria-busy={isSubmitting || undefined}
          onPointerEnter={() => setPrimaryHover(true)}
          onPointerLeave={() => setPrimaryHover(false)}
          className="cs-primary cs-rise cs-delay-4 mt-3 disabled:cursor-not-allowed disabled:opacity-65"
        >
          {isSubmitting ? (
            <>
              <Spinner size="sm" label="Sending request" className="[&_svg]:text-white" />
              <span>Checking Availability...</span>
            </>
          ) : (
            <>
              <span>Send Reset Link</span>
              <ArrowRight className="cs-arrow" aria-hidden="true" />
            </>
          )}
        </button>

        <AuthErrorAlert message={backendError} variant="error" />

        {backendError ? (
          <div className="mt-3 flex justify-center">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowPreviewConfirmation(true)}
            >
              Preview Confirmation UI
            </Button>
          </div>
        ) : null}
      </form>

      <p className="cs-rise cs-delay-5 mt-5 text-[13.5px] text-[var(--cs-muted)] sm:text-[14px]">
        Remembered your password?{' '}
        <Link
          to="/login"
          className="font-medium text-[var(--cs-logo-emerald)] underline decoration-[var(--cs-coral)]/70 underline-offset-[3px] transition-colors hover:text-[var(--cs-navy)]"
        >
          Return to login
        </Link>
      </p>
    </div>
  );
}

import { ArrowLeft, ArrowRight, CheckCircle2, Lock } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import AuthField from '../components/AuthField';
import { CodeSpaceMark, usePrimaryHover } from '../components/AuthShell';
import AuthErrorAlert from '../components/auth/AuthErrorAlert';
import PasswordStrengthMeter from '../components/auth/PasswordStrengthMeter';
import { Spinner, useToast } from '../components/ui';
import { authService } from '../services/authService';
import {
  mapAuthErrorMessage,
  validateConfirmPassword,
  validatePassword,
} from '../utils/validation';

export default function ResetPassword() {
  const [searchParams] = useSearchParams();
  const { notify } = useToast();
  const setPrimaryHover = usePrimaryHover();

  const token = searchParams.get('token')?.trim() ?? '';

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | undefined>();
  const [confirmError, setConfirmError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [completed, setCompleted] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;

    setSubmitError(null);
    const nextPasswordErr = validatePassword(password, { requireMinLength: true });
    const nextConfirmErr = validateConfirmPassword(password, confirmPassword);

    if (nextPasswordErr || nextConfirmErr) {
      setPasswordError(nextPasswordErr);
      setConfirmError(nextConfirmErr);
      return;
    }

    if (!token) {
      setSubmitError('Missing or invalid password reset token in URL.');
      return;
    }

    setPasswordError(undefined);
    setConfirmError(undefined);

    if (!authService.isBackendConfigured()) {
      const msg =
        'Backend API base URL (VITE_API_BASE_URL) is not configured. Connect the backend API to verify and apply password resets.';
      setSubmitError(msg);
      notify({ variant: 'error', message: msg });
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await authService.resetPassword({
        token,
        new_password: password,
      });
      setCompleted(true);
      notify({ variant: 'success', message: res.message });
    } catch (error) {
      const friendly = mapAuthErrorMessage(error, 'session');
      setSubmitError(friendly);
      notify({ variant: 'error', message: friendly });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (completed) {
    return (
      <div className="flex flex-col items-center">
        <CodeSpaceMark className="cs-mark cs-rise h-12 w-12 sm:h-16 sm:w-16" />

        <div className="cs-rise cs-delay-1 mt-5 inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--cs-border)] bg-[var(--cs-surface)] text-[var(--cs-logo-emerald)]">
          <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
        </div>

        <h1 className="cs-rise cs-delay-1 mt-4 mb-1.5 text-[26px] font-bold leading-[1.08] tracking-[-0.03em] text-[var(--cs-navy)] sm:text-[34px]">
          Password updated
        </h1>

        <p className="cs-rise cs-delay-2 mb-6 max-w-[340px] text-[14px] leading-relaxed text-[var(--cs-muted)]">
          Your password has been updated and active sessions were revoked for security.
        </p>

        <Link
          to="/login"
          onPointerEnter={() => setPrimaryHover(true)}
          onPointerLeave={() => setPrimaryHover(false)}
          className="cs-primary w-full"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Sign In</span>
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center">
      <CodeSpaceMark className="cs-mark cs-rise h-12 w-12 sm:h-16 sm:w-16" />

      <h1 className="cs-rise cs-delay-1 mt-3 mb-1.5 text-[28px] font-bold leading-[1.05] tracking-[-0.03em] text-[var(--cs-navy)] sm:mt-5 sm:mb-2 sm:text-[36px]">
        Set new password.
      </h1>

      <p className="cs-rise cs-delay-2 mb-5 max-w-[340px] text-[14px] leading-relaxed text-[var(--cs-muted)] sm:mb-7 sm:text-[16px]">
        Choose a strong new CodeSpacce password.
      </p>

      <form onSubmit={(e) => void handleSubmit(e)} noValidate className="w-full">
        <AuthField
          label="New Password"
          icon={Lock}
          isPassword
          name="newPassword"
          autoComplete="new-password"
          placeholder="New Password (8+ chars)"
          heightClass="h-[46px] sm:h-[52px]"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (passwordError) setPasswordError(undefined);
            if (submitError) setSubmitError(null);
          }}
          error={passwordError}
          animationClass="cs-rise cs-delay-3"
        />

        <PasswordStrengthMeter password={password} />

        <AuthField
          label="Confirm New Password"
          icon={Lock}
          isPassword
          name="confirmNewPassword"
          autoComplete="new-password"
          placeholder="Confirm New Password"
          heightClass="h-[46px] sm:h-[52px]"
          value={confirmPassword}
          onChange={(e) => {
            setConfirmPassword(e.target.value);
            if (confirmError) setConfirmError(undefined);
            if (submitError) setSubmitError(null);
          }}
          error={confirmError}
          animationClass="cs-rise cs-delay-4"
        />

        <button
          type="submit"
          disabled={isSubmitting}
          aria-busy={isSubmitting || undefined}
          onPointerEnter={() => setPrimaryHover(true)}
          onPointerLeave={() => setPrimaryHover(false)}
          className="cs-primary cs-rise cs-delay-5 mt-3 disabled:cursor-not-allowed disabled:opacity-65"
        >
          {isSubmitting ? (
            <>
              <Spinner size="sm" label="Updating password" className="[&_svg]:text-white" />
              <span>Updating Password...</span>
            </>
          ) : (
            <>
              <span>Reset Password</span>
              <ArrowRight className="cs-arrow" aria-hidden="true" />
            </>
          )}
        </button>

        <AuthErrorAlert message={submitError} variant="error" />
      </form>

      <p className="cs-rise cs-delay-5 mt-5 text-[13.5px] text-[var(--cs-muted)] sm:text-[14px]">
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

import { RotateCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CodeSpaceMark } from '../components/AuthShell';
import QuartoOtpInput, { type OtpVerificationResult } from '../components/QuartoOtpInput';
import type { RegisterLocationState, VerifyOtpLocationState } from '../types/auth';

const DEMO_OTP_CODE = '8402';
const RESEND_COOLDOWN_SECONDS = 30;

/**
 * Temporary Phase 3 frontend-only verification handler.
 * Replace with backend API verification in Phase 6.
 */
async function verifyDemoOtp(code: string): Promise<OtpVerificationResult> {
  if (code !== DEMO_OTP_CODE) {
    return {
      valid: false,
      error: `Invalid code. Use demo code ${DEMO_OTP_CODE} to test verification.`,
    };
  }

  return { valid: true };
}

export default function VerifyOTP() {
  const location = useLocation();
  const navigate = useNavigate();
  const state = location.state as VerifyOtpLocationState | null;
  const registration = state?.registration;
  const email =
    (typeof state?.email === 'string' && state.email.trim()) ||
    registration?.email?.trim() ||
    undefined;

  const preservedDraft: RegisterLocationState | undefined = registration
    ? {
        registration: {
          fullName: registration.fullName,
          email: registration.email,
          github: registration.github,
        },
      }
    : email
      ? { registration: { email } }
      : undefined;

  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN_SECONDS);
  const [resendFeedback, setResendFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;

    const timerId = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);

    return () => window.clearInterval(timerId);
  }, [cooldown]);

  const handleResend = () => {
    if (cooldown > 0) return;
    setCooldown(RESEND_COOLDOWN_SECONDS);
    setResendFeedback(
      `Demo resend triggered. No real email or OTP was sent (use demo code ${DEMO_OTP_CODE}).`
    );
  };

  const handleVerifiedComplete = useCallback(() => {
    navigate('/dashboard', {
      state: preservedDraft,
    });
  }, [navigate, preservedDraft]);

  return (
    <div className="flex flex-col items-center">
      <CodeSpaceMark className="cs-mark cs-rise mb-3 h-11 w-11 sm:mb-5 sm:h-14 sm:w-14" />

      <QuartoOtpInput
        email={email}
        demoCode={DEMO_OTP_CODE}
        onVerify={verifyDemoOtp}
        onVerifiedComplete={handleVerifiedComplete}
        resendSection={
          <div className="mt-1 flex w-full flex-col items-center gap-2">
            <div className="flex flex-wrap items-center justify-center gap-2 text-[13px] text-[var(--cs-muted)]">
              <span>Didn&apos;t receive a code?</span>
              <button
                type="button"
                onClick={handleResend}
                disabled={cooldown > 0}
                className="cs-pill-link cs-pill-link-sm disabled:cursor-not-allowed disabled:opacity-60"
              >
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{cooldown > 0 ? `Resend OTP in ${cooldown}s` : 'Resend OTP'}</span>
              </button>
            </div>

            {resendFeedback ? (
              <p
                role="status"
                className="w-full rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] px-3 py-2 text-xs text-[var(--cs-muted)]"
              >
                {resendFeedback}
              </p>
            ) : null}
          </div>
        }
      />

      <div className="cs-rise cs-delay-3 mt-3.5 flex flex-wrap items-center justify-center gap-5 text-[13.5px] text-[var(--cs-muted)] sm:mt-5">
        <Link
          to="/register"
          state={preservedDraft}
          className="font-medium text-[var(--cs-logo-emerald)] underline decoration-[var(--cs-coral)]/65 underline-offset-[3px] transition-colors hover:text-[var(--cs-navy)]"
        >
          Back to registration
        </Link>
        <Link
          to="/login"
          className="font-medium text-[var(--cs-logo-emerald)] underline decoration-[var(--cs-coral)]/65 underline-offset-[3px] transition-colors hover:text-[var(--cs-navy)]"
        >
          Back to login
        </Link>
      </div>
    </div>
  );
}

import { RotateCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ApiClientError } from '../api/client';
import { CodeSpaceMark } from '../components/AuthShell';
import QuartoOtpInput, { type OtpVerificationResult } from '../components/QuartoOtpInput';
import AuthErrorAlert from '../components/auth/AuthErrorAlert';
import { useToast } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { authService } from '../services/authService';
import type {
  BackendTokenResponse,
  OtpVerificationResult as OtpResult,
  RegisterLocationState,
  VerifyOtpLocationState,
} from '../types/auth';
import { mapAuthErrorMessage } from '../utils/validation';

const DEMO_OTP_CODE = '8402';
const RESEND_COOLDOWN_SECONDS = 30;
const DEMO_OTP_TTL_MS = 5 * 60 * 1000;

function parseCooldownSeconds(message: string): number | null {
  const match = /\b(\d+)\s*s(?:econds?)?\b/i.exec(message);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export default function VerifyOTP() {
  const location = useLocation();
  const navigate = useNavigate();
  const { notify } = useToast();
  const { setBackendSession, setDemoSessionUser } = useAuth();
  const verifiedSessionRef = useRef<BackendTokenResponse | null>(null);
  const completedRef = useRef(false);

  const state = location.state as VerifyOtpLocationState | null;
  const registration = state?.registration;
  const email =
    (typeof state?.email === 'string' && state.email.trim()) ||
    registration?.email?.trim() ||
    undefined;

  const isBackendFlow = authService.isBackendConfigured() && state?.demoFlow !== true;
  const initialCooldown =
    isBackendFlow && !email
      ? 0
      : typeof state?.resendCooldownSeconds === 'number' && state.resendCooldownSeconds >= 0
        ? state.resendCooldownSeconds
        : RESEND_COOLDOWN_SECONDS;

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

  const [cooldown, setCooldown] = useState(initialCooldown);
  const [demoExpiresAt, setDemoExpiresAt] = useState(() => Date.now() + DEMO_OTP_TTL_MS);
  const [resendFeedback, setResendFeedback] = useState<string | null>(null);
  const [isResending, setIsResending] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return;

    const timerId = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);

    return () => window.clearInterval(timerId);
  }, [cooldown]);

  const handleVerifyOtp = useCallback(
    async (code: string): Promise<OtpVerificationResult> => {
      if (isBackendFlow) {
        if (!email) {
          return {
            valid: false,
            error: 'Registration email is missing. Please return to Register and try again.',
          };
        }
        try {
          const tokenData = await authService.verifyOtp({ email, code });
          verifiedSessionRef.current = tokenData;
          return { valid: true } satisfies OtpResult;
        } catch (error) {
          return {
            valid: false,
            error: mapAuthErrorMessage(error, 'otp'),
          };
        }
      }

      if (Date.now() > demoExpiresAt) {
        return {
          valid: false,
          error: 'This demo OTP has expired. Click Resend OTP to generate a fresh code window.',
        };
      }

      if (code !== DEMO_OTP_CODE) {
        return {
          valid: false,
          error: `Invalid code. Use demo code ${DEMO_OTP_CODE} to test verification.`,
        };
      }

      return { valid: true };
    },
    [isBackendFlow, email, demoExpiresAt]
  );

  const handleResend = async () => {
    if (cooldown > 0 || isResending) return;

    if (isBackendFlow) {
      if (!email) {
        const message = 'Registration email is missing. Please register again to request a code.';
        setResendFeedback(message);
        notify({ variant: 'error', message });
        return;
      }

      setIsResending(true);
      try {
        const res = await authService.resendOtp(email);
        setCooldown(res.cooldown_seconds || RESEND_COOLDOWN_SECONDS);
        setResendFeedback(res.message || `Verification code resent to ${email}.`);
        notify({ variant: 'info', message: `OTP resent to ${email}.` });
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 429) {
          const retryCooldown = parseCooldownSeconds(error.message) ?? RESEND_COOLDOWN_SECONDS;
          setCooldown(retryCooldown);
        }
        const message = mapAuthErrorMessage(error, 'otp');
        setResendFeedback(message);
        notify({ variant: 'error', message });
      } finally {
        setIsResending(false);
      }
      return;
    }

    setDemoExpiresAt(Date.now() + DEMO_OTP_TTL_MS);
    setCooldown(RESEND_COOLDOWN_SECONDS);
    setResendFeedback(
      `Demo resend triggered. Expiration reset (use demo code ${DEMO_OTP_CODE}; no real email sent).`
    );
  };

  const handleVerifiedComplete = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;

    if (verifiedSessionRef.current) {
      setBackendSession(verifiedSessionRef.current);
      notify({ variant: 'success', message: 'Email verified successfully.' });
      navigate('/dashboard', { replace: true });
      return;
    }

    if (isBackendFlow) {
      navigate('/login', { replace: true });
      return;
    }

    if (preservedDraft?.registration) {
      setDemoSessionUser(preservedDraft.registration);
    }
    navigate('/profile-setup', {
      state: preservedDraft,
    });
  }, [isBackendFlow, navigate, notify, preservedDraft, setBackendSession, setDemoSessionUser]);

  return (
    <div className="flex flex-col items-center">
      <CodeSpaceMark className="cs-mark cs-rise mb-3 h-11 w-11 sm:mb-5 sm:h-14 sm:w-14" />

      {isBackendFlow && !email ? (
        <div className="mb-3 w-full">
          <AuthErrorAlert
            variant="info"
            message="No pending verification email was provided. Please register with your email or sign in to resume verification."
          />
        </div>
      ) : null}

      <QuartoOtpInput
        email={email}
        demoCode={DEMO_OTP_CODE}
        isBackendMode={isBackendFlow}
        onVerify={handleVerifyOtp}
        onVerifiedComplete={handleVerifiedComplete}
        resendSection={
          <div className="mt-1 flex w-full flex-col items-center gap-2">
            <div className="flex flex-wrap items-center justify-center gap-2 text-[13px] text-[var(--cs-muted)]">
              <span>Didn&apos;t receive a code?</span>
              <button
                type="button"
                onClick={() => void handleResend()}
                disabled={cooldown > 0 || isResending || (isBackendFlow && !email)}
                className="cs-pill-link cs-pill-link-sm disabled:cursor-not-allowed disabled:opacity-60"
              >
                <RotateCw
                  className={`h-3.5 w-3.5 ${isResending ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>
                  {isResending
                    ? 'Resending...'
                    : cooldown > 0
                      ? `Resend OTP in ${cooldown}s`
                      : 'Resend OTP'}
                </span>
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

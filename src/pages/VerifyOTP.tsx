import { ArrowLeft } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import AuthShell, { CodeSpaceMark } from '../components/AuthShell';

interface VerifyOtpLocationState {
  email?: string;
}

export default function VerifyOTP() {
  const location = useLocation();
  const state = location.state as VerifyOtpLocationState | null;
  const email = state?.email;

  return (
    <AuthShell
      headerAction={
        <Link to="/login" className="cs-pill-link">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to login</span>
        </Link>
      }
    >
      <div className="flex flex-col items-center">
        <CodeSpaceMark />

        <h1 className="cs-rise cs-delay-1 mt-5 mb-2 text-[32px] font-bold leading-[1.08] tracking-[-0.03em] text-[var(--cs-navy)] sm:text-[38px]">
          Verify OTP
        </h1>

        <div className="cs-rise cs-delay-2 mt-2 w-full rounded-[14px] border border-[var(--cs-border)] bg-white/90 px-5 py-5 text-left">
          {email ? (
            <p className="mb-2 text-sm text-[var(--cs-navy)]">
              Account email: <span className="font-medium">{email}</span>
            </p>
          ) : null}

          <p className="text-sm leading-relaxed text-[var(--cs-muted)]">
            Placeholder page: the OTP verification interface will be integrated in a later phase.
            No verification email or OTP has been sent.
          </p>
        </div>

        <div className="cs-rise cs-delay-3 mt-6 flex items-center justify-center gap-5 text-sm text-[var(--cs-muted)]">
          <Link
            to="/register"
            className="font-medium text-[var(--cs-navy)] underline decoration-[#000c3540] underline-offset-[3px] transition-colors hover:decoration-[var(--cs-navy)]"
          >
            Back to registration
          </Link>
          <Link
            to="/login"
            className="font-medium text-[var(--cs-navy)] underline decoration-[#000c3540] underline-offset-[3px] transition-colors hover:decoration-[var(--cs-navy)]"
          >
            Go to login
          </Link>
        </div>
      </div>
    </AuthShell>
  );
}

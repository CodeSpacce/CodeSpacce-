import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import AuthShell, { CodeSpaceMark } from '../components/AuthShell';

export default function Dashboard() {
  return (
    <AuthShell
      maxWidthClass="max-w-[520px]"
      headerAction={
        <Link to="/" className="cs-pill-link">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Home</span>
        </Link>
      }
    >
      <div className="flex flex-col items-center">
        <CodeSpaceMark />

        <h1 className="cs-rise cs-delay-1 mt-5 mb-2 text-[32px] font-bold leading-[1.08] tracking-[-0.03em] text-[var(--cs-navy)] sm:text-[38px]">
          Dashboard
        </h1>

        <p className="cs-rise cs-delay-2 mb-6 text-[15px] text-[var(--cs-muted)]">
          Workspace placeholder — styled with the CodeSpacce Oat, Emerald, and Coral theme.
        </p>

        <div className="cs-rise cs-delay-3 w-full rounded-[20px] border border-[var(--cs-border)] bg-[var(--cs-surface)] p-6 text-left shadow-[0_24px_50px_-28px_rgba(18,51,45,0.18)] backdrop-blur-md">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-semibold text-[var(--cs-navy)]">
              Workspace Status
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--cs-emerald)]/15 px-3 py-1 text-xs font-medium text-[var(--cs-logo-emerald)]">
              <span className="h-2 w-2 rounded-full bg-[var(--cs-coral)]" aria-hidden="true" />
              Ready for Phase 4
            </span>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-[var(--cs-muted)]">
            Authentication screens and OTP demo verification are complete. Dashboard modules will
            be built in the upcoming phase.
          </p>
        </div>
      </div>
    </AuthShell>
  );
}

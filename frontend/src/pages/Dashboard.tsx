import { ArrowRight, Code2, LogIn, UserPlus } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { CodeSpaceMark } from '../components/AuthShell';
import type { RegisterLocationState } from '../types/auth';

export default function Dashboard() {
  const { state } = useLocation();
  const routeState = state as RegisterLocationState | null;
  const userDraft = routeState?.registration;

  return (
    <div className="flex w-full flex-col items-center">
      <CodeSpaceMark className="cs-mark cs-rise h-12 w-12 sm:h-16 sm:w-16" />

      <h1 className="cs-rise cs-delay-1 mt-4 mb-2 text-[30px] font-bold leading-[1.08] tracking-[-0.03em] text-[var(--cs-navy)] sm:text-[40px]">
        Dashboard
      </h1>

      <p className="cs-rise cs-delay-2 mb-6 max-w-lg text-[14.5px] leading-relaxed text-[var(--cs-muted)] sm:mb-8 sm:text-[16px]">
        Project overview and account activity — launch the IDE workspace to write and test code.
      </p>

      <div className="cs-rise cs-delay-3 cs-glass-card w-full rounded-[22px] p-5 text-left sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--cs-border)] pb-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[var(--cs-navy)] sm:text-lg">
              Workspace Status
            </h2>
            <p className="mt-0.5 truncate text-xs text-[var(--cs-muted)] sm:text-sm">
              {userDraft?.email
                ? `Session: ${userDraft.fullName ? `${userDraft.fullName} (${userDraft.email})` : userDraft.email}`
                : 'Local frontend session'}
            </p>
          </div>

          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--cs-emerald)]/15 px-3 py-1 text-xs font-medium text-[var(--cs-logo-emerald)]">
            <span className="h-2 w-2 rounded-full bg-[var(--cs-emerald)]" aria-hidden="true" />
            IDE Available
          </span>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-[var(--cs-muted)] sm:text-[15px]">
          The CodeSpacce IDE workspace is ready at <code className="font-mono">/workspace</code>.
          Project overview modules remain separate from the coding environment.
        </p>

        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
          <Link to="/workspace" state={state} className="cs-primary sm:flex-1">
            <Code2 className="h-[18px] w-[18px]" aria-hidden="true" />
            <span>Open IDE Workspace</span>
            <ArrowRight className="cs-arrow" aria-hidden="true" />
          </Link>

          <div className="flex items-center justify-center gap-2 sm:justify-end">
            <Link to="/login" className="cs-pill-link">
              <LogIn className="h-4 w-4 text-[var(--cs-logo-emerald)]" aria-hidden="true" />
              <span>Sign in</span>
            </Link>
            <Link to="/register" className="cs-pill-link">
              <UserPlus className="h-4 w-4 text-[var(--cs-logo-emerald)]" aria-hidden="true" />
              <span>Register</span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

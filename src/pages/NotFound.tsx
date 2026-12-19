import { ArrowLeft, Compass } from 'lucide-react';
import { Link } from 'react-router-dom';
import { CodeSpaceMark, usePrimaryHover } from '../components/AuthShell';

export default function NotFound() {
  const setPrimaryHover = usePrimaryHover();

  return (
    <div className="flex flex-col items-center">
      <CodeSpaceMark />

      <div className="cs-rise cs-delay-1 mt-5 inline-flex items-center gap-1.5 rounded-full border border-[var(--cs-border)] bg-[var(--cs-surface)] px-3 py-1 text-xs font-semibold tracking-wide text-[var(--cs-coral-text)]">
        <Compass className="h-3.5 w-3.5" aria-hidden="true" />
        <span>404 — Page Not Found</span>
      </div>

      <h1 className="cs-rise cs-delay-2 mt-3 mb-2 text-[32px] font-bold leading-[1.08] tracking-[-0.03em] text-[var(--cs-navy)] sm:text-[38px]">
        Route not found.
      </h1>

      <p className="cs-rise cs-delay-2 mb-7 max-w-[340px] text-[15px] leading-relaxed text-[var(--cs-muted)] sm:text-[16px]">
        The page you requested doesn&apos;t exist or may have moved. Head back to the CodeSpacce
        home screen or sign in.
      </p>

      <div className="cs-rise cs-delay-3 flex w-full max-w-[260px] flex-col gap-3">
        <Link
          to="/"
          onPointerEnter={() => setPrimaryHover(true)}
          onPointerLeave={() => setPrimaryHover(false)}
          className="cs-primary"
        >
          <ArrowLeft className="h-[18px] w-[18px]" aria-hidden="true" />
          <span>Back to Home</span>
        </Link>

        <Link
          to="/login"
          className="text-[14px] font-medium text-[var(--cs-logo-emerald)] underline decoration-[var(--cs-coral)]/70 underline-offset-[3px] transition-colors hover:text-[var(--cs-navy)]"
        >
          Go to Login
        </Link>
      </div>
    </div>
  );
}

import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import AuthShell, { CodeSpaceMark, usePrimaryHover } from '../components/AuthShell';

function LandingContent() {
  const setPrimaryHover = usePrimaryHover();

  return (
    <div className="flex flex-col items-center">
      <CodeSpaceMark />

      <h1 className="cs-rise cs-delay-1 mt-5 mb-2 text-[34px] font-bold leading-[1.05] tracking-[-0.03em] text-[var(--cs-navy)] sm:text-[42px]">
        Code<span className="text-[var(--cs-logo-emerald)]">Spacce</span>
      </h1>

      <p className="cs-rise cs-delay-2 mb-8 max-w-[330px] text-[16px] leading-relaxed text-[var(--cs-muted)] sm:text-[17px]">
        Write. <span className="font-medium text-[var(--cs-coral-text)]">Sync.</span> Build.
        Minimal, focused workspaces for modern engineering teams.
      </p>

      <div className="cs-rise cs-delay-3 w-full max-w-[260px]">
        <Link
          to="/login"
          onPointerEnter={() => setPrimaryHover(true)}
          onPointerLeave={() => setPrimaryHover(false)}
          className="cs-primary"
        >
          <span>Login</span>
          <ArrowRight className="cs-arrow" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}

export default function Landing() {
  return (
    <AuthShell>
      <LandingContent />
    </AuthShell>
  );
}

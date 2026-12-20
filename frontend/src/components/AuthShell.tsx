import {
  createContext,
  type CSSProperties,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Link } from 'react-router-dom';
import { CodeSpacceLockup, CodeSpacceMark } from './CodeSpacceLogo';
import ThemeToggle from './ThemeToggle';
import { Button, Modal } from './ui';

const RING_RADII = [300, 372, 452, 542, 644, 758, 884, 1000] as const;

interface AuthShellProps {
  children: ReactNode;
  headerAction?: ReactNode;
  maxWidthClass?: string;
  showThemeToggle?: boolean;
}

const AuthHoverContext = createContext<(hovering: boolean) => void>(() => {});

export function usePrimaryHover() {
  return useContext(AuthHoverContext);
}

export { CodeSpacceMark as CodeSpaceMark, CodeSpacceMark };

export default function AuthShell({
  children,
  headerAction,
  maxWidthClass = 'max-w-[400px]',
  showThemeToggle = false,
}: AuthShellProps) {
  const ringsRef = useRef<HTMLDivElement>(null);
  const noopHover = useCallback(() => {}, []);
  const [legalModal, setLegalModal] = useState<'terms' | 'privacy' | null>(null);

  useEffect(() => {
    const rings = ringsRef.current;
    if (!rings || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    let frameId = 0;
    let currentX = 0;
    let currentY = 0;
    let targetX = 0;
    let targetY = 0;

    const tick = () => {
      const dx = targetX - currentX;
      const dy = targetY - currentY;
      currentX += dx * 0.08;
      currentY += dy * 0.08;
      rings.style.transform = `translate3d(${(currentX * -14).toFixed(2)}px, ${(currentY * -10).toFixed(2)}px, 0)`;

      if (Math.abs(dx) > 0.002 || Math.abs(dy) > 0.002) {
        frameId = window.requestAnimationFrame(tick);
      } else {
        frameId = 0;
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      targetX = (event.clientX / window.innerWidth) * 2 - 1;
      targetY = (event.clientY / window.innerHeight) * 2 - 1;
      if (!frameId) {
        frameId = window.requestAnimationFrame(tick);
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      if (frameId) {
        window.cancelAnimationFrame(frameId);
      }
    };
  }, []);

  return (
    <div className="cs-auth-shell">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-xl focus:border focus:border-[var(--cs-border)] focus:bg-[var(--cs-surface-solid)] focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-[var(--cs-navy)] focus:outline-2 focus:outline-[var(--cs-coral)]"
      >
        Skip to main content
      </a>

      <div className="cs-backdrop" aria-hidden="true">
        <div className="cs-glow" />

        <div ref={ringsRef} className="cs-rings">
          <div className="cs-ring-wave-el" />
          <div className="cs-ring-wave-el cs-ring-wave-b" />

          {RING_RADII.map((radius, index) => {
            const diameter = radius * 2;
            const segment = 9 + (index % 3) * 5;
            const circumference = 2 * Math.PI * radius;
            const arcLength = (segment / 100) * circumference;
            const arcStyle = {
              width: `${diameter}px`,
              height: `${diameter}px`,
              '--duration': `${38 + index * 12}s`,
              animationDelay: `${-index * 7.3}s`,
            } as CSSProperties;

            return (
              <div key={radius}>
                <div
                  className="cs-ring-static"
                  style={{ width: `${diameter}px`, height: `${diameter}px` }}
                />
                <svg
                  className={`cs-ring-arc-wrap ${index % 2 ? 'reverse' : ''}`}
                  width={diameter}
                  height={diameter}
                  viewBox={`0 0 ${diameter} ${diameter}`}
                  style={arcStyle}
                >
                  <defs>
                    <linearGradient
                      id={`cs-arc-grad-${radius}`}
                      gradientUnits="userSpaceOnUse"
                      x1="0"
                      y1="0"
                      x2={diameter}
                      y2={diameter}
                    >
                      <stop stopColor="#1A7B6B" />
                      <stop offset="0.55" stopColor="#6E8264" />
                      <stop offset="1" stopColor="#E67E5A" />
                    </linearGradient>
                  </defs>
                  <circle
                    cx={radius}
                    cy={radius}
                    r={radius - 1}
                    fill="none"
                    stroke={`url(#cs-arc-grad-${radius})`}
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeDasharray={`${arcLength.toFixed(1)} ${circumference.toFixed(1)}`}
                  />
                </svg>
              </div>
            );
          })}
        </div>
      </div>

      <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between gap-2 px-4 pt-3.5 sm:px-10 sm:pt-7">
        <Link
          to="/"
          aria-label="CodeSpacce home"
          className="inline-flex shrink-0 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--cs-coral)]"
        >
          <CodeSpacceLockup />
        </Link>

        <div className="flex shrink-0 items-center gap-1.5 text-xs text-[var(--cs-muted)] sm:gap-3 sm:text-[15px]">
          {headerAction}
          {showThemeToggle ? <ThemeToggle /> : null}
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className={`relative z-10 mx-auto my-auto w-full px-4 py-4 text-center outline-none sm:px-6 sm:py-8 ${maxWidthClass}`}
      >
        <AuthHoverContext.Provider value={noopHover}>
          {children}
        </AuthHoverContext.Provider>
      </main>

      <footer className="relative z-10 mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-1.5 px-4 pb-4 text-[12px] text-[var(--cs-muted)] sm:flex-row sm:px-10 sm:pb-[26px] sm:text-[13px]">
        <span>CodeSpacce — Write. Sync. Build.</span>
        <nav aria-label="Footer" className="flex items-center gap-6">
          <button
            type="button"
            onClick={() => setLegalModal('terms')}
            className="rounded transition-colors hover:text-[var(--cs-emerald)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cs-coral)]"
          >
            Terms
          </button>
          <button
            type="button"
            onClick={() => setLegalModal('privacy')}
            className="rounded transition-colors hover:text-[var(--cs-emerald)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cs-coral)]"
          >
            Privacy
          </button>
        </nav>
      </footer>

      <Modal
        open={legalModal !== null}
        onClose={() => setLegalModal(null)}
        title={legalModal === 'terms' ? 'Terms of Service' : 'Privacy Policy'}
        description="CodeSpacce legal overview"
        size="sm"
        footer={
          <Button variant="primary" size="sm" onClick={() => setLegalModal(null)}>
            Close
          </Button>
        }
      >
        <p className="text-sm text-[var(--cs-muted)]">
          {legalModal === 'terms'
            ? 'CodeSpacce Terms of Service will be published prior to public workspace launch.'
            : 'CodeSpacce collects only your theme preference locally in your browser during this frontend phase. No personal data is transmitted.'}
        </p>
      </Modal>
    </div>
  );
}

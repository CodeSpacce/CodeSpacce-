import {
  createContext,
  type CSSProperties,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
} from 'react';
import { Link } from 'react-router-dom';
import { CodeSpacceLockup, CodeSpacceMark } from './CodeSpacceLogo';
import ThemeToggle from './ThemeToggle';

const RING_RADII = [300, 372, 452, 542, 644, 758, 884, 1000] as const;

interface AuthShellProps {
  children: ReactNode;
  headerAction?: ReactNode;
  maxWidthClass?: string;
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
}: AuthShellProps) {
  const ringsRef = useRef<SVGSVGElement>(null);
  const noopHover = useCallback(() => {}, []);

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
      <div className="cs-backdrop" aria-hidden="true">
        <div className="cs-glow" />
        <svg ref={ringsRef} className="cs-rings" viewBox="0 0 2000 2000">
          <defs>
            <linearGradient
              id="cs-arc-gradient"
              gradientUnits="userSpaceOnUse"
              x1="300"
              y1="300"
              x2="1700"
              y2="1700"
            >
              <stop stopColor="#1A7B6B" />
              <stop offset="0.55" stopColor="#6E8264" />
              <stop offset="1" stopColor="#E67E5A" />
            </linearGradient>
          </defs>

          <circle className="cs-ring-wave" cx="1000" cy="1000" r="300" />
          <circle className="cs-ring-wave cs-ring-wave-b" cx="1000" cy="1000" r="300" />

          {RING_RADII.map((radius, index) => {
            const segment = 9 + (index % 3) * 5;
            const arcStyle = {
              '--duration': `${38 + index * 12}s`,
              animationDelay: `${-index * 7.3}s`,
            } as CSSProperties;

            return (
              <g key={radius}>
                <circle className="cs-ring-base" cx="1000" cy="1000" r={radius} />
                <circle
                  className={`cs-ring-arc ${index % 2 ? 'reverse' : ''}`}
                  cx="1000"
                  cy="1000"
                  r={radius}
                  pathLength={100}
                  strokeDasharray={`${segment} ${100 - segment}`}
                  style={arcStyle}
                />
              </g>
            );
          })}
        </svg>
      </div>

      <header className="relative z-10 flex w-full items-center justify-between gap-3 px-4 pt-5 sm:px-11 sm:pt-[28px]">
        <Link
          to="/"
          aria-label="CodeSpacce home"
          className="inline-flex shrink-0 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--cs-coral)]"
        >
          <CodeSpacceLockup />
        </Link>

        <div className="flex shrink-0 items-center gap-2 text-xs text-[var(--cs-muted)] sm:gap-3 sm:text-[15px]">
          <ThemeToggle />
          {headerAction}
        </div>
      </header>

      <main className={`relative z-10 mx-auto my-auto w-full px-5 py-8 text-center ${maxWidthClass}`}>
        <AuthHoverContext.Provider value={noopHover}>
          {children}
        </AuthHoverContext.Provider>
      </main>

      <footer className="relative z-10 flex flex-col items-center justify-between gap-2 px-5 pb-6 text-[13px] text-[var(--cs-muted)] sm:flex-row sm:px-11 sm:pb-[26px]">
        <span>CodeSpacce — Write. Sync. Build.</span>
        <nav aria-label="Footer" className="flex items-center gap-6">
          <a
            href="#terms"
            onClick={(e) => e.preventDefault()}
            className="transition-colors hover:text-[var(--cs-emerald)]"
          >
            Terms
          </a>
          <a
            href="#privacy"
            onClick={(e) => e.preventDefault()}
            className="transition-colors hover:text-[var(--cs-emerald)]"
          >
            Privacy
          </a>
        </nav>
      </footer>
    </div>
  );
}

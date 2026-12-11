import {
  createContext,
  type CSSProperties,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Link } from 'react-router-dom';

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

export function CodeSpaceMark({ className = 'cs-mark cs-rise' }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      aria-label="CodeSpace"
      role="img"
    >
      <rect
        className="cs-mark-bg"
        width="24"
        height="24"
        rx="6.5"
        fill="#0B0B0F"
      />
      <g
        className="cs-mark-glyph"
        fill="none"
        stroke="#FAFAFA"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M9.5 8.5L6 12l3.5 3.5" />
        <path d="M14.5 8.5L18 12l-3.5 3.5" />
        <path d="M13 7.5L11 16.5" />
      </g>
    </svg>
  );
}

export default function AuthShell({
  children,
  headerAction,
  maxWidthClass = 'max-w-[400px]',
}: AuthShellProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const [isHoveringPrimary, setIsHoveringPrimary] = useState(false);

  useEffect(() => {
    const shell = shellRef.current;
    if (!shell || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    let frameId = 0;
    let currentX = 0;
    let currentY = 0;
    let targetX = 0;
    let targetY = 0;

    const handlePointerMove = (event: PointerEvent) => {
      targetX = (event.clientX / window.innerWidth) * 2 - 1;
      targetY = (event.clientY / window.innerHeight) * 2 - 1;
    };

    const tick = () => {
      currentX += (targetX - currentX) * 0.05;
      currentY += (targetY - currentY) * 0.05;
      shell.style.setProperty('--tx', `${currentX * -14}px`);
      shell.style.setProperty('--ty', `${currentY * -10}px`);
      frameId = window.requestAnimationFrame(tick);
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    frameId = window.requestAnimationFrame(tick);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.cancelAnimationFrame(frameId);
    };
  }, []);

  return (
    <div
      ref={shellRef}
      className={`cs-auth-shell ${isHoveringPrimary ? 'is-hovering' : ''}`}
    >
      <div className="cs-backdrop" aria-hidden="true">
        <div className="cs-glow" />
        <svg className="cs-rings" viewBox="0 0 2000 2000">
          <defs>
            <linearGradient
              id="cs-arc-gradient"
              gradientUnits="userSpaceOnUse"
              x1="300"
              y1="300"
              x2="1700"
              y2="1700"
            >
              <stop stopColor="#02EEFF" />
              <stop offset="0.55" stopColor="#7FA0FF" />
              <stop offset="1" stopColor="#4B64BF" />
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

      <header className="relative z-10 flex w-full items-center justify-between px-5 pt-6 sm:px-11 sm:pt-[30px]">
        <Link
          to="/"
          className="inline-flex items-center gap-2.5 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--cs-navy)]"
        >
          <svg className="h-7 w-7 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <rect width="24" height="24" rx="6.5" fill="#0B0B0F" />
            <g
              fill="none"
              stroke="#FAFAFA"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M9.5 8.5L6 12l3.5 3.5" />
              <path d="M14.5 8.5L18 12l-3.5 3.5" />
              <path d="M13 7.5L11 16.5" />
            </g>
          </svg>
          <span className="text-[17px] font-bold tracking-tight text-[var(--cs-navy)]">
            CodeSpace
          </span>
        </Link>

        {headerAction ? (
          <div className="flex items-center gap-2.5 text-xs text-[var(--cs-muted)] sm:gap-3 sm:text-[15px]">
            {headerAction}
          </div>
        ) : null}
      </header>

      <main className={`relative z-10 mx-auto my-auto w-full px-5 py-8 text-center ${maxWidthClass}`}>
        <AuthHoverContext.Provider value={setIsHoveringPrimary}>
          {children}
        </AuthHoverContext.Provider>
      </main>

      <footer className="relative z-10 flex flex-col items-center justify-between gap-2 px-5 pb-6 text-[13px] text-[var(--cs-muted)] sm:flex-row sm:px-11 sm:pb-[26px]">
        <span>CodeSpace Developer Platform</span>
        <nav aria-label="Footer" className="flex items-center gap-6">
          <a
            href="#terms"
            onClick={(e) => e.preventDefault()}
            className="transition-colors hover:text-[var(--cs-navy)]"
          >
            Terms
          </a>
          <a
            href="#privacy"
            onClick={(e) => e.preventDefault()}
            className="transition-colors hover:text-[var(--cs-navy)]"
          >
            Privacy
          </a>
        </nav>
      </footer>
    </div>
  );
}

interface CodeSpacceMarkProps {
  className?: string;
}

/**
 * Transparent-background CodeSpacce C-cloud </> emblem.
 * Uses deep ink (--cs-logo-ink) in light mode and Oat (#F7F4F0) in dark mode,
 * paired with Emerald (#1A7B6B) and Coral (#E67E5A).
 */
export function CodeSpacceMark({ className = 'cs-mark cs-rise' }: CodeSpacceMarkProps) {
  return (
    <svg
      className={className}
      viewBox="0 0 64 64"
      aria-label="CodeSpacce logo"
      role="img"
    >
      <g className="cs-mark-glyph">
        {/* C-arc on the left */}
        <path
          d="M 33 12.5 A 19.5 19.5 0 1 0 33 51.5"
          fill="none"
          stroke="var(--cs-logo-ink)"
          strokeWidth="6.5"
          strokeLinecap="round"
        />
        {/* Emerald (#1A7B6B) cloud contour on the right */}
        <path
          d="M 32.5 20.5 C 37.5 15.8 45.6 17 48.2 23.4 C 53.9 24 58.2 28.8 58.2 34.6 C 58.2 41.1 53 46.4 46.5 46.4 L 32.5 46.4"
          fill="none"
          stroke="var(--cs-logo-emerald)"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Code brackets </> with Coral (#E67E5A) slash */}
        <path
          d="M 25.5 27 L 19.8 32 L 25.5 37"
          fill="none"
          stroke="var(--cs-logo-ink)"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M 39.5 27 L 45.2 32 L 39.5 37"
          fill="none"
          stroke="var(--cs-logo-ink)"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M 34.9 25.2 L 30.1 38.8"
          fill="none"
          stroke="#E67E5A"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}

/**
 * Transparent horizontal CodeSpacce header lockup:
 * C-cloud </> emblem | Coral divider | CodeSpacce / WRITE. SYNC. BUILD.
 */
export function CodeSpacceLockup() {
  return (
    <span className="inline-flex items-center gap-2 sm:gap-3">
      <svg
        className="h-7 w-9 shrink-0 sm:h-9 sm:w-11"
        viewBox="0 0 46 36"
        aria-hidden="true"
      >
        <path
          d="M 21.5 6.5 A 11.5 11.5 0 1 0 21.5 29.5"
          fill="none"
          stroke="var(--cs-logo-ink)"
          strokeWidth="4.2"
          strokeLinecap="round"
        />
        <path
          d="M 21 11.2 C 24.1 8.2 29.3 9 30.8 13 C 34.4 13.4 37 16.4 37 20 C 37 23.9 33.8 27 29.8 27 L 21 27"
          fill="none"
          stroke="var(--cs-logo-emerald)"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M 16.8 15.2 L 13.2 18 L 16.8 20.8"
          fill="none"
          stroke="var(--cs-logo-ink)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M 25.4 15.2 L 29 18 L 25.4 20.8"
          fill="none"
          stroke="var(--cs-logo-ink)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M 22.6 13.9 L 19.6 22.1"
          fill="none"
          stroke="#E67E5A"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>

      <span className="h-6 w-[2px] rounded-full bg-[#E67E5A] sm:h-8" aria-hidden="true" />

      <span className="flex flex-col text-left leading-none">
        <span className="text-[14px] font-bold tracking-[-0.02em] sm:text-[18px]">
          <span className="text-[var(--cs-logo-ink)]">Code</span>
          <span className="text-[var(--cs-logo-emerald)]">Spacce</span>
        </span>
        <span className="mt-0.5 text-[7px] font-semibold tracking-[0.2em] text-[var(--cs-logo-ink)]/80 sm:mt-1 sm:text-[8.5px] sm:tracking-[0.24em]">
          WRITE. <span className="text-[#E67E5A]">SYNC.</span> BUILD.
        </span>
      </span>
    </span>
  );
}

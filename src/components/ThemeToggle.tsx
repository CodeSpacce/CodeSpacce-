import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';

export default function ThemeToggle() {
  const { isDark, toggleTheme } = useTheme();

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      aria-pressed={isDark}
      title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      className="cs-pill-link cs-pill-icon focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cs-coral)]"
    >
      {isDark ? (
        <Sun className="h-4 w-4 text-[#E67E5A]" aria-hidden="true" />
      ) : (
        <Moon className="h-4 w-4 text-[#1A7B6B]" aria-hidden="true" />
      )}
      <span className="hidden sm:inline">{isDark ? 'Light' : 'Dark'}</span>
    </button>
  );
}

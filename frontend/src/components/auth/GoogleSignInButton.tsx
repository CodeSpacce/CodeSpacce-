import { useState } from 'react';
import { authService } from '../../services/authService';
import type { GoogleAuthIntent } from '../../types/auth';
import { Spinner } from '../ui';

interface GoogleSignInButtonProps {
  label?: string;
  intent?: GoogleAuthIntent;
  disabled?: boolean;
  onError?: (message: string) => void;
}

/**
 * Google OAuth 2.0 / OIDC trigger integrated strictly with backend GET /auth/google/login?intent=...
 * Never simulates or fabricates a successful OAuth sign-in.
 */
export default function GoogleSignInButton({
  label = 'Continue with Google',
  intent = 'login',
  disabled = false,
  onError,
}: GoogleSignInButtonProps) {
  const [isRedirecting, setIsRedirecting] = useState(false);

  const handleClick = () => {
    if (isRedirecting || disabled) return;

    const googleLoginUrl = authService.getGoogleLoginUrl(intent);
    if (!googleLoginUrl) {
      onError?.(
        'Google Sign-In requires VITE_API_BASE_URL to be configured for the backend OAuth endpoint (/auth/google/login).'
      );
      return;
    }

    setIsRedirecting(true);
    try {
      window.location.assign(googleLoginUrl);
    } catch {
      setIsRedirecting(false);
      onError?.('Unable to redirect to Google authentication. Please try again.');
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled || isRedirecting}
      aria-busy={isRedirecting || undefined}
      className="cs-pill-link h-[46px] w-full justify-center rounded-[14px] px-4 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cs-coral)] disabled:cursor-not-allowed disabled:opacity-60 sm:h-[50px]"
    >
      {isRedirecting ? (
        <>
          <Spinner size="sm" label="Connecting to Google" />
          <span>Redirecting to Google...</span>
        </>
      ) : (
        <>
          <svg
            className="h-[18px] w-[18px] shrink-0"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path
              fill="#4285F4"
              d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3.01h3.87c2.26-2.08 3.56-5.15 3.56-8.66Z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3.01c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.11A12 12 0 0 0 12 24Z"
            />
            <path
              fill="#FBBC05"
              d="M5.28 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.28V6.61H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.39l4-3.11Z"
            />
            <path
              fill="#EA4335"
              d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4 3.11c.95-2.84 3.6-4.95 6.72-4.95Z"
            />
          </svg>
          <span>{label}</span>
        </>
      )}
    </button>
  );
}

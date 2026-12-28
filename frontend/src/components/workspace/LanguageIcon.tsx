import type { LanguageId } from '../../types/workspace';

interface LanguageIconProps {
  languageId: LanguageId;
  className?: string;
}

/**
 * Crisp SVG badges for supported programming languages (no emoji).
 */
export default function LanguageIcon({ languageId, className = 'h-5 w-5' }: LanguageIconProps) {
  switch (languageId) {
    case 'c':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <polygon points="12,2 21,7 21,17 12,22 3,17 3,7" fill="#2b5b9e" />
          <path
            d="M15.4 9.5a4.2 4.2 0 1 0 0 5"
            fill="none"
            stroke="#ffffff"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'cpp':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <polygon points="12,2 21,7 21,17 12,22 3,17 3,7" fill="#1b5998" />
          <path
            d="M12.2 9.4a3.6 3.6 0 1 0 0 5.2"
            fill="none"
            stroke="#ffffff"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <path
            d="M14.3 12h2.4M15.5 10.8v2.4M17.8 12h2.4M19 10.8v2.4"
            stroke="#ffffff"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'python':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <path
            d="M11.9 3c-2.8 0-2.6 1.2-2.6 1.2v1.3h2.7v.6H7.2S4.5 5.8 4.5 9.1s2.3 3.2 2.3 3.2h1.3V10.8s-.1-2.3 2.2-2.3h3.6s2.1 0 2.1-2V4.4S16.3 3 11.9 3Zm-1.4 1.3a.6.6 0 1 1 0 1.2.6.6 0 0 1 0-1.2Z"
            fill="#3776ab"
          />
          <path
            d="M12.1 21c2.8 0 2.6-1.2 2.6-1.2v-1.3H12v-.6h4.8s2.7.3 2.7-3-2.3-3.2-2.3-3.2h-1.3v1.5s.1 2.3-2.2 2.3h-3.6s-2.1 0-2.1 2v2.1S7.7 21 12.1 21Zm1.4-1.3a.6.6 0 1 1 0-1.2.6.6 0 0 1 0 1.2Z"
            fill="#ffd343"
          />
        </svg>
      );
    case 'html':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <path d="M4 3h16l-1.5 16.2L12 21l-6.5-1.8L4 3Z" fill="#e34f26" />
          <path
            d="M16.5 7.5H7.8l.4 4h7.8l-.5 4.4L12 17l-3.5-1-.2-2.2"
            fill="none"
            stroke="#ffffff"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'css':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <path d="M4 3h16l-1.5 16.2L12 21l-6.5-1.8L4 3Z" fill="#264de4" />
          <path
            d="M7.8 7.5h8.4l-.4 4H8.6l-.2 0h7.1l-.4 4.2-3.1 1-3.1-1-.2-2"
            fill="none"
            stroke="#ffffff"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'javascript':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="3" fill="#f7df1e" />
          <path
            d="M11 10.5v5.2c0 1.4-.7 2.1-1.9 2.1-.9 0-1.5-.4-1.8-1.1M17.2 11.4c-.3-.7-.9-1-1.7-1-1 0-1.7.5-1.7 1.3 0 .9.7 1.2 1.8 1.6 1.1.4 1.9.9 1.9 2 0 1.2-.9 2-2.3 2-1.1 0-2-.5-2.4-1.4"
            fill="none"
            stroke="#1f2423"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'java':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <path
            d="M7 13.5h8.5a2.5 2.5 0 0 1 0 5H8.8A2.8 2.8 0 0 1 6 15.7v-2.2h1Z"
            fill="none"
            stroke="#ea6c3a"
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
          <path
            d="M15.5 14h1.3a1.7 1.7 0 0 1 0 3.4h-1.3"
            fill="none"
            stroke="#ea6c3a"
            strokeWidth="1.5"
          />
          <path
            d="M10.2 10.6c-.9-1.2 1.4-2.4.3-4.1M13.2 10.6c-.8-1 .9-2 .1-3.3"
            fill="none"
            stroke="#5382a1"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path d="M5.5 20.2h12" stroke="#5382a1" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case 'php':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <ellipse cx="12" cy="12" rx="9.5" ry="6.2" fill="#777bb3" />
          <text
            x="12"
            y="14.2"
            textAnchor="middle"
            fill="#ffffff"
            fontSize="6.8"
            fontWeight="700"
            fontFamily="monospace"
          >
            PHP
          </text>
        </svg>
      );
    case 'ruby':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <polygon points="7,4 17,4 21,9 12,20 3,9" fill="#cc342d" />
          <polyline
            points="3,9 21,9 12,20 7,9 12,4 17,9"
            fill="none"
            stroke="#ffffff"
            strokeOpacity="0.55"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'go':
      return (
        <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
          <rect x="2.5" y="4.5" width="19" height="15" rx="4" fill="#00add8" />
          <text
            x="12"
            y="14.8"
            textAnchor="middle"
            fill="#ffffff"
            fontSize="8.5"
            fontWeight="700"
            fontFamily="monospace"
          >
            GO
          </text>
        </svg>
      );
  }
}

import { useState } from 'react';
import { getTheme, setTheme, type Theme } from '../theme';

const NEXT: Record<Theme, Theme> = { auto: 'light', light: 'dark', dark: 'auto' };
const LABEL: Record<Theme, string> = { auto: 'Theme: same as this device', light: 'Theme: light', dark: 'Theme: dark' };

/** Sun, moon, or half of each (follow the device). Drawn as lines so it sits quietly in the bar. */
function ThemeIcon({ theme }: { theme: Theme }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {theme === 'dark' ? (
        <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
      ) : theme === 'light' ? (
        <>
          <circle cx="12" cy="12" r="4.2" />
          <path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" />
        </>
      ) : (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor" stroke="none" />
        </>
      )}
    </svg>
  );
}

/** Device setting → light → dark → device setting. */
export function ThemeToggle() {
  const [theme, set] = useState<Theme>(getTheme);
  const next = NEXT[theme];
  return (
    <button
      type="button"
      className="icon-btn theme-toggle"
      onClick={() => { setTheme(next); set(next); }}
      aria-label={`${LABEL[theme]}. Switch to ${next === 'auto' ? 'the device setting' : next}.`}
      title={`${LABEL[theme]} (click to change)`}
    >
      <ThemeIcon theme={theme} />
    </button>
  );
}

/** A question mark that opens the guide. */
export function HelpLink() {
  return (
    <a href="#/help" className="icon-btn help-link" aria-label="How it works" title="How it works">
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M9.6 9.4a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.7" />
        <circle cx="12" cy="17" r="0.6" fill="currentColor" />
      </svg>
    </a>
  );
}

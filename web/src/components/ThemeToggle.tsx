import { useState } from 'react';
import { getTheme, setTheme, type Theme } from '../theme';

const NEXT: Record<Theme, Theme> = { auto: 'light', light: 'dark', dark: 'auto' };
const ICON: Record<Theme, string> = { auto: '🌓', light: '☀️', dark: '🌙' };
const LABEL: Record<Theme, string> = { auto: 'Theme: same as this device', light: 'Theme: light', dark: 'Theme: dark' };

/** A small round switch in the corner: device setting → light → dark → device setting. */
export function ThemeToggle() {
  const [theme, set] = useState<Theme>(getTheme);
  const next = NEXT[theme];
  return (
    <button
      type="button"
      className="corner-fab theme-fab"
      onClick={() => { setTheme(next); set(next); }}
      aria-label={`${LABEL[theme]}. Switch to ${next === 'auto' ? 'the device setting' : next}.`}
      title={`${LABEL[theme]} (click to change)`}
    >
      <span aria-hidden>{ICON[theme]}</span>
    </button>
  );
}

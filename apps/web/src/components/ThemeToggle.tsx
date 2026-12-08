import { useState } from 'react';

export type Theme = 'light' | 'dark';
export const THEME_STORAGE_KEY = 'akai-theme';

export function resolveTheme(stored: string | null, prefersDark: boolean): Theme {
  if (stored === 'light' || stored === 'dark') return stored;
  return prefersDark ? 'dark' : 'light';
}

export function applyTheme(
  theme: Theme,
  root: HTMLElement = document.documentElement,
  storage: Pick<Storage, 'setItem'> = localStorage,
) {
  root.dataset.bsTheme = theme;
  try {
    storage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage errors in restricted browsing contexts.
  }
}

function readCurrentTheme(): Theme {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.dataset.bsTheme === 'dark' ? 'dark' : 'light';
}

export function ThemeToggle({ className = '' }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>(readCurrentTheme);
  const next: Theme = theme === 'dark' ? 'light' : 'dark';

  function handleToggle() {
    applyTheme(next);
    setTheme(next);
  }

  return (
    <button
      type="button"
      className={`icon-btn ${className}`.trim()}
      onClick={handleToggle}
      aria-label={`Switch to ${next} mode`}
      title={`Switch to ${next} mode`}
    >
      <i className={`bi ${theme === 'dark' ? 'bi-sun-fill' : 'bi-moon-stars-fill'}`} aria-hidden="true" />
    </button>
  );
}

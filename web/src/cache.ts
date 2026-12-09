// Small client-side caches that make the app feel instant:
// - the signed-in profile, kept in localStorage so a returning visitor sees
//   the app straight away while the session is checked in the background;
// - page data (company page, my groups, a group), kept in memory for this
//   tab so going back to a page shows it at once and refreshes quietly.
import type { Me } from './api';

const ME_KEY = 'ss.me';

export const meCache = {
  get(): Me | null {
    try {
      return JSON.parse(localStorage.getItem(ME_KEY) ?? 'null') as Me | null;
    } catch {
      return null;
    }
  },
  set(me: Me) {
    try {
      localStorage.setItem(ME_KEY, JSON.stringify(me));
    } catch {
      /* storage full or blocked: the cache is only a speed-up */
    }
  },
  clear: () => localStorage.removeItem(ME_KEY),
};

const pages = new Map<string, unknown>();
const pending = new Map<string, Promise<unknown>>();

export const pageCache = {
  get: <T,>(key: string) => pages.get(key) as T | undefined,
  set: (key: string, value: unknown) => pages.set(key, value),
  drop: (prefix: string) => {
    for (const k of pages.keys()) if (k.startsWith(prefix)) pages.delete(k);
  },
  clear: () => {
    pages.clear();
    pending.clear();
  },
  /** Load ahead of time (e.g. while someone finishes their profile). */
  prefetch<T>(key: string, load: () => Promise<T>) {
    if (pages.has(key) || pending.has(key)) return;
    const p = load()
      .then((v) => {
        pages.set(key, v);
        return v;
      })
      .catch(() => undefined)
      .finally(() => pending.delete(key));
    pending.set(key, p);
  },
};

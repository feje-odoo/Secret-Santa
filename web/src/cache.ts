// Small client-side caches that make the app feel instant:
// - the signed-in profile, kept in localStorage so a returning visitor sees
//   the app straight away while the session is checked in the background;
// - page data (company page, my groups, a group), kept in memory for this
//   tab so going back to a page shows it at once and refreshes quietly.
//   The company page, my groups and updates are also kept on the device, so
//   they show at once when the app is opened again. Group pages (which hold
//   your match) stay in memory only. Signing out clears everything.
import type { Me } from './api';

const ME_KEY = 'ss.me';
const PAGES_KEY = 'ss.pages';
const KEEP = ['dashboard', 'groups_mine', 'notifications'];
const MAX_AGE = 7 * 86400000;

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
let owner: string | null = null;
// Bumped on sign-out, so a load still on its way can't put the last person's data back.
let generation = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function save() {
  if (saveTimer || !owner) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (!owner) return;
    const data: Record<string, unknown> = {};
    for (const k of KEEP) if (pages.has(k)) data[k] = pages.get(k);
    try {
      localStorage.setItem(PAGES_KEY, JSON.stringify({ owner, at: Date.now(), data }));
    } catch {
      /* only a speed-up */
    }
  }, 400);
}

export const pageCache = {
  get: <T,>(key: string) => pages.get(key) as T | undefined,
  set: (key: string, value: unknown) => {
    pages.set(key, value);
    if (KEEP.includes(key)) save();
  },
  drop: (prefix: string) => {
    for (const k of pages.keys()) if (k.startsWith(prefix)) pages.delete(k);
  },
  clear: () => {
    pages.clear();
    pending.clear();
    owner = null;
    generation++;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    localStorage.removeItem(PAGES_KEY);
  },
  /** Bring back the pages kept on this device for this person. */
  restore(userId: string) {
    if (owner === userId) return;
    owner = userId;
    try {
      const saved = JSON.parse(localStorage.getItem(PAGES_KEY) ?? 'null');
      if (saved?.owner !== userId || Date.now() - saved.at > MAX_AGE) return;
      for (const [k, v] of Object.entries(saved.data ?? {})) if (!pages.has(k)) pages.set(k, v);
    } catch {
      /* ignore a damaged copy */
    }
  },
  /** Note a page's own load, so a prefetch for the same page doesn't repeat it. */
  loading<T>(key: string, p: Promise<T>) {
    const tracked = p.catch(() => undefined).finally(() => {
      if (pending.get(key) === tracked) pending.delete(key);
    });
    pending.set(key, tracked);
    return p;
  },
  /** A load already on its way (from prefetch), if any. */
  inflight: <T,>(key: string) => pending.get(key) as Promise<T | undefined> | undefined,
  /** Load ahead of time, e.g. the pages someone is likely to open next. */
  prefetch<T>(key: string, load: () => Promise<T>, opts: { refresh?: boolean } = {}) {
    if ((!opts.refresh && pages.has(key)) || pending.has(key)) return;
    const gen = generation;
    const p = load()
      .then((v) => {
        if (gen !== generation) return undefined;
        pageCache.set(key, v);
        return v;
      })
      .catch(() => undefined)
      .finally(() => pending.delete(key));
    pending.set(key, p);
  },
};

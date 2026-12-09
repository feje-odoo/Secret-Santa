import {
  createContext, useCallback, useContext, useEffect, useRef, useState,
  type ButtonHTMLAttributes, type ReactNode,
} from 'react';
import { ApiError } from './api';
import type { GroupStatus, Person } from './api';
import { pageCache } from './cache';

// ---------------------------------------------------------------------------
// Buttons, fields, cards
// ---------------------------------------------------------------------------

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'gold';
  loading?: boolean;
  block?: boolean;
  small?: boolean;
};

export function Button({ variant = 'primary', loading, block, small, className = '', children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      className={`btn btn-${variant}${block ? ' btn-block' : ''}${small ? ' btn-small' : ''} ${className}`}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <span className="spinner" aria-hidden /> : null}
      <span>{children}</span>
    </button>
  );
}

export function Field({
  label, hint, error, children, id,
}: { label: ReactNode; hint?: ReactNode; error?: string | null; children: ReactNode; id: string }) {
  return (
    <div className={`field${error ? ' field-error' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {hint ? <p className="field-hint" id={`${id}-hint`}>{hint}</p> : null}
      {error ? <p className="field-msg" role="alert">{error}</p> : null}
    </div>
  );
}

export function Card({ children, className = '', as: As = 'section', ...rest }: { children: ReactNode; className?: string; as?: 'section' | 'div' | 'article' } & Record<string, unknown>) {
  return <As className={`card ${className}`} {...rest}>{children}</As>;
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="loading" role="status">
      <span className="spinner spinner-lg" aria-hidden />
      <span className="sr-only">{label}…</span>
    </div>
  );
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'error' | 'success' | 'warn'; children: ReactNode }) {
  return <div className={`notice notice-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>{children}</div>;
}

export function Empty({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon" aria-hidden>{icon}</div>
      <h3>{title}</h3>
      {children}
    </div>
  );
}

type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

export function Avatar({ name, emoji, bg, sticker, size = 'md' }: {
  name: string; emoji?: string | null; bg?: string | null; sticker?: string | null; size?: AvatarSize;
}) {
  const initial = (name || '?').trim().charAt(0).toUpperCase();
  // Stable hue from the name so avatars without a background still differ.
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return (
    <span className={`avatar avatar-${size}${bg ? ` avatar-bg-${bg}` : ''}`} style={{ ['--hue' as string]: h }} aria-hidden>
      <span className="avatar-face">{emoji || initial}</span>
      {sticker ? <span className="avatar-sticker">{sticker}</span> : null}
    </span>
  );
}

/** A person's avatar, from the fields the server returns for them. */
export function PersonAvatar({ p, size }: { p: Pick<Person, 'display_name' | 'avatar_emoji'> & Partial<Person>; size?: AvatarSize }) {
  return <Avatar name={p.display_name} emoji={p.avatar_emoji} bg={p.avatar_bg} sticker={p.avatar_sticker} size={size} />;
}

const STATUS_LABEL: Record<GroupStatus, string> = {
  open: 'Open for sign-up',
  drawn: 'Names drawn',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export function StatusPill({ status, needsRedraw, exchangeDate }: { status: GroupStatus; needsRedraw?: boolean; exchangeDate?: string }) {
  let label = STATUS_LABEL[status];
  let cls: string = status;
  if (needsRedraw) {
    label = 'Needs a re-draw';
    cls = 'warn';
  } else if (status === 'drawn' && exchangeDate && exchangeDate <= new Date().toISOString().slice(0, 10)) {
    label = 'Exchange in progress';
  }
  return <span className={`pill pill-${cls}`}>{label}</span>;
}

/** A ribbon-style progress bar. */
export function Ribbon({ value, max, label }: { value: number; max: number; label: string }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  return (
    <div className="ribbon-row">
      <div className="ribbon-label">
        <span>{label}</span>
        <span className="ribbon-count">{value}/{max}</span>
      </div>
      <div className="ribbon" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
        <div className="ribbon-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function PageHeader({ eyebrow, title, children }: { eyebrow?: ReactNode; title: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-header">
      {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
      <h1>{title}</h1>
      {children}
    </header>
  );
}

// ---------------------------------------------------------------------------
// Dialog
// ---------------------------------------------------------------------------

export function Dialog({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="dialog" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()} aria-labelledby="dialog-title">
      <div className="dialog-body">
        <h2 id="dialog-title">{title}</h2>
        {children}
      </div>
    </dialog>
  );
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

type Toast = { id: number; text: string; kind: 'info' | 'error' | 'success' };
const ToastCtx = createContext<(text: string, kind?: Toast['kind']) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>{t.text}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);

export function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.detail;
  return 'Something went wrong. Please try again.';
}

// ---------------------------------------------------------------------------
// Data loading hook
// ---------------------------------------------------------------------------

/**
 * Load data for a page. With a cache key, the last result shows at once
 * (and refreshes in the background), so moving between pages feels instant.
 */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = [], cacheKey?: string) {
  const [data, setDataState] = useState<T | null>(() => (cacheKey ? pageCache.get<T>(cacheKey) ?? null : null));
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const keyRef = useRef(cacheKey);
  keyRef.current = cacheKey;
  const setData = useCallback((d: T) => {
    if (keyRef.current) pageCache.set(keyRef.current, d);
    setDataState(d);
  }, []);
  const first = useRef(true);
  const reload = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    try {
      // On first load, join a prefetch that is already on its way.
      const ahead = first.current && keyRef.current ? pageCache.inflight<T>(keyRef.current) : undefined;
      first.current = false;
      const key = keyRef.current;
      const d = (ahead && (await ahead)) || (await (key ? pageCache.loading(key, load()) : load()));
      if (n === seq.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (n === seq.current) setError(e);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    reload();
  }, [reload]);
  // A load that finishes after the page has closed (e.g. after signing out) is dropped.
  useEffect(() => () => {
    seq.current++;
  }, []);
  return { data, error, loading, reload, setData };
}

export function LoadError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <Notice kind="error">
      <p>{errorText(error)}</p>
      <Button variant="secondary" small onClick={retry}>Try again</Button>
    </Notice>
  );
}

export function formatDate(iso: string | null | undefined, opts: Intl.DateTimeFormatOptions = {}): string {
  if (!iso) return '';
  // Dates without a time are calendar dates: render them in UTC so they
  // never shift a day for people in other time zones.
  const d = iso.length === 10 ? new Date(`${iso}T12:00:00Z`) : new Date(iso);
  return d.toLocaleDateString(undefined, {
    weekday: 'short', day: 'numeric', month: 'short',
    ...(iso.length === 10 ? { timeZone: 'UTC' } : {}),
    ...opts,
  });
}

export function relativeTime(iso: string): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  if (Math.abs(diff) < 60) return 'just now';
  if (Math.abs(diff) < 3600) return rtf.format(-Math.round(diff / 60), 'minute');
  if (Math.abs(diff) < 86400) return rtf.format(-Math.round(diff / 3600), 'hour');
  if (Math.abs(diff) < 86400 * 30) return rtf.format(-Math.round(diff / 86400), 'day');
  return formatDate(iso, { year: 'numeric' });
}

/** Whole days from today (UTC) until a YYYY-MM-DD date. */
export function daysUntil(date: string): number {
  const today = new Date().toISOString().slice(0, 10);
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
}

export function countdown(date: string): string {
  const d = daysUntil(date);
  if (d === 0) return 'today';
  if (d === 1) return 'tomorrow';
  if (d > 1) return `in ${d} days`;
  if (d === -1) return 'yesterday';
  return `${-d} days ago`;
}

export function money(amount: number | null, currency: string): string {
  if (amount == null) return '';
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency', currency, maximumFractionDigits: Number(amount) % 1 === 0 ? 0 : 2,
    }).format(Number(amount));
  } catch {
    return `${amount} ${currency}`;
  }
}

export function budget(min: number | null, max: number | null, currency: string): string {
  if (min != null && max != null) return Number(min) === Number(max) ? money(max, currency) : `${money(min, currency)}–${money(max, currency)}`;
  if (max != null) return `up to ${money(max, currency)}`;
  if (min != null) return `from ${money(min, currency)}`;
  return 'No budget set';
}

export const todayIso = () => new Date().toISOString().slice(0, 10);

/** A starting guess for someone's country from their browser's region (e.g. en-IN -> India). */
export function guessCountry(): string {
  try {
    const langs = navigator.languages?.length ? navigator.languages : [navigator.language];
    for (const l of langs) {
      const region = new Intl.Locale(l).maximize().region;
      if (region && /^[A-Z]{2}$/.test(region)) {
        return new Intl.DisplayNames(['en'], { type: 'region' }).of(region) ?? '';
      }
    }
  } catch {
    /* older browsers: no guess */
  }
  return '';
}

/** "  belgium " -> "Belgium"; leaves deliberate capitals ("USA", "Hong Kong") alone. */
export function tidyCountry(s: string): string {
  const t = s.trim().replace(/\s+/g, ' ');
  if (t !== t.toLowerCase()) return t;
  return t.replace(/(^|[\s-])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());
}

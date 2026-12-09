/** Shopping links on wishlists: tidy what people paste, and show where a link goes. */

export const MAX_LINKS = 5;

/** Turn "flipkart.com/x" or "http://…" into an https address, or null if it isn't one. */
export function tidyLink(raw: string): string | null {
  let v = raw.trim();
  if (!v) return null;
  if (/^http:\/\//i.test(v)) v = 'https://' + v.slice(7);
  else if (!/^https:\/\//i.test(v)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return null; // another scheme, e.g. javascript:
    v = 'https://' + v;
  }
  try {
    const u = new URL(v);
    if (u.protocol !== 'https:' || !u.hostname.includes('.') || /\s/.test(v)) return null;
    return v;
  } catch {
    return null;
  }
}

/** "www.flipkart.com" → "flipkart.com". */
export function linkSite(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

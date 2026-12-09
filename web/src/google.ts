// "Sign in with Google" using the plain OpenID Connect redirect flow: no
// Google script runs on our pages. We send the browser to Google with a
// one-time nonce and state, Google sends it back to this page with a signed
// ID token in the URL fragment, and the auth-google function verifies it.
import { config } from './config';

const KEY = 'ss.google';

const random = () => {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** Where Google sends people back: this page without its fragment. */
export const redirectUri = () => `${location.origin}${location.pathname.replace(/index\.html$/, '')}`;

export function startGoogleSignIn() {
  const state = random();
  const nonce = random();
  sessionStorage.setItem(KEY, JSON.stringify({ state, nonce }));
  const params = new URLSearchParams({
    client_id: config.googleClientId,
    redirect_uri: redirectUri(),
    response_type: 'id_token',
    scope: 'openid email profile',
    nonce,
    state,
    prompt: 'select_account',
  });
  // With a single company domain, Google shows only matching accounts.
  if (config.allowedDomains.length === 1) params.set('hd', config.allowedDomains[0]);
  location.assign(`${config.googleAuthUrl}?${params}`);
}

export type GoogleResult = { idToken: string; nonce: string } | { error: string };

let pending: GoogleResult | null = null;

/**
 * Run once at start-up, before the router reads the URL. If Google just sent
 * us back, take the token out of the address bar (so it is not kept in
 * history) and hold it for the sign-in page.
 */
export function captureGoogleResponse() {
  const hash = location.hash.replace(/^#/, '');
  if (!/(^|&)(id_token|error)=/.test(hash) || !/(^|&)state=/.test(hash)) return;
  const p = new URLSearchParams(hash);
  const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { state: string; nonce: string } | null;
  sessionStorage.removeItem(KEY);
  history.replaceState(null, '', `${location.pathname}${location.search}#/signin`);
  if (!saved || p.get('state') !== saved.state) {
    pending = { error: 'That sign-in attempt expired. Please try again.' };
  } else if (p.get('error')) {
    pending = { error: p.get('error') === 'access_denied' ? 'Sign-in was cancelled.' : 'Google sign-in did not complete. Please try again.' };
  } else {
    pending = { idToken: p.get('id_token') ?? '', nonce: saved.nonce };
  }
}

let claimed = false;

/** The result captured at start-up. Only the first caller gets it. */
export function claimGoogleResult(): GoogleResult | null {
  if (claimed || !pending) return null;
  claimed = true;
  return pending;
}

/** Whether a Google response is waiting (for showing a spinner). */
export const hasGoogleResult = () => pending !== null;

let warmed = false;
/**
 * Wake the sign-in function (and its cache of Google's keys) while the person
 * is still choosing their account, so the check is quick when they return.
 */
export function warmUpSignIn(call: () => Promise<unknown>) {
  if (warmed) return;
  warmed = true;
  call().catch(() => undefined);
}

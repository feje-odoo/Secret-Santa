import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, fn, type Me } from '../api';
import { returnTo, useAuth } from '../auth';
import { config } from '../config';
import { deviceLabel } from '../device';
import { claimGoogleResult, hasGoogleResult, startGoogleSignIn, warmUpSignIn } from '../google';
import { Link, navigate } from '../router';
import { Button, Field, Notice, errorText, Emoji } from '../ui';

export const SUGGESTED_NAME_KEY = 'ss.suggestedName';

function GoogleMark() {
  return (
    <svg className="google-mark" viewBox="0 0 48 48" aria-hidden width="20" height="20">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/** Start the sign-in function early, so the check after Google is quick. */
export function useWarmUp() {
  useEffect(() => {
    if (config.googleClientId) warmUpSignIn(() => fn('auth-google', { warmup: true }));
  }, []);
}

/** The short "why this is safe" list shown next to the sign-in button. */
export function PrivacyPoints({ compact }: { compact?: boolean }) {
  const org = config.orgName;
  const points: [string, string, string][] = [
    ['🔑', 'No password', 'Your Google login does the work.'],
    ['🙈', 'Email never stored', 'Google confirms who you are; we keep only a scrambled fingerprint.'],
    ['🔒', org ? `${org} accounts only` : 'Work accounts only', 'Nothing in your Google account is read or changed.'],
  ];
  return (
    <ul className={`trust${compact ? ' trust-compact' : ''}`}>
      {points.map(([icon, title, text]) => (
        <li key={title}>
          <span className="trust-icon" aria-hidden><Emoji e={icon} /></span>
          <span><strong>{title}</strong>{compact ? null : <span className="muted"> · {text}</span>}</span>
        </li>
      ))}
    </ul>
  );
}

export function GoogleSignInButton({ label, large, busy: busyProp }: { label: string; large?: boolean; busy?: boolean }) {
  const [clicked, setClicked] = useState(false);
  const busy = busyProp || clicked;
  // Coming back with the browser's Back button from Google's page.
  useEffect(() => {
    const reset = (e: PageTransitionEvent) => e.persisted && setClicked(false);
    window.addEventListener('pageshow', reset);
    return () => window.removeEventListener('pageshow', reset);
  }, []);
  if (!config.googleClientId) {
    return <Notice kind="warn">Google sign-in isn’t configured for this build (VITE_GOOGLE_CLIENT_ID).</Notice>;
  }
  return (
    <Button block className={`btn-google${large ? ' btn-xl' : ''}`} variant="secondary" loading={busy}
      onClick={() => { setClicked(true); startGoogleSignIn(); }}>
      {busy ? 'Signing you in…' : <><GoogleMark /><span className="btn-google-label">{label}</span></>}
    </Button>
  );
}

export function SignIn() {
  const auth = useAuth();
  useWarmUp();
  const [method, setMethod] = useState<'google' | 'email'>('google');
  const [googleBusy, setGoogleBusy] = useState(hasGoogleResult);
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const codeRef = useRef<HTMLInputElement>(null);
  const joining = sessionStorage.getItem('ss.returnTo')?.startsWith('/join/');

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function finish(token: string, profile?: Me | null) {
    const me = await auth.signedIn(token, profile);
    // New users go through onboarding first; it picks up the return path.
    if (me.onboarded) navigate(returnTo.take() ?? '/', { replace: true });
    else navigate('/', { replace: true });
  }

  // Coming back from Google: verify the token on the server.
  useEffect(() => {
    const r = claimGoogleResult();
    if (!r) return;
    if ('error' in r) {
      setError(r.error);
      setGoogleBusy(false);
      return;
    }
    fn<{ token: string; is_new: boolean; name?: string; me?: Me }>('auth-google', { id_token: r.idToken, nonce: r.nonce, device: deviceLabel() })
      .then((res) => {
        if (res.name) sessionStorage.setItem(SUGGESTED_NAME_KEY, res.name);
        return finish(res.token, res.me);
      })
      .catch((err) => {
        setError(errorText(err));
        setGoogleBusy(false);
      });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const domainHint = config.allowedDomains.length
    ? `Use your ${config.allowedDomains.map((d) => `@${d}`).join(' or ')} address.`
    : 'Use your work email address.';

  async function requestCode(e?: FormEvent) {
    e?.preventDefault();
    setError(null);
    const value = email.trim();
    if (!value) return setError('Enter your work email.');
    const domain = value.split('@')[1]?.toLowerCase();
    if (config.allowedDomains.length && domain && !config.allowedDomains.includes(domain)) {
      return setError(`${domainHint} This app is for colleagues only.`);
    }
    setBusy(true);
    try {
      const res = await fn<{ ok: true; dev_code?: string }>('auth-request-code', { email: value });
      setDevCode(res.dev_code ?? null);
      setStep('code');
      setCode('');
      setCooldown(30);
      setTimeout(() => codeRef.current?.focus(), 50);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function verify(value = code) {
    setError(null);
    const digits = value.replace(/\D/g, '');
    if (digits.length !== 6) return setError('Enter the 6-digit code from the email.');
    setBusy(true);
    try {
      const res = await fn<{ token: string; is_new: boolean; me?: Me }>('auth-verify-code', {
        email: email.trim(), code: digits, device: deviceLabel(),
      });
      await finish(res.token, res.me);
    } catch (err) {
      setError(errorText(err));
      if (err instanceof ApiError && ['too_many_attempts', 'code_expired'].includes(err.code)) setCode('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="signin">
      <Link to="/" className="brand brand-centered" aria-label="Back to start">
        <span className="brand-mark" aria-hidden><Emoji e="🎁" /></span>
        <span className="brand-name">{config.appName}</span>
      </Link>
      <div className="card card-tag signin-card">
        <span className="tag-hole" aria-hidden />
        {method === 'google' ? (
          <div className="signin-google">
            <h1>{joining ? 'Log in to join the group' : config.orgName ? `Log in with your ${config.orgName} account` : 'Log in'}</h1>
            <p className="muted">
              {googleBusy
                ? 'Checking with Google. This takes a moment.'
                : `Use your ${config.allowedDomains.length ? config.allowedDomains.map((d) => `@${d}`).join(' or ') : 'work'} Google account. You’ll stay logged in on this device.`}
            </p>
            {error ? <Notice kind="error">{error}</Notice> : null}
            <GoogleSignInButton large busy={googleBusy} label="Continue with Google" />
            <PrivacyPoints />
            {config.emailEnabled ? (
              <div className="signin-alt">
                <button type="button" className="link" onClick={() => { setMethod('email'); setError(null); }}>
                  Use an email code instead
                </button>
              </div>
            ) : null}
          </div>
        ) : step === 'email' ? (
          <form onSubmit={requestCode} noValidate>
            <h1>{joining ? 'Sign in to join the group' : 'Sign in'}</h1>
            <p className="muted">We’ll email you a 6-digit code. No password needed, and you’ll stay signed in on this device.</p>
            <Field id="email" label="Work email" hint={domainHint} error={error}>
              <input
                id="email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false}
                value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus
                aria-describedby="email-hint" placeholder={`you@${config.allowedDomains[0] ?? 'company.com'}`}
              />
            </Field>
            <Button type="submit" block loading={busy}>Email me a code</Button>
            <div className="signin-alt">
              <button type="button" className="link" onClick={() => { setMethod('google'); setError(null); }}>
                Sign in with Google instead
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); verify(); }} noValidate>
            <h1>Check your email</h1>
            <p className="muted">We sent a code to <strong>{email.trim()}</strong>. It expires in 10 minutes.</p>
            {devCode ? (
              <Notice kind="warn">Development mode: your code is <strong className="mono">{devCode}</strong></Notice>
            ) : null}
            <Field id="code" label="6-digit code" error={error}>
              <input
                id="code" ref={codeRef} className="code-input" inputMode="numeric" autoComplete="one-time-code"
                pattern="[0-9]*" maxLength={7} value={code}
                onChange={(e) => {
                  const v = e.target.value.replace(/[^\d]/g, '').slice(0, 6);
                  setCode(v);
                  if (v.length === 6) verify(v);
                }}
              />
            </Field>
            <Button type="submit" block loading={busy}>Sign in</Button>
            <div className="signin-alt">
              <button type="button" className="link" disabled={cooldown > 0 || busy} onClick={() => requestCode()}>
                {cooldown > 0 ? `Resend code (${cooldown}s)` : 'Resend code'}
              </button>
              <button type="button" className="link" onClick={() => { setStep('email'); setError(null); }}>
                Use a different email
              </button>
            </div>
            <p className="fine">Not there? Check your junk folder. Company filters sometimes hold new senders for a few minutes.</p>
          </form>
        )}
      </div>
      <p className="fine center">
        By signing in you agree to the <Link to="/privacy">privacy notice</Link>.
      </p>
    </div>
  );
}

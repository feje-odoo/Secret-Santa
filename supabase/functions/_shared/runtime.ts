// Deno-side helpers for the Edge Functions: config, CORS, JSON responses,
// calling database functions with the service key, and sending email.
import { GOOGLE_ISSUERS, allowedOrigins, parseList, type Jwks } from './logic.ts';

// Secrets are pasted into the Supabase dashboard by hand, so ignore stray
// spaces and line breaks around them.
export const env = (name: string, fallback = ''): string => Deno.env.get(name)?.trim() ?? fallback;

export const config = {
  pepper: env('EMAIL_HASH_PEPPER'),
  allowedDomains: parseList(env('ALLOWED_EMAIL_DOMAINS')),
  adminEmails: parseList(env('ADMIN_EMAILS')),
  appUrl: env('APP_URL'),
  appName: env('APP_NAME', 'Secret Santa'),
  origins: allowedOrigins(env('APP_URL'), env('ALLOWED_ORIGINS')),
  // Google sign-in (the main sign-in method). The issuer and key URL only
  // change for the local stack's stand-in Google.
  googleClientId: env('GOOGLE_CLIENT_ID'),
  googleIssuers: env('GOOGLE_ISSUER') ? [env('GOOGLE_ISSUER')] : GOOGLE_ISSUERS,
  googleJwksUrl: env('GOOGLE_JWKS_URL', 'https://www.googleapis.com/oauth2/v3/certs'),
  // Email (sign-in codes and email invites) is off unless a provider is set:
  // none | log (dev) | resend | brevo.
  emailProvider: env('EMAIL_PROVIDER', 'none').toLowerCase(),
  emailApiKey: env('EMAIL_API_KEY'),
  emailFrom: env('EMAIL_FROM', 'Secret Santa <santa@example.com>'),
  // Dev only, and only with the "log" provider: returns codes in the response
  // so you can test with fake addresses. Never enable in production.
  devEchoCodes: env('DEV_ECHO_CODES') === 'true' && env('EMAIL_PROVIDER', 'none').toLowerCase() === 'log',
  // Sign-in code limits per hour (see auth-request-code).
  limitPerIpHour: Number(env('CODE_LIMIT_PER_IP_HOUR', '300')),
  limitGlobalHour: Number(env('CODE_LIMIT_GLOBAL_HOUR', '1000')),
  supabaseUrl: env('SUPABASE_URL'),
  serviceKey: env('SB_SECRET_KEY') || env('SUPABASE_SERVICE_ROLE_KEY'),
};

if (config.pepper.length < 32) {
  console.error('EMAIL_HASH_PEPPER must be set to a random string of at least 32 characters.');
}

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? '';
  const allow = config.origins.includes(origin) ? origin : (config.origins[0] ?? '');
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

export function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json' },
  });
}

export const fail = (req: Request, status: number, error: string, detail: string) =>
  json(req, { ok: false, error, detail }, status);

/** Wrap a handler with CORS preflight, origin check, JSON parsing and errors. */
export function serve(handler: (req: Request, body: Record<string, unknown>) => Promise<Response>) {
  // LOCAL_FUNCTION_PORT is only set by scripts/local-stack.mjs.
  const port = Number(env('LOCAL_FUNCTION_PORT')) || undefined;
  Deno.serve({ port, onListen: () => undefined }, async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) });
    if (req.method !== 'POST') return fail(req, 405, 'method_not_allowed', 'Use POST.');
    const origin = req.headers.get('origin');
    if (origin && !config.origins.includes(origin)) {
      return fail(req, 403, 'origin_not_allowed', 'This site is not allowed to call the API.');
    }
    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return fail(req, 400, 'bad_request', 'Expected a JSON body.');
    }
    try {
      return await handler(req, body ?? {});
    } catch (e) {
      if (e instanceof RpcError) return fail(req, e.status, e.code, e.detail);
      console.error(e);
      return fail(req, 500, 'server_error', 'Something went wrong on our side. Please try again.');
    }
  });
}

export class RpcError extends Error {
  constructor(public status: number, public code: string, public detail: string) {
    super(code);
  }
}

/** Call public.<fn>() through the Data API with the service key. */
export async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', apikey: config.serviceKey };
  if (config.serviceKey.startsWith('eyJ')) headers.Authorization = `Bearer ${config.serviceKey}`;
  const res = await fetch(`${config.supabaseUrl}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(args),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // Our functions raise with message = code and details = human text.
    const code = data?.message ?? 'server_error';
    const detail = data?.details ?? 'Something went wrong on our side. Please try again.';
    const status = code === 'unauthorised' ? 401 : code === 'forbidden' ? 403 : res.status >= 500 ? 500 : 400;
    if (status === 500) console.error('rpc failed', fn, res.status, data);
    throw new RpcError(status, code, detail);
  }
  return data as T;
}

/** Best-effort client IP (for rate limiting only; it is hashed, never stored raw). */
export function clientIp(req: Request): string {
  return (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
}

let jwksCache: { at: number; jwks: Jwks } | null = null;

/** Google's public signing keys, cached for an hour (refetched on an unknown key). */
export async function googleKeys(force = false): Promise<Jwks> {
  if (!force && jwksCache && Date.now() - jwksCache.at < 3600_000) return jwksCache.jwks;
  const res = await fetch(config.googleJwksUrl);
  if (!res.ok) throw new RpcError(502, 'google_unavailable', 'Could not reach Google to check your sign-in. Please try again.');
  jwksCache = { at: Date.now(), jwks: await res.json() };
  return jwksCache.jwks;
}

export const emailEnabled = () => config.emailProvider !== 'none';

export type Email = { to: string; subject: string; html: string; text: string };

/**
 * Send one email through the configured provider. The address is used for
 * this request only and is never logged or stored.
 */
export async function sendEmail(msg: Email): Promise<void> {
  const p = config.emailProvider;
  if (p === 'none') {
    throw new RpcError(400, 'email_disabled', 'Email is turned off for this app. Please sign in with Google.');
  }
  if (p === 'log') {
    console.log(`[email:log] subject="${msg.subject}" (recipient withheld)`);
    return;
  }
  let res: Response;
  if (p === 'resend') {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.emailApiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: config.emailFrom, to: [msg.to], subject: msg.subject, html: msg.html, text: msg.text }),
    });
  } else if (p === 'brevo') {
    const m = config.emailFrom.match(/^\s*(.*?)\s*<(.+)>\s*$/);
    const sender = m ? { name: m[1] || config.appName, email: m[2] } : { name: config.appName, email: config.emailFrom };
    res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': config.emailApiKey, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender, to: [{ email: msg.to }], subject: msg.subject, htmlContent: msg.html, textContent: msg.text }),
    });
  } else {
    throw new Error(`Unknown EMAIL_PROVIDER "${p}"`);
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    console.error(`email provider ${p} returned ${res.status}: ${detail.slice(0, 300)}`);
    throw new RpcError(502, 'email_failed', 'We could not send the email just now. Please try again in a minute.');
  }
}

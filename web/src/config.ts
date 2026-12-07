// Build-time configuration. Everything here is public (it ships in the
// bundle); secrets live only in Supabase Edge Function secrets.
const raw = import.meta.env;
// Values are pasted into GitHub settings by hand, so ignore stray spaces and
// line breaks around them (a trailing newline in the Google client ID makes
// Google answer "OAuth client was not found").
const env = Object.fromEntries(
  Object.entries(raw).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]),
) as typeof raw;

const list = (v: string | undefined) =>
  (v ?? '').split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);

export const config = {
  supabaseUrl: (env.VITE_SUPABASE_URL ?? '').replace(/\/+$/, ''),
  anonKey: env.VITE_SUPABASE_ANON_KEY ?? '',
  allowedDomains: list(env.VITE_ALLOWED_EMAIL_DOMAINS),
  appName: env.VITE_APP_NAME || 'Secret Santa',
  defaultCurrency: (env.VITE_DEFAULT_CURRENCY || 'GBP').toUpperCase(),
  privacyContact: env.VITE_PRIVACY_CONTACT || 'the app admin',
  // Google sign-in (OAuth client ID is public by design).
  googleClientId: env.VITE_GOOGLE_CLIENT_ID ?? '',
  // Only overridden by the local stack's stand-in Google.
  googleAuthUrl: env.VITE_GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth',
  // Email sign-in codes and email invites (needs an email provider on the
  // server). Off by default: sign-in is with Google and invites are links.
  emailEnabled: env.VITE_EMAIL_ENABLED === 'true',
};

export const isConfigured = Boolean(config.supabaseUrl && config.anonKey);

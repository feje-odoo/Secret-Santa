// POST { id_token, nonce, device } -> { ok, token, is_new, name, me }.
// The browser got the ID token from Google's sign-in page (redirect flow).
// We verify it here, require a Workspace account on an allowed domain, hash
// the email exactly as the other sign-in paths do, and open a session. The
// email and name are used for this request only; the name is passed back so
// onboarding can suggest it, and is stored only if the person confirms it.
//
// POST { warmup: true } -> { ok }: the sign-in page sends this as it opens,
// so the function has started (and fetched Google's keys) by the time the
// person comes back from Google.
import { emailHash, hmacHex, randomToken, sha256Hex, verifyGoogleIdToken } from '../_shared/logic.ts';
import { clientIp, config, fail, googleKeys, json, rpc, serve } from '../_shared/runtime.ts';

serve(async (req, body) => {
  if (!config.googleClientId) return fail(req, 500, 'not_configured', 'Google sign-in is not configured yet (GOOGLE_CLIENT_ID).');
  if (body.warmup) {
    await googleKeys().catch(() => undefined);
    return json(req, { ok: true });
  }
  const idToken = String(body.id_token ?? '');
  const nonce = String(body.nonce ?? '');

  const opts = { clientId: config.googleClientId, nonce, allowedDomains: config.allowedDomains, issuers: config.googleIssuers };
  let check = await verifyGoogleIdToken(idToken, { ...opts, jwks: await googleKeys() });
  // Google rotates its keys; refetch once if the token names a key we don't have.
  if (!check.ok && check.retryKeys) check = await verifyGoogleIdToken(idToken, { ...opts, jwks: await googleKeys(true) });
  if (!check.ok) return fail(req, 400, check.error, check.detail);

  // One database call: it checks the per-network rate limit, uses up the
  // nonce, opens the session and returns the person's profile.
  const token = randomToken();
  const [ipHash, eh, nonceHash, tokenHash] = await Promise.all([
    hmacHex(config.pepper, `ip:${clientIp(req)}`),
    emailHash(config.pepper, check.email),
    sha256Hex(`nonce:${nonce}`),
    sha256Hex(token),
  ]);
  const res = await rpc<{ ok: boolean; is_new?: boolean; me?: unknown; error?: string; detail?: string }>('auth_google_sign_in', {
    p_email_hash: eh,
    p_nonce_hash: nonceHash,
    p_token_hash: tokenHash,
    p_device: String(body.device ?? '').slice(0, 80),
    p_is_admin: config.adminEmails.includes(check.email),
    p_rate_bucket: `google:ip:${ipHash}`,
  });
  if (!res.ok) {
    const status = res.error === 'rate_limited' ? 429 : 400;
    return fail(req, status, res.error ?? 'invalid_token', res.detail ?? 'Sign-in failed. Please try again.');
  }
  return json(req, { ok: true, token, is_new: res.is_new, me: res.me, name: res.is_new ? check.name : undefined });
});

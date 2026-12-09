// POST { email, code, device } -> { ok, token, is_new, me }. Creates a long-lived
// session (about a year, extended each time the app opens). The token is
// returned once; the database keeps only its SHA-256.
import { checkWorkEmail, cleanCode, codeHash, emailHash, hmacHex, randomToken, sha256Hex } from '../_shared/logic.ts';
import { clientIp, config, emailEnabled, fail, json, rpc, serve } from '../_shared/runtime.ts';

serve(async (req, body) => {
  if (!emailEnabled()) return fail(req, 400, 'email_disabled', 'Email codes are turned off. Please sign in with Google.');
  const check = checkWorkEmail(String(body.email ?? ''), config.allowedDomains);
  if (!check.ok) return fail(req, 400, check.error, check.detail);
  const code = cleanCode(String(body.code ?? ''));
  if (!code) return fail(req, 400, 'invalid_code', 'Enter the 6-digit code from the email.');

  const ipHash = await hmacHex(config.pepper, `ip:${clientIp(req)}`);
  const ok = await rpc<boolean>('auth_rate_hit', { p_bucket: `verify:ip:${ipHash}`, p_max: 600, p_window_seconds: 3600 });
  if (!ok) return fail(req, 429, 'rate_limited', 'Too many attempts. Please wait a few minutes and try again.');

  const eh = await emailHash(config.pepper, check.email);
  const token = randomToken();
  const res = await rpc<{ ok: boolean; is_new?: boolean; me?: unknown; error?: string; detail?: string }>('auth_verify_code', {
    p_email_hash: eh,
    p_code_hash: await codeHash(config.pepper, eh, code),
    p_token_hash: await sha256Hex(token),
    p_device: String(body.device ?? '').slice(0, 80),
    p_is_admin: config.adminEmails.includes(check.email),
  });
  if (!res.ok) return fail(req, 400, res.error ?? 'invalid_code', res.detail ?? 'That code did not work.');
  return json(req, { ok: true, token, is_new: res.is_new, me: res.me });
});

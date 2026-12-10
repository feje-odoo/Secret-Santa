import { useState, type FormEvent } from 'react';
import { fn, session } from '../api';
import { track } from '../analytics';
import { config } from '../config';
import { Button, Field, Notice, errorText, useToast } from '../ui';

export function inviteUrl(token: string) {
  const base = window.location.href.replace(/#.*$/, '');
  return `${base}#/join/link/${token}`;
}

export function InvitePanel({ groupId, groupName, token, onInvited, canEmail = true }: { groupId: string; groupName: string; token: string | null; onInvited: () => void; canEmail?: boolean }) {
  const toast = useToast();
  const [emails, setEmails] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ sent: number; failed: number; rejected: { email: string }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const url = token ? inviteUrl(token) : null;
  const canShare = typeof navigator.share === 'function';

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast('Invite link copied', 'success');
    } catch {
      window.prompt('Copy this invite link:', url);
    }
    track('invite_sent', { channel: 'link', method: 'copy' });
  }

  async function share() {
    if (!url) return;
    try {
      await navigator.share({ title: groupName, text: `Join our Secret Santa “${groupName}”!`, url });
      track('invite_sent', { channel: 'link', method: 'share' });
    } catch {
      /* cancelled */
    }
  }

  async function sendEmails(e: FormEvent) {
    e.preventDefault();
    const list = emails.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
    if (list.length === 0) return setError('Add at least one work email.');
    setBusy(true);
    setError(null);
    try {
      const res = await fn('send-invites', { session: session.get(), group_id: groupId, emails: list });
      setResult(res);
      setEmails(res.rejected.map((r: { email: string }) => r.email).join('\n'));
      if (res.sent) {
        toast(`Sent ${res.sent} invite${res.sent === 1 ? '' : 's'}`, 'success');
        onInvited();
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="invite-panel">
      {url ? (
        <div className="invite-link">
          <input readOnly value={url} aria-label="Invite link" onFocus={(e) => e.target.select()} />
          <Button variant="secondary" small onClick={copy}>Copy link</Button>
          {canShare ? <Button variant="secondary" small onClick={share}>Share…</Button> : null}
        </div>
      ) : (
        <p className="muted">The shareable link is turned off. {canEmail ? 'Turn it back on in Organiser tools.' : 'Ask an organiser to turn it back on.'}</p>
      )}
      <p className="fine">Anyone with the link still has to sign in with their work account to join.</p>

      {config.emailEnabled && canEmail ? (
      <form onSubmit={sendEmails} className="invite-emails">
        <Field id="invite-emails" label="Or invite by email" hint={`Paste one or more ${config.allowedDomains[0] ? `@${config.allowedDomains[0]} ` : ''}addresses. Each gets a single-use link. We don’t keep the addresses.`} error={error}>
          <textarea id="invite-emails" rows={2} value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="sam@company.com, alex@company.com" />
        </Field>
        <Button type="submit" variant="secondary" small loading={busy}>Send invites</Button>
      </form>
      ) : null}
      {result && (result.failed > 0 || result.rejected.length > 0) ? (
        <Notice kind="warn">
          {result.failed > 0 ? <p>{result.failed} email{result.failed === 1 ? '' : 's'} could not be sent. Try again in a minute.</p> : null}
          {result.rejected.length > 0 ? <p>{result.rejected.length} address{result.rejected.length === 1 ? ' isn’t' : 'es aren’t'} a valid work email and {result.rejected.length === 1 ? 'was' : 'were'} skipped (left in the box above).</p> : null}
        </Notice>
      ) : null}
    </div>
  );
}

import { useState } from 'react';
import { rpc, type Device, type Me } from '../api';
import { useAuth, useMe } from '../auth';
import { relativeTime } from '../format';
import { safariStayHint } from '../device';
import { ListSkeleton } from '../components/Skeleton';
import { navigate } from '../router';
import { Button, Dialog, Field, LoadError, Notice, PageHeader, errorText, useLoad, useToast } from '../ui';

export function Settings() {
  const me = useMe();
  const auth = useAuth();
  const toast = useToast();
  const devices = useLoad(() => rpc<Device[]>('sessions_list'));
  const [busy, setBusy] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function revoke(d: Device) {
    if (d.is_current) return auth.signOut().then(() => navigate('/'));
    setBusy(d.id);
    try {
      await rpc('session_revoke', { p_session_id: d.id });
      toast(`Signed out ${d.device_label}`, 'success');
      if (devices.data) devices.setData(devices.data.filter((x) => x.id !== d.id));
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  async function revokeAll() {
    if (!window.confirm('Sign out on every device, including this one?')) return;
    setBusy('all');
    try {
      await rpc('sessions_revoke_all');
    } finally {
      auth.signedOutElsewhere();
      navigate('/');
    }
  }

  async function toggleAnalytics(optOut: boolean) {
    setBusy('analytics');
    try {
      auth.setMe(await rpc<Me>('analytics_set_opt_out', { p_opt_out: optOut }));
      toast(optOut ? 'Usage analytics off. Past events deleted.' : 'Thanks! Usage analytics on.', 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  async function exportData() {
    setBusy('export');
    try {
      const data = await rpc('my_data_export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `secret-santa-my-data-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  async function deleteAll() {
    setBusy('delete');
    setDeleteError(null);
    try {
      await rpc('my_data_delete', { p_confirm: confirm });
      auth.signedOutElsewhere();
      navigate('/');
      toast('Your data has been deleted. Take care!', 'success');
    } catch (e) {
      setDeleteError(errorText(e));
      setBusy(null);
    }
  }

  const stayHint = safariStayHint();

  return (
    <div className="narrow">
      <PageHeader eyebrow="Settings" title="Devices & privacy" />

      <section className="card">
        <h2>Your devices</h2>
        <p className="muted">You stay signed in for about a year on each device. Sign out anything you don’t recognise.</p>
        {stayHint ? <Notice kind="info">{stayHint}</Notice> : null}
        {devices.loading && !devices.data ? <ListSkeleton rows={2} /> : null}
        {devices.error ? <LoadError error={devices.error} retry={devices.reload} /> : null}
        <ul className="devices">
          {devices.data?.map((d) => (
            <li key={d.id}>
              <span className="device-icon" aria-hidden>{/iPhone|Android/.test(d.device_label) ? '📱' : /iPad/.test(d.device_label) ? '📲' : '💻'}</span>
              <span className="device-body">
                <strong>{d.device_label}</strong>
                {d.is_current ? <span className="pill pill-open">This device</span> : null}
                <span className="muted">Last used {relativeTime(d.last_seen_at)} · signed in {relativeTime(d.created_at)}</span>
              </span>
              <Button variant="ghost" small loading={busy === d.id} onClick={() => revoke(d)}>Sign out</Button>
            </li>
          ))}
        </ul>
        <Button variant="secondary" onClick={revokeAll} loading={busy === 'all'}>Sign out everywhere</Button>
      </section>

      <section className="card">
        <h2>Usage analytics</h2>
        <p className="muted">
          Anonymous events like “joined a group”, under a random ID. Never your name, wishlist or pairings. They help the
          app get better.
        </p>
        <label className="check">
          <input type="checkbox" checked={!me.analytics_opt_out} disabled={busy === 'analytics'} onChange={(e) => toggleAnalytics(!e.target.checked)} />
          <span>Share anonymous usage events</span>
        </label>
      </section>

      <section className="card">
        <h2>Your data</h2>
        <p className="muted">Download everything the app holds about you, or delete it all for good.</p>
        <div className="row">
          <Button variant="secondary" onClick={exportData} loading={busy === 'export'}>Download my data</Button>
          <Button variant="danger" onClick={() => setDeleting(true)}>Delete my data</Button>
        </div>
      </section>

      <Dialog open={deleting} onClose={() => { setDeleting(false); setConfirm(''); setDeleteError(null); }} title="Delete all your data?">
        <p>This permanently removes your profile, wishlist, groups, gift status, devices and analytics record.</p>
        <ul className="checklist small">
          <li>Groups you’re in before the draw simply lose you as a member.</li>
          <li>If a draw already happened, the organiser is asked to re-run it. They won’t be told it was you.</li>
          <li>Company-wide totals that were already counted stay as anonymous numbers.</li>
        </ul>
        <p>You can sign in again later as a brand-new user.</p>
        <Field id="confirm-delete" label={<>Type <strong>DELETE</strong> to confirm</>} error={deleteError}>
          <input id="confirm-delete" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
        </Field>
        <div className="row">
          <Button variant="danger" disabled={confirm !== 'DELETE'} loading={busy === 'delete'} onClick={deleteAll}>Delete everything</Button>
          <Button variant="ghost" onClick={() => setDeleting(false)}>Keep my data</Button>
        </div>
      </Dialog>
      {me.is_admin ? <Notice kind="info">You’re a platform admin. Admin tools are in the menu.</Notice> : null}
    </div>
  );
}

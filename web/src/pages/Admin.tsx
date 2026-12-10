// Platform admin: the builder's private analytics view (funnel, activation,
// retention, DAU) plus account and group moderation. Aggregates only.
import { useState, type FormEvent } from 'react';
import { fn, rpc, session } from '../api';
import { useMe } from '../auth';
import { BarList, Columns, MeterList, StatTile } from '../components/charts';
import { formatDate, relativeTime } from '../format';
import { Link } from '../router';
import { Button, Empty, Field, LoadError, Notice, PageHeader, Spinner, StatusPill, errorText, useLoad, useToast, Emoji } from '../ui';
import type { GroupStatus } from '../api';

type Analytics = {
  generated_at: string;
  users: { registered: number; active: number; onboarded: number; opted_out: number; with_department: number };
  funnel: { event: string; users: number; events: number }[];
  activation: { new_users: number; activated: number };
  return_7d: { eligible: number; returned: number };
  invites: { email_sent: number; email_accepted: number; link_joins: number; open_joins: number; link_shares: number };
  groups: { by_status: Record<string, number>; eligible_for_draw: number; drawn_or_later: number; avg_size: number | null; avg_days_draw_to_exchange: number | null };
  gifts: { assignments: number; revealed: number; purchased: number; given: number; received: number };
  satisfaction: { responses: number; average: number | null; distribution: Record<string, number> };
  devices: Record<string, number>;
  daily_active: { day: string; users: number }[];
  departments: { department: string; users: number }[];
};

const EVENT_LABELS: Record<string, string> = {
  sign_in_completed: 'Signed in', group_created: 'Created a group', group_joined: 'Joined a group',
  invite_sent: 'Sent an invite', invite_accepted: 'Accepted an invite', draw_completed: 'Ran a draw',
  reveal_viewed: 'Unwrapped their match', gift_marked_purchased: 'Bought a gift', gift_marked_given: 'Gave a gift',
  gift_marked_received: 'Got a gift', group_completed: 'Group completed', feedback_submitted: 'Rated the experience',
  dashboard_viewed: 'Opened the company page', join_requested: 'Asked to join a group',
  join_request_decided: 'Answered a join request', group_left: 'Left a group', group_deleted: 'Deleted a group',
  help_viewed: 'Opened the help page',
};

const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '–');

export function Admin() {
  const me = useMe();
  const [tab, setTab] = useState<'analytics' | 'accounts' | 'groups'>('analytics');
  if (!me.is_admin) {
    return <div className="narrow"><Empty icon="🔒" title="Admins only"><Link to="/groups">Back to my groups</Link></Empty></div>;
  }
  return (
    <div className="page admin">
      <PageHeader eyebrow="Platform admin" title="Behind the scenes" />
      <div className="segmented tabs-admin" role="tablist">
        {(['analytics', 'accounts', 'groups'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} aria-pressed={tab === t} onClick={() => setTab(t)}>
            {t === 'analytics' ? 'Product analytics' : t === 'accounts' ? 'Accounts' : 'Groups'}
          </button>
        ))}
      </div>
      {tab === 'analytics' ? <AnalyticsTab /> : tab === 'accounts' ? <AccountsTab /> : <GroupsTab />}
    </div>
  );
}

function Target({ value, target }: { value: number | null; target: number }) {
  if (value == null) return <>target {Math.round(target * 100)}%</>;
  const ok = value >= target;
  return <span className={ok ? 'ok' : 'warn'}>{ok ? '✓' : '▲'} target {Math.round(target * 100)}%</span>;
}

function AnalyticsTab() {
  const { data: a, error, loading, reload } = useLoad(() => rpc<Analytics>('admin_analytics'));
  if (loading && !a) return <Spinner />;
  if (error && !a) return <LoadError error={error} retry={reload} />;
  if (!a) return null;

  const ratio = (x: number, y: number) => (y > 0 ? x / y : null);
  const activation = ratio(a.activation.activated, a.activation.new_users);
  const inviteConv = ratio(a.invites.email_accepted, a.invites.email_sent);
  const drawRate = ratio(a.groups.drawn_or_later, a.groups.eligible_for_draw);
  const giftRate = ratio(a.gifts.given, a.gifts.assignments);
  const ret = ratio(a.return_7d.returned, a.return_7d.eligible);

  return (
    <div className="admin-grid">
      <p className="fine">Updated {relativeTime(a.generated_at)} · {a.users.opted_out} people opted out of analytics and are not counted in events. <button className="link small" onClick={reload}>Refresh</button></p>

      <section className="card">
        <h2>Season goals</h2>
        <div className="kpis kpis-6">
          <StatTile label="Registered users" value={a.users.registered} sub={<span className={a.users.registered >= 100 ? 'ok' : 'warn'}>{a.users.registered >= 100 ? '✓' : '▲'} target 100</span>} />
          <StatTile label="Activation (24h)" value={pct(a.activation.activated, a.activation.new_users)} sub={<Target value={activation} target={0.7} />} />
          <StatTile label="Invite conversion" value={pct(a.invites.email_accepted, a.invites.email_sent)} sub={<Target value={inviteConv} target={0.6} />} />
          <StatTile label="Draw completion" value={pct(a.groups.drawn_or_later, a.groups.eligible_for_draw)} sub={<Target value={drawRate} target={0.8} />} />
          <StatTile label="Gift completion" value={pct(a.gifts.given, a.gifts.assignments)} sub={<Target value={giftRate} target={0.85} />} />
          <StatTile label="7-day return" value={pct(a.return_7d.returned, a.return_7d.eligible)} sub={<Target value={ret} target={0.5} />} />
          <StatTile label="Satisfaction" value={a.satisfaction.average != null ? `${a.satisfaction.average}/5` : '–'}
            sub={<>{a.satisfaction.average != null ? <span className={a.satisfaction.average >= 4.3 ? 'ok' : 'warn'}>{a.satisfaction.average >= 4.3 ? '✓' : '▲'} target 4.3 · </span> : 'target 4.3 · '}{a.satisfaction.responses} responses</>} />
        </div>
      </section>

      <section className="card">
        <h2>Funnel</h2>
        <p className="muted">Unique people (by pseudonymous ID) who did each step at least once.</p>
        <BarList label="People per funnel step" rows={a.funnel.map((f) => ({
          name: EVENT_LABELS[f.event] ?? f.event, value: f.users, tip: `${EVENT_LABELS[f.event] ?? f.event}: ${f.users} people, ${f.events} events`,
        }))} />
      </section>

      <section className="card">
        <h2>Daily active users</h2>
        <p className="muted">Distinct people with any event, last 30 days.</p>
        <Columns label="Daily active users, last 30 days" points={a.daily_active.map((d) => ({ x: d.day, label: formatDate(d.day), value: d.users }))} />
      </section>

      <div className="admin-two">
        <section className="card">
          <h2>Gifts after the draw</h2>
          <p className="muted">Where people drop off, out of {a.gifts.assignments} matches.</p>
          <MeterList label="Gift progress" rows={[
            { name: 'Unwrapped', value: a.gifts.revealed, max: a.gifts.assignments },
            { name: 'Bought', value: a.gifts.purchased, max: a.gifts.assignments },
            { name: 'Given', value: a.gifts.given, max: a.gifts.assignments },
            { name: 'Received', value: a.gifts.received, max: a.gifts.assignments },
          ]} />
        </section>
        <section className="card">
          <h2>Invites</h2>
          <p className="muted">Which channel works better?</p>
          <BarList label="Joins by channel" rows={[
            { name: 'Joined via link', value: a.invites.link_joins },
            { name: 'Joined via email', value: a.invites.email_accepted },
            { name: 'Joined from dashboard', value: a.invites.open_joins },
          ]} />
          <p className="fine">{a.invites.link_shares} link copies/shares · {a.invites.email_sent} email invites sent</p>
        </section>
        <section className="card">
          <h2>Devices</h2>
          <BarList label="People by device type" rows={Object.entries(a.devices).sort((x, y) => y[1] - x[1]).map(([k, v]) => ({ name: k[0].toUpperCase() + k.slice(1), value: v }))} />
        </section>
        <section className="card">
          <h2>Groups</h2>
          <dl className="facts">
            {Object.entries(a.groups.by_status).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
            <div><dt>Average size</dt><dd>{a.groups.avg_size ?? '–'}</dd></div>
            <div><dt>Draw → exchange</dt><dd>{a.groups.avg_days_draw_to_exchange != null ? `${a.groups.avg_days_draw_to_exchange} days` : '–'}</dd></div>
          </dl>
        </section>
      </div>
    </div>
  );
}

function AccountsTab() {
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ display_name?: string; deactivated?: boolean; active_sessions?: number; groups?: number; action: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(action: string, e?: FormEvent) {
    e?.preventDefault();
    if (action === 'delete' && !window.confirm('Permanently delete this person’s data? This cannot be undone.')) return;
    setBusy(action);
    setError(null);
    try {
      const r = await fn('admin-account', { session: session.get(), email, action });
      setResult(r);
      if (action !== 'lookup') toast('Done', 'success');
    } catch (err) {
      setError(errorText(err));
      setResult(null);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card narrow-card">
      <h2>Find an account</h2>
      <p className="muted">Emails aren’t stored, so enter the person’s work email. It is hashed to find their account.</p>
      <form onSubmit={(e) => run('lookup', e)} className="form-stack">
        <Field id="admin-email" label="Work email" error={error}>
          <input id="admin-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
        </Field>
        <Button type="submit" variant="secondary" loading={busy === 'lookup'}>Look up</Button>
      </form>
      {result && result.action !== 'delete' ? (
        <div className="account-result">
          <p><strong>{result.display_name || '(no name yet)'}</strong> · {result.deactivated ? 'Deactivated' : 'Active'} · {result.active_sessions} signed-in device(s) · {result.groups} group(s)</p>
          <div className="row">
            {result.deactivated
              ? <Button small variant="secondary" loading={busy === 'reactivate'} onClick={() => run('reactivate')}>Reactivate</Button>
              : <Button small variant="secondary" loading={busy === 'deactivate'} onClick={() => run('deactivate')}>Deactivate (leaver)</Button>}
            <Button small variant="secondary" loading={busy === 'revoke_sessions'} onClick={() => run('revoke_sessions')}>Sign out all devices</Button>
            <Button small variant="danger" loading={busy === 'delete'} onClick={() => run('delete')}>Delete data</Button>
          </div>
          <p className="fine">Deactivating signs them out everywhere and removes them from active groups (organisers are asked to re-draw if needed).</p>
        </div>
      ) : result?.action === 'delete' ? <Notice kind="success">Account deleted.</Notice> : null}
    </section>
  );
}

type AdminGroup = { id: string; name: string; emoji: string; department: string | null; status: GroupStatus; hidden: boolean; private?: boolean; needs_redraw: boolean; exchange_date: string; created_at: string; members: number };

function GroupsTab() {
  const toast = useToast();
  const { data, error, loading, reload, setData } = useLoad(() => rpc<AdminGroup[]>('admin_groups'));
  async function toggle(g: AdminGroup) {
    const flip = (hidden: boolean) => data && setData(data.map((x) => (x.id === g.id ? { ...x, hidden } : x)));
    flip(!g.hidden);
    try {
      await rpc('admin_group_set_hidden', { p_group: g.id, p_hidden: !g.hidden });
      toast(g.hidden ? 'Group visible on the dashboard' : 'Group hidden from the dashboard', 'success');
    } catch (e) {
      flip(g.hidden);
      toast(errorText(e), 'error');
    }
  }
  if (loading && !data) return <Spinner />;
  if (error && !data) return <LoadError error={error} retry={reload} />;
  if (!data?.length) return <Empty icon="🎄" title="No groups yet" />;
  return (
    <section className="card">
      <table className="data-table">
        <thead><tr><th scope="col">Group</th><th scope="col">Status</th><th scope="col">People</th><th scope="col">Exchange</th><th scope="col">Dashboard</th></tr></thead>
        <tbody>
          {data.map((g) => (
            <tr key={g.id}>
              <th scope="row"><Emoji e={g.emoji} /> {g.name}<span className="muted small"> {g.private ? '🔒 private ' : ''}{g.department ?? ''}</span></th>
              <td><StatusPill status={g.status} needsRedraw={g.needs_redraw} /></td>
              <td>{g.members}</td>
              <td>{formatDate(g.exchange_date)}</td>
              <td><Button small variant="ghost" onClick={() => toggle(g)}>{g.hidden ? 'Unhide' : 'Hide'}</Button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

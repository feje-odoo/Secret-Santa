// The company page, and home after signing in: start a group, or find one
// to join. Aggregates only: group names, sizes and progress counts. Never
// people, pairings or wishlists.
import { useEffect, useMemo, useState } from 'react';
import { groupDo, rpc, type DashboardGroup } from '../api';
import { track } from '../analytics';
import { useMe } from '../auth';
import { pageCache } from '../cache';
import { BarList, MeterList } from '../components/charts';
import { CompanySkeleton } from '../components/Skeleton';
import { pages, warmGroups, warmOnHover } from '../loaders';
import { config } from '../config';
import { budget, countdown, formatDate } from '../format';
import { Link, navigate } from '../router';
import { Button, Empty, LoadError, StatusPill, errorText, useLoad, useToast, Emoji, EmojiText } from '../ui';

type Stage = 'active' | 'joinable' | 'completed' | 'all';
const STAGES: [Stage, string][] = [['active', 'Active'], ['joinable', 'Open to join'], ['completed', 'Finished'], ['all', 'All']];
const ORDER = { open: 0, drawn: 1, completed: 2, cancelled: 3 } as const;

// Open groups, and drawn groups waiting for a re-draw after someone left.
const canJoin = (g: DashboardGroup) => (g.status === 'open' || g.status === 'drawn') && !g.is_member && !g.join_blocker;

export function DashboardPage() {
  const me = useMe();
  const { data, error, loading, reload, setData } = useLoad(pages.dashboard.load, [], pages.dashboard.key);
  // The groups I'm in are the ones I'm most likely to open next.
  useEffect(() => {
    if (data) warmGroups(data.groups.filter((g) => g.is_member), 4);
  }, [data]);
  const [q, setQ] = useState('');
  const [country, setCountry] = useState('all');
  const [dept, setDept] = useState('all');
  const [stage, setStage] = useState<Stage>('active');
  // Stats start folded away, so the groups come first; remembered per device.
  const [statsOpen, setStatsOpen] = useState(() => { try { return localStorage.getItem('ss.statsOpen') === '1'; } catch { return false; } });

  const departments = useMemo(
    () => [...new Set((data?.groups ?? []).map((g) => g.department).filter(Boolean) as string[])].sort(),
    [data],
  );
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.groups ?? [])
      .filter((g) =>
        (!needle || g.name.toLowerCase().includes(needle) || (g.department ?? '').toLowerCase().includes(needle)) &&
        (country === 'all' || (g.country ?? '').toLowerCase() === country) &&
        (dept === 'all' || g.department === dept) &&
        (stage === 'all' ||
          (stage === 'active' && (g.status === 'open' || g.status === 'drawn')) ||
          (stage === 'joinable' && canJoin(g)) ||
          (stage === 'completed' && g.status === 'completed')))
      .sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.exchange_date.localeCompare(b.exchange_date) || a.name.localeCompare(b.name));
  }, [data, q, country, dept, stage]);

  const filtered = (k: string, v: string) => track('dashboard_filtered', { filter: k, value: k === 'search' ? 'text' : v });

  if (loading && !data) return <CompanySkeleton />;
  if (error && !data) return <div className="narrow"><LoadError error={error} retry={reload} /></div>;
  if (!data) return null;

  const h = data.headline;
  const mine = data.groups.filter((g) => g.is_member).length;
  const activeMine = data.groups.filter((g) => g.is_member && (g.status === 'open' || g.status === 'drawn')).length;
  const joinable = data.groups.filter(canJoin).length;
  const countries = data.countries ?? [];
  const first = me.display_name.split(' ')[0];

  const update = (id: string, patch: Partial<DashboardGroup>) =>
    setData({ ...data, groups: data.groups.map((g) => (g.id === id ? { ...g, ...patch } : g)) });

  return (
    <div className="page company">
      <header className="company-head">
        <p className="eyebrow">Hi {first} <Emoji e={me.avatar_emoji ?? '👋'} /></p>
        <h1 className="display-sm">Secret Santa{config.orgName ? ` at ${config.orgName}` : ''}</h1>
        <p className="lede">
          {h.active_groups > 0
            ? `${h.active_groups} ${h.active_groups === 1 ? 'group is' : 'groups are'} running right now${joinable ? `, and ${joinable} ${joinable === 1 ? 'is' : 'are'} open to join` : ''}.`
            : 'No groups are running yet. Be the first to start one!'}
        </p>
      </header>

      {!me.country ? (
        <div className="profile-nudge" role="note">
          <span aria-hidden><Emoji e="📍" /></span>
          <span><strong>Add your country</strong> so colleagues can find groups near them, and you can find theirs.</span>
          <Link to="/profile" className="btn btn-secondary btn-small">Add country</Link>
        </div>
      ) : null}
      {me.has_wishlist === false && activeMine > 0 ? (
        <div className="profile-nudge" role="note">
          <span aria-hidden><Emoji e="📝" /></span>
          <span><strong>Your wishlist is empty.</strong> You’re in {activeMine} {activeMine === 1 ? 'group' : 'groups'}: give your Secret Santa a few ideas.</span>
          <Link to="/profile" className="btn btn-secondary btn-small">Write my wishlist</Link>
        </div>
      ) : null}

      <section className="start-banner" aria-labelledby="start-title">
        <span className="start-banner-art" aria-hidden><Emoji e="🎄" /></span>
        <div className="start-banner-text">
          <h2 id="start-title">Start your own group</h2>
          <p>Name it, set a budget, share one link with your team. Takes a minute.</p>
        </div>
        <div className="start-banner-actions">
          <Link to="/groups/new" className="btn btn-gold">Start a group</Link>
          <Link to="/groups" className="btn btn-on-dark">My groups{mine ? ` (${mine})` : ''}</Link>
        </div>
      </section>

      <details className="fold stats-fold" open={statsOpen}
        onToggle={(e) => { const open = e.currentTarget.open; setStatsOpen(open); try { localStorage.setItem('ss.statsOpen', open ? '1' : ''); } catch { /* private mode */ } }}>
        <summary>
          <span className="fold-icon" aria-hidden><Emoji e="📊" /></span>
          <span className="fold-title">
            <strong>Company stats</strong>
            <span className="fold-teaser">
              {h.participants.toLocaleString()} {h.participants === 1 ? 'person' : 'people'} playing · {h.countries.toLocaleString()} {h.countries === 1 ? 'country' : 'countries'} · {h.gifts_given.toLocaleString()} {h.gifts_given === 1 ? 'gift' : 'gifts'} given
            </span>
          </span>
        </summary>
        <div className="fold-body">
          <dl className="stat-strip" aria-label="This season so far">
            <div><dt>Active groups</dt><dd>{h.active_groups.toLocaleString()}</dd></div>
            <div><dt>People playing</dt><dd>{h.participants.toLocaleString()}</dd></div>
            <div><dt>{h.countries === 1 ? 'Country' : 'Countries'}</dt><dd>{h.countries.toLocaleString()}</dd></div>
            <div><dt>Gifts given</dt><dd>{h.gifts_given.toLocaleString()}</dd></div>
          </dl>
          <div className="dash-bottom">
            {countries.length ? (
              <section className="card">
                <h2>Playing around the world</h2>
                <p className="muted small">People in groups, by each group’s country.</p>
                <BarList label="People taking part by country" rows={countries.map((c) => ({
                  name: c.country, value: c.participants,
                  tip: `${c.country}: ${c.participants} ${c.participants === 1 ? 'person' : 'people'} in ${c.groups} ${c.groups === 1 ? 'group' : 'groups'}`,
                }))} />
              </section>
            ) : null}
            {data.departments.length ? (
              <section className="card">
                <h2>Taking part, by team</h2>
                <p className="muted small">People in at least one group, out of everyone signed up from that team.</p>
                <MeterList
                  label="Participation by team"
                  rows={data.departments.map((d) => ({
                    name: d.department, value: d.participants, max: d.people,
                    figure: `${Math.round((d.participants / Math.max(1, d.people)) * 100)}%`,
                    tip: `${d.department}: ${d.participants} of ${d.people} taking part`,
                  }))}
                />
              </section>
            ) : null}
            <section className="card">
              <h2>Fastest to finish <Emoji e="🏁" /></h2>
              {data.fastest.length ? (
                <ol className="podium">
                  {data.fastest.map((f, i) => (
                    <li key={i}><span className="podium-rank"><Emoji e={['🥇', '🥈', '🥉'][i]} /></span><span><Emoji e={f.emoji} /> {f.name}</span><span className="muted">{f.days} days</span></li>
                  ))}
                </ol>
              ) : <p className="muted">No group has finished yet. Who’ll be first?</p>}
            </section>
          </div>
        </div>
      </details>

      <section aria-labelledby="groups-title" className="company-groups">
        <div className="section-head">
          <h2 id="groups-title">Groups <span className="count">{groups.length}</span></h2>
        </div>
        <div className="filters" role="search">
          <input type="search" placeholder="Search groups or teams" aria-label="Search groups" value={q}
            onChange={(e) => setQ(e.target.value)} onBlur={() => q && filtered('search', q)} />
          <div className="segmented" role="group" aria-label="Show">
            {STAGES.map(([s, label]) => (
              <button key={s} aria-pressed={stage === s} onClick={() => { setStage(s); filtered('stage', s); }}>{label}</button>
            ))}
          </div>
          {departments.length > 1 ? (
            <select aria-label="Filter by team" value={dept} onChange={(e) => { setDept(e.target.value); filtered('department', 'set'); }}>
              <option value="all">All teams</option>
              {departments.map((d) => <option key={d}>{d}</option>)}
            </select>
          ) : null}
        </div>
        {countries.length > 1 ? (
          <div className="chips" role="group" aria-label="Filter by country">
            <button className="chip" aria-pressed={country === 'all'} onClick={() => setCountry('all')}><Emoji e="🌍" /> All countries</button>
            {countries.map((c) => {
              const key = c.country.toLowerCase();
              return (
                <button key={key} className="chip" aria-pressed={country === key}
                  onClick={() => { setCountry(country === key ? 'all' : key); filtered('country', 'set'); }}>
                  {c.country} <span className="chip-count">{c.groups}</span>
                </button>
              );
            })}
          </div>
        ) : null}

        {groups.length === 0 ? (
          <Empty icon={data.groups.length ? '🔍' : '🎁'} title={data.groups.length ? 'No groups match' : 'No groups yet'}>
            <p>{data.groups.length ? 'Try another filter, or start a group of your own.' : 'Start the first group and invite your team.'}</p>
            {data.groups.length && (stage !== 'all' || country !== 'all' || q || dept !== 'all') ? (
              <Button variant="secondary" small onClick={() => { setStage('all'); setCountry('all'); setQ(''); setDept('all'); }}>Show all groups</Button>
            ) : <Link to="/groups/new" className="btn btn-primary">Start a group</Link>}
          </Empty>
        ) : (
          <ul className="gcard-grid">
            {groups.map((g) => <GroupCard key={g.id} g={g} onChange={(patch) => update(g.id, patch)} />)}
          </ul>
        )}
      </section>

    </div>
  );
}

function GroupCard({ g, onChange }: { g: DashboardGroup; onChange: (patch: Partial<DashboardGroup>) => void }) {
  const sub = [g.country ? `📍 ${g.country}` : null, g.department].filter(Boolean).join(' · ');
  return (
    <li className={`gcard${g.is_member ? ' gcard-mine' : ''}`}>
      <div className="gcard-top">
        <span className="gcard-emoji" aria-hidden><Emoji e={g.emoji} /></span>
        <div className="gcard-title">
          <h3>{g.is_member ? <Link to={`/g/${g.id}`}>{g.name}</Link> : g.name}</h3>
          {sub ? <p className="gcard-sub"><EmojiText text={sub} /></p> : null}
        </div>
        {g.is_member ? <span className="pill pill-ghost">{g.private ? <><Emoji e="🔒" /> Private · You’re in</> : 'You’re in'}</span> : null}
      </div>
      {g.description ? <p className="gcard-desc">{g.description}</p> : null}
      <dl className="gcard-facts">
        <div><dt>People</dt><dd>{g.members}{g.max_participants ? ` / ${g.max_participants}` : ''}</dd></div>
        <div><dt>Budget</dt><dd>{budget(g.budget_min, g.budget_max, g.currency)}</dd></div>
        <div><dt>Exchange</dt><dd>{formatDate(g.exchange_date, { weekday: undefined })} <span className="muted">· {countdown(g.exchange_date)}</span></dd></div>
      </dl>
      <GroupProgress g={g} />
      <CardAction g={g} onChange={onChange} />
    </li>
  );
}

function GroupProgress({ g }: { g: DashboardGroup }) {
  if (g.status === 'open') {
    return (
      <div className="gcard-progress">
        <StatusPill status="open" />
        <span className="small muted">{g.draw_date ? `Names drawn ${formatDate(g.draw_date)}` : 'Names drawn when the organiser is ready'}</span>
      </div>
    );
  }
  if (g.status === 'completed') {
    return (
      <div className="gcard-progress">
        <StatusPill status="completed" />
        <span className="small muted">{g.received} of {g.participants} gifts received <Emoji e="🎉" /></span>
      </div>
    );
  }
  return (
    <div className="gcard-progress gcard-progress-drawn">
      <StatusPill status="drawn" exchangeDate={g.exchange_date} />
      <MeterList label={`${g.name} progress`} rows={[
        { name: 'Unwrapped', value: g.revealed ?? 0, max: g.participants },
        { name: 'Given', value: g.given, max: g.participants },
        { name: 'Received', value: g.received, max: g.participants },
      ]} />
    </div>
  );
}

function CardAction({ g, onChange }: { g: DashboardGroup; onChange: (patch: Partial<DashboardGroup>) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function ask() {
    setBusy(true);
    try {
      const { result: res, view } = await groupDo<{ status: 'member' | 'pending'; id: string }>('group_request_join', { p_group: g.id });
      pageCache.drop('groups_mine');
      if (view) pageCache.set(`group:${g.id}`, view);
      if (res.status === 'member') {
        toast(`You joined ${g.name}!`, 'success');
        navigate(`/g/${g.id}`);
        return;
      }
      onChange({ my_request: 'pending' });
      toast('Request sent. You’ll get an update when the organiser replies.', 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    onChange({ my_request: null });
    try {
      await rpc('group_cancel_request', { p_group: g.id });
    } catch (e) {
      onChange({ my_request: 'pending' });
      toast(errorText(e), 'error');
    }
  }

  if (g.is_member) {
    return <div className="gcard-action"><Link to={`/g/${g.id}`} className="btn btn-secondary btn-small" {...warmOnHover(g.id)}>Open group →</Link></div>;
  }
  // Drawn groups only take people while a re-draw is pending.
  if (g.status !== 'open' && (g.join_blocker || g.status !== 'drawn')) return null;
  if (g.my_request === 'pending') {
    return (
      <div className="gcard-action">
        <span className="request-sent"><Emoji e="⏳" /> Request sent to the organiser</span>
        <button className="link small" onClick={cancel} disabled={busy}>Cancel request</button>
      </div>
    );
  }
  if (g.my_request === 'declined') {
    return <div className="gcard-action"><span className="small muted">The organiser didn’t accept your request this time.</span></div>;
  }
  if (g.join_blocker) {
    return <div className="gcard-action"><span className="small muted">{g.join_blocker}</span></div>;
  }
  return (
    <div className="gcard-action">
      <Button small variant={g.open_to_all ? 'primary' : 'secondary'} loading={busy} onClick={ask}>
        {g.open_to_all ? 'Join group' : 'Ask to join'}
      </Button>
      <span className="small muted">
        {g.status === 'drawn' ? 'A spot opened up before the re-draw. ' : ''}
        {g.open_to_all ? 'Open to everyone' : 'The organiser approves requests'}
      </span>
    </div>
  );
}

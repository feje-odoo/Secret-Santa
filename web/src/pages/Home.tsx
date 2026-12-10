import { useEffect } from 'react';
import type { GroupSummary } from '../api';
import { useMe } from '../auth';
import { GroupsSkeleton } from '../components/Skeleton';
import { pages, warmGroups, warmOnHover } from '../loaders';
import { countdown, formatDate } from '../format';
import { Link } from '../router';
import { Empty, LoadError, StatusPill, useLoad, Emoji } from '../ui';

export function Home() {
  const me = useMe();
  const { data: groups, error, loading, reload } = useLoad(pages.groupsMine.load, [], pages.groupsMine.key);
  // Old cached shape ({ groups, prefs }) from before this version: ignore it.
  const data = Array.isArray(groups) ? { groups } : null;
  // Start loading the groups people are most likely to open.
  useEffect(() => {
    if (data) warmGroups(data.groups);
  }, [groups]); // eslint-disable-line react-hooks/exhaustive-deps

  const firstName = me.display_name.split(' ')[0];
  return (
    <div className="page">
      <header className="home-header">
        <div>
          <p className="eyebrow">Hi {firstName} <Emoji e={me.avatar_emoji ?? '👋'} /></p>
          <h1 className="display-sm">My groups</h1>
        </div>
        <Link to="/groups/new" className="btn btn-primary">+ Start a group</Link>
      </header>

      {loading && !data ? <GroupsSkeleton /> : null}
      {error ? <LoadError error={error} retry={reload} /> : null}

      {data ? (
        <>
          {me.has_wishlist === false && data.groups.some((g) => g.status === 'open' || g.status === 'drawn') ? (
            <Link to="/profile" className="nudge-card">
              <span className="nudge-icon" aria-hidden><Emoji e="📝" /></span>
              <span>
                <strong>Add your wishlist</strong>
                <span className="muted"> so your Secret Santa knows what you’d love (and what to avoid).</span>
              </span>
              <span aria-hidden className="nudge-arrow">→</span>
            </Link>
          ) : null}

          {data.groups.length === 0 ? (
            <Empty icon="🎄" title="You’re not in a group yet">
              <p>Start one for your team in under a minute, or find a group to join.</p>
              <div className="row-center">
                <Link to="/groups/new" className="btn btn-primary">Start a group</Link>
                <Link to="/" className="btn btn-secondary">Find a group to join</Link>
              </div>
            </Empty>
          ) : (
            <ul className="group-grid" aria-label="Your groups">
              {data.groups.map((g, i) => <GroupTag key={g.id} g={g} i={i} />)}
            </ul>
          )}
        </>
      ) : null}
    </div>
  );
}

function GroupTag({ g, i }: { g: GroupSummary; i: number }) {
  let action: { text: string; hot?: boolean } | null = null;
  const requests = g.pending_requests ?? 0;
  if (g.status === 'open' && requests > 0) action = { text: `${requests} ${requests === 1 ? 'person wants' : 'people want'} to join`, hot: true };
  else if (g.status === 'drawn' && g.needs_redraw && g.role === 'organiser') action = { text: 'Re-run the draw', hot: true };
  else if (g.status === 'drawn' && g.has_assignment && !g.revealed) action = { text: 'Unwrap your match', hot: true };
  else if (g.status === 'drawn' && g.has_assignment && !g.given) action = { text: 'Mark your gift as given' };
  else if (g.status === 'open' && g.role === 'organiser') action = { text: g.members < 3 ? 'Invite more people' : 'Ready to draw names' };
  else if (g.status === 'open') action = { text: g.draw_date ? `Names drawn ${formatDate(g.draw_date)}` : 'Waiting for the draw' };
  else if (g.status === 'completed') action = { text: 'See the reveal' };

  return (
    <li className="gift-tag" style={{ animationDelay: `${i * 60}ms` }}>
      <a href={`#/g/${g.id}`} className="gift-tag-link" {...warmOnHover(g.id)}>
        <span className="tag-hole" aria-hidden />
        <span className="gift-tag-emoji" aria-hidden><Emoji e={g.emoji} /></span>
        <span className="gift-tag-body">
          <span className="gift-tag-name">{g.name}</span>
          <span className="gift-tag-meta">
            <StatusPill status={g.status} needsRedraw={g.needs_redraw} exchangeDate={g.exchange_date} />
            <span>{g.members} {g.members === 1 ? 'person' : 'people'}</span>
            {g.role === 'organiser' ? <span>Organiser</span> : null}
            {g.country ? <span><Emoji e="📍" /> {g.country}</span> : null}
            {g.private ? <span><Emoji e="🔒" /> Private</span> : null}
            {g.unread_messages ? <span className="unread-pill"><Emoji e="💬" /> {g.unread_messages} new</span> : null}
          </span>
          <span className="gift-tag-date">
            Exchange {formatDate(g.exchange_date)} · {countdown(g.exchange_date)}
          </span>
          {action ? <span className={`gift-tag-action${action.hot ? ' hot' : ''}`}>{action.text} →</span> : null}
        </span>
      </a>
    </li>
  );
}

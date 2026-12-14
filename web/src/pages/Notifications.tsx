import { useEffect } from 'react';
import { rpc } from '../api';
import { useAuth } from '../auth';
import { ListSkeleton } from '../components/Skeleton';
import { pages, warmOnHover } from '../loaders';
import { relativeTime } from '../format';
import { Empty, LoadError, PageHeader, useLoad, Emoji, EmojiText } from '../ui';

const ICONS: Record<string, string> = {
  draw_completed: '🎲', group_completed: '🎉', nudge: '⏰', member_joined: '👋',
  redraw_needed: '🔁', group_cancelled: '🚫', join_requested: '🙋', join_approved: '✅',
  join_declined: '✉️', group_updated: '📅', join_closed: '🔒', draw_failed: '⚠️', group_deleted: '🗑️', removed_from_group: '👋',
};

export function Notifications() {
  const { me, setMe } = useAuth();
  const { data, error, loading, reload } = useLoad(pages.notifications.load, [], pages.notifications.key);
  const unread = Boolean(data?.some((n) => !n.read));

  // Opening the page marks everything read: clear the badge straight away.
  useEffect(() => {
    if (!unread || loading) return;
    if (me && me.unread_notifications) setMe({ ...me, unread_notifications: 0 });
    rpc('notifications_mark_read').catch(() => undefined);
  }, [unread, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="narrow">
      <PageHeader eyebrow="Updates" title="What’s new" />
      {loading && !data ? <ListSkeleton rows={4} /> : null}
      {error ? <LoadError error={error} retry={reload} /> : null}
      {data && data.length === 0 ? (
        <Empty icon="🔔" title="All quiet">
          <p>Draws, reminders and finished groups will show up here.</p>
        </Empty>
      ) : null}
      {data && data.length > 0 ? (
        <ul className="notes">
          {data.map((n) => (
            <li key={n.id} className={`note${n.read ? '' : ' note-unread'}`}>
              <a href={n.group_id ? `#/g/${n.group_id}` : '#/'} {...(n.group_id ? warmOnHover(n.group_id) : {})}>
                <span className="note-icon" aria-hidden><Emoji e={ICONS[n.kind] ?? '🎁'} /></span>
                <span className="note-body">
                  <span><EmojiText text={n.body} /></span>
                  <time className="muted" dateTime={n.created_at}>{relativeTime(n.created_at)}</time>
                </span>
                {n.read ? null : <span className="sr-only">(new)</span>}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

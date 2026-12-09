import { useEffect } from 'react';
import { rpc, type Notification } from '../api';
import { useAuth } from '../auth';
import { relativeTime } from '../format';
import { Empty, LoadError, PageHeader, Spinner, useLoad } from '../ui';

const ICONS: Record<string, string> = {
  draw_completed: '🎲', group_completed: '🎉', nudge: '⏰', member_joined: '👋',
  redraw_needed: '🔁', group_cancelled: '🚫', join_requested: '🙋', join_approved: '✅',
  join_declined: '✉️', join_closed: '🔒', draw_failed: '⚠️', group_deleted: '🗑️', removed_from_group: '👋',
};

export function Notifications() {
  const { refresh } = useAuth();
  const { data, error, loading, reload } = useLoad(() => rpc<Notification[]>('notifications_list'));

  useEffect(() => {
    if (data?.some((n) => !n.read)) {
      rpc('notifications_mark_read').then(refresh).catch(() => undefined);
    }
  }, [data, refresh]);

  return (
    <div className="narrow">
      <PageHeader eyebrow="Updates" title="What’s new" />
      {loading && !data ? <Spinner /> : null}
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
              <a href={n.group_id ? `#/g/${n.group_id}` : '#/'}>
                <span className="note-icon" aria-hidden>{ICONS[n.kind] ?? '🎁'}</span>
                <span className="note-body">
                  <span>{n.body}</span>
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

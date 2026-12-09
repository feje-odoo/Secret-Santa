// How each page loads its data, in one place, so pages can be loaded ahead
// of time (prefetched) under the same cache key the page itself uses.
import { rpc, type Dashboard, type GroupDetail, type GroupSummary, type Notification } from './api';
import { pageCache } from './cache';

export const pages = {
  dashboard: { key: 'dashboard', load: () => rpc<Dashboard>('dashboard') },
  groupsMine: { key: 'groups_mine', load: () => rpc<GroupSummary[]>('groups_mine') },
  notifications: { key: 'notifications', load: () => rpc<Notification[]>('notifications_list') },
  group: (id: string) => ({ key: `group:${id}`, load: () => rpc<GroupDetail>('group_get', { p_group: id }) }),
};

export function prefetch(page: { key: string; load: () => Promise<unknown> }, refresh = false) {
  pageCache.prefetch(page.key, page.load, { refresh });
}

/** The page a path shows, if it has one worth loading ahead. */
export function pageFor(path: string) {
  if (path === '/' || path === '/dashboard' || path === '/signin') return pages.dashboard;
  if (path === '/groups') return pages.groupsMine;
  if (path === '/notifications') return pages.notifications;
  const g = /^\/g\/([^/]+)$/.exec(path);
  return g ? pages.group(decodeURIComponent(g[1])) : null;
}

/** Once signed in: refresh the pages people visit most, quietly, in parallel. */
export function warmUp() {
  prefetch(pages.groupsMine, true);
  prefetch(pages.notifications, true);
  pageCache.inflight<GroupSummary[]>(pages.groupsMine.key)?.then((g) => g && warmGroups(g));
}

/** Load the groups someone is most likely to open next. */
export function warmGroups(groups: { id: string; status: string }[], max = 6) {
  groups
    .filter((g) => g.status === 'open' || g.status === 'drawn')
    .slice(0, max)
    .forEach((g) => prefetch(pages.group(g.id)));
}

/** Props for a link to a group: start loading it as soon as the pointer or focus lands on it. */
export const warmOnHover = (id: string) => {
  const go = () => prefetch(pages.group(id));
  return { onPointerEnter: go, onFocus: go, onTouchStart: go };
};

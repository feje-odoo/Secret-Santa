import { useEffect, useRef, useState } from 'react';
import { useAuth, useMe } from '../auth';
import { config } from '../config';
import { Link, navigate, usePath } from '../router';
import { Emoji, PersonAvatar } from '../ui';
import { HelpLink, ThemeToggle } from './ThemeToggle';

export function Nav() {
  const me = useMe();
  const { signOut } = useAuth();
  const path = usePath();
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => setMenu(false), [path]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [menu]);

  const tab = (to: string, label: string, icon: string, extra?: React.ReactNode) => {
    const active = to === '/'
      ? path === '/' || path === '/dashboard'
      : to === '/groups'
        ? path.startsWith('/groups') || path.startsWith('/g/')
        : path.startsWith(to);
    return (
      <Link to={to} className={`tab${active ? ' tab-active' : ''}`} aria-current={active ? 'page' : undefined}>
        <span className="tab-icon" aria-hidden><Emoji e={icon} /></span>
        <span className="tab-label">{label}</span>
        {extra}
      </Link>
    );
  };

  const unread = me.unread_notifications;
  return (
    <>
      <header className="topbar">
        <Link to="/" className="brand" aria-label={`${config.appName} home`}>
          <span className="brand-mark" aria-hidden><Emoji e="🎁" /></span>
          <span className="brand-name">{config.appName}</span>
        </Link>
        <nav className="tabs" aria-label="Main">
          {tab('/', 'Company', '✨')}
          {tab('/groups', 'My groups', '🎄')}
          {tab('/notifications', 'Updates', '🔔', unread > 0 ? <span className="badge" aria-label={`${unread} unread`}>{unread}</span> : null)}
        </nav>
        <div className="topbar-tools">
          <ThemeToggle />
          <HelpLink />
        </div>
        <div className="menu" ref={menuRef}>
          <button className="menu-button" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
            <PersonAvatar p={me} size="sm" />
            <span className="menu-name">{me.display_name}</span>
          </button>
          {menu ? (
            <div className="menu-list" role="menu">
              <a role="menuitem" href="#/profile">Profile &amp; wishlist</a>
              <a role="menuitem" href="#/settings">Devices &amp; privacy</a>
              <a role="menuitem" href="#/help">How it works</a>
              {me.is_admin ? <a role="menuitem" href="#/admin">Admin</a> : null}
              <button role="menuitem" onClick={async () => { await signOut(); navigate('/'); }}>Sign out</button>
            </div>
          ) : null}
        </div>
      </header>
    </>
  );
}

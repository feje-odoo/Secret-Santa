import { useEffect } from 'react';
import { returnTo, useAuth } from './auth';
import { Nav } from './components/Nav';
import { config, isConfigured } from './config';
import { Admin } from './pages/Admin';
import { DashboardPage } from './pages/Dashboard';
import { GroupForm } from './pages/GroupForm';
import { GroupPage } from './pages/Group';
import { Help } from './pages/Help';
import { Home } from './pages/Home';
import { Join } from './pages/Join';
import { Landing } from './pages/Landing';
import { NotFound } from './pages/NotFound';
import { Notifications } from './pages/Notifications';
import { Onboarding } from './pages/Onboarding';
import { Privacy } from './pages/Privacy';
import { Profile } from './pages/Profile';
import { Settings } from './pages/Settings';
import { SetupNeeded } from './pages/SetupNeeded';
import { SignIn } from './pages/SignIn';
import { match, navigate, usePath } from './router';
import { Spinner } from './ui';

export function App() {
  const auth = useAuth();
  const path = usePath();

  useEffect(() => {
    document.title = config.appName;
  }, []);

  // Signed-out visitors following a join link sign in first, then come back.
  const isJoin = path.startsWith('/join/');
  useEffect(() => {
    if (auth.status === 'signed_out' && isJoin) {
      returnTo.set(path);
      navigate('/signin', { replace: true });
    }
  }, [auth.status, isJoin, path]);

  if (!isConfigured) return <SetupNeeded />;
  if (auth.status === 'loading') {
    return <div className="splash"><Spinner label="Opening" /></div>;
  }

  if (auth.status === 'signed_out') {
    if (path === '/privacy') return <Shell bare><Privacy /></Shell>;
    if (path === '/help') return <Shell bare><Help /></Shell>;
    if (path === '/signin' || isJoin) return <Shell bare><SignIn /></Shell>;
    return <Shell bare><Landing /></Shell>;
  }

  if (!auth.me.onboarded) {
    if (path === '/privacy') return <Shell bare><Privacy /></Shell>;
    if (path === '/help') return <Shell bare><Help /></Shell>;
    return <Shell bare><Onboarding /></Shell>;
  }

  return <Shell>{route(path)}</Shell>;
}

function route(path: string) {
  let p: Record<string, string> | null;
  // The company page is home: most people join a group rather than start one.
  if (path === '/' || path === '/signin' || path === '/dashboard') return <DashboardPage />;
  if (path === '/groups') return <Home />;
  if (path === '/groups/new') return <GroupForm />;
  if ((p = match('/g/:id/edit', path))) return <GroupForm groupId={p.id} />;
  if ((p = match('/g/:id', path))) return <GroupPage key={p.id} id={p.id} />;
  if ((p = match('/join/:kind/:token', path))) return <Join key={p.token} kind={p.kind} token={p.token} />;
  if (path === '/profile') return <Profile />;
  if (path === '/settings') return <Settings />;
  if (path === '/notifications') return <Notifications />;
  if (path === '/admin') return <Admin />;
  if (path === '/privacy') return <Privacy />;
  if (path === '/help') return <Help />;
  return <NotFound />;
}

function Shell({ children, bare }: { children: React.ReactNode; bare?: boolean }) {
  return (
    <div className={`app${bare ? ' app-bare' : ''}`}>
      <a href="#main" className="skip-link" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>
        Skip to content
      </a>
      {bare ? null : <Nav />}
      <main id="main" tabIndex={-1}>{children}</main>
      <footer className="footer">
        <span>{config.appName}</span>
        <span aria-hidden>·</span>
        <a href="#/help">How it works</a>
        <span aria-hidden>·</span>
        <a href="#/privacy">Privacy</a>
      </footer>
      {/* Help, tucked in the corner of every page. */}
      <a href="#/help" className="help-fab" aria-label="How it works" title="How it works">?</a>
    </div>
  );
}

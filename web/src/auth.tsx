// Session state. Sessions last about a year and are extended silently each
// time the app opens (session_touch), so there is no password to forget.
// The profile is cached on the device, so the app opens at once and checks
// the session in the background.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiError, onUnauthorised, rpc, rpcNow, session, type Me } from './api';
import { meCache, pageCache } from './cache';
import { deviceLabel, deviceType } from './device';

type AuthState =
  | { status: 'loading'; me: null }
  | { status: 'signed_out'; me: null }
  | { status: 'signed_in'; me: Me };

type AuthApi = AuthState & {
  /** After sign-in. Pass the profile when the sign-in call returned it. */
  signedIn: (token: string, me?: Me | null) => Promise<Me>;
  refresh: () => Promise<void>;
  setMe: (me: Me) => void;
  signOut: () => Promise<void>;
  signedOutElsewhere: () => void;
};

const Ctx = createContext<AuthApi | null>(null);

const RETURN_KEY = 'ss.returnTo';
export const returnTo = {
  set: (path: string) => sessionStorage.setItem(RETURN_KEY, path),
  take: () => {
    const p = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    return p;
  },
};

function forget() {
  session.clear();
  meCache.clear();
  pageCache.clear();
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(() => {
    if (!session.get()) return { status: 'signed_out', me: null };
    const cached = meCache.get();
    if (cached) pageCache.restore(cached.id);
    return cached ? { status: 'signed_in', me: cached } : { status: 'loading', me: null };
  });

  const signIn = useCallback((me: Me) => {
    meCache.set(me);
    pageCache.restore(me.id);
    setState({ status: 'signed_in', me });
    return me;
  }, []);

  const touch = useCallback(
    async () => signIn(await rpc<Me>('session_touch', { p_device_type: deviceType(), p_device_label: deviceLabel() })),
    [signIn],
  );

  useEffect(() => {
    if (!session.get()) return;
    touch().catch((e) => {
      if (e instanceof ApiError && e.code === 'unauthorised') {
        forget();
        setState({ status: 'signed_out', me: null });
      } else if (!meCache.get()) {
        // Offline or server hiccup on a first visit: keep the session, show
        // the start page, and the next visit tries again.
        setState({ status: 'signed_out', me: null });
      }
      // With a cached profile, carry on: pages show their own load errors.
    });
  }, [touch]);

  useEffect(
    () =>
      onUnauthorised(() => {
        forget();
        setState({ status: 'signed_out', me: null });
      }),
    [],
  );

  const api = useMemo<AuthApi>(
    () => ({
      ...state,
      signedIn: async (token, me) => {
        pageCache.clear();
        session.set(token);
        // The sign-in call already returns the profile: no second round trip.
        return me && me.id ? signIn(me) : touch();
      },
      refresh: async () => {
        signIn(await rpc<Me>('me'));
      },
      setMe: (me) => {
        signIn(me);
      },
      signOut: async () => {
        // Revoke in the background: the token is read before it is forgotten,
        // so signing out is instant and the server still drops the session.
        rpcNow('session_revoke', { p_session_id: null }).catch(() => undefined);
        forget();
        setState({ status: 'signed_out', me: null });
      },
      signedOutElsewhere: () => {
        forget();
        setState({ status: 'signed_out', me: null });
      },
    }),
    [state, touch, signIn],
  );

  return <Ctx.Provider value={api}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}

/** The signed-in user; only call inside signed-in routes. */
export function useMe(): Me {
  const a = useAuth();
  if (a.status !== 'signed_in') throw new Error('useMe while signed out');
  return a.me;
}

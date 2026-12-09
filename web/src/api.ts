// Thin client for the Supabase Data API (database functions) and Edge
// Functions. There is deliberately no Supabase Auth: the session is an opaque
// token issued by our own sign-in function and passed as `p_session`.
import { config } from './config';

const SESSION_KEY = 'ss.session';

export const session = {
  get: () => localStorage.getItem(SESSION_KEY),
  set: (t: string) => localStorage.setItem(SESSION_KEY, t),
  clear: () => localStorage.removeItem(SESSION_KEY),
};

export class ApiError extends Error {
  constructor(
    public code: string,
    public detail: string,
    public status = 400,
  ) {
    super(detail || code);
  }
}

function headers(): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json', apikey: config.anonKey };
  // Legacy anon keys are JWTs and also go in Authorization; new
  // "publishable" keys (sb_publishable_...) must not.
  if (config.anonKey.startsWith('eyJ')) h.Authorization = `Bearer ${config.anonKey}`;
  return h;
}

const unauthorisedListeners = new Set<() => void>();
export const onUnauthorised = (fn: () => void) => {
  unauthorisedListeners.add(fn);
  return () => {
    unauthorisedListeners.delete(fn);
  };
};

async function post<T>(url: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
  } catch {
    throw new ApiError('network', 'Could not reach the server. Check your connection and try again.', 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || (data && data.ok === false)) {
    // Database functions: { code: 'P0001', message: <our code>, details: <text> }
    // Edge Functions:      { ok: false, error: <our code>, detail: <text> }
    const code = data?.error ?? data?.message ?? 'server_error';
    const detail =
      data?.detail ?? data?.details ?? (res.status >= 500 ? 'Something went wrong on our side. Please try again.' : String(code));
    if (code === 'unauthorised') unauthorisedListeners.forEach((fn) => fn());
    throw new ApiError(code, detail, res.status);
  }
  return data as T;
}

// While a profile save that must land first is in flight (e.g. someone
// turning analytics off as they finish setting up), later calls wait for it.
let barrier: Promise<unknown> = Promise.resolve();
export function holdRequestsUntil(p: Promise<unknown>) {
  barrier = p.catch(() => undefined);
}

/** Call a database function, passing the current session automatically. */
export async function rpc<T = any>(fn: string, args: Record<string, unknown> = {}): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
  await barrier;
  return post<T>(`${config.supabaseUrl}/rest/v1/rpc/${fn}`, { p_session: session.get(), ...args });
}

/** Call a database function now, ahead of any held calls. */
export function rpcNow<T = any>(fn: string, args: Record<string, unknown> = {}): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
  return post<T>(`${config.supabaseUrl}/rest/v1/rpc/${fn}`, { p_session: session.get(), ...args });
}

/**
 * Run a group action and get the group back as it now looks, in one round
 * trip. `view` is null when the caller can no longer see the group.
 */
export async function groupDo<R = any>(action: string, args: Record<string, unknown> = {}): Promise<{ result: R; view: GroupDetail | null }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  return rpc('group_do', { p_fn: action, p_args: args });
}

/** Call a database function that does not need a session. */
export function rpcPublic<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  return post<T>(`${config.supabaseUrl}/rest/v1/rpc/${fn}`, args);
}

/** Call an Edge Function. */
export function fn<T = any>(name: string, body: Record<string, unknown>): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
  return post<T>(`${config.supabaseUrl}/functions/v1/${name}`, body);
}

// ---------------------------------------------------------------------------
// Shapes returned by the database functions.
// ---------------------------------------------------------------------------

/** How a person looks in the app: name plus avatar choices. */
export type Person = {
  id: string;
  display_name: string;
  department: string | null;
  country: string | null;
  avatar_emoji: string | null;
  avatar_bg: string | null;
  avatar_sticker: string | null;
};

export type Me = Person & {
  is_admin: boolean;
  analytics_opt_out: boolean;
  onboarded: boolean;
  created_at: string;
  unread_notifications: number;
  /** Has written a wishlist or things they like. */
  has_wishlist?: boolean;
};

export type GroupStatus = 'open' | 'drawn' | 'completed' | 'cancelled';

export type GroupSummary = {
  id: string;
  name: string;
  emoji: string;
  status: GroupStatus;
  needs_redraw: boolean;
  exchange_date: string;
  draw_date: string | null;
  role: 'organiser' | 'member';
  participating: boolean;
  members: number;
  country: string | null;
  private?: boolean;
  /** Unread chat messages in this group. */
  unread_messages?: number;
  pending_requests: number;
  has_assignment: boolean;
  revealed: boolean;
  given: boolean;
};

export type Preferences = {
  wishlist: string;
  likes: string;
  dislikes: string;
  avoid: string;
  note: string;
  delivery: string;
  remote: boolean;
  /** Up to 5 https shopping links. */
  links?: string[];
};

export type Member = Person & {
  role: 'organiser' | 'member';
  participating: boolean;
  is_me: boolean;
};

export type GroupDetail = {
  group: {
    id: string;
    name: string;
    description: string;
    emoji: string;
    department: string | null;
    country: string | null;
    budget_min: number | null;
    budget_max: number | null;
    currency: string;
    exchange_date: string;
    signup_deadline: string | null;
    draw_date: string | null;
    max_participants: number | null;
    status: GroupStatus;
    needs_redraw: boolean;
    open_to_all: boolean;
    /** Kept off the Company page; people join only by invite. */
    private?: boolean;
    reveal_mode: RevealMode;
    created_at: string;
    drawn_at: string | null;
    completed_at: string | null;
    invite_token: string | null;
  };
  me: { role: 'organiser' | 'member'; participating: boolean; has_wishlist?: boolean };
  members: Member[];
  /** Before the draw: how many are taking part, and how many have a wishlist. */
  readiness: { participants: number; with_wishlist: number };
  progress: { participants: number; revealed: number; purchased: number; given: number; received: number };
  assignment?: {
    receiver: Person & { preferences: Preferences };
    revealed: boolean;
    purchased: boolean;
    given: boolean;
    received: boolean;
    /** A thank-you note from the person I'm gifting. */
    thanks?: string | null;
  };
  /** My own gift: received, what it was (everyone sees), thanks to my Santa (only they see). */
  my_gift?: { received: boolean; note?: string | null; thanks?: string | null };
  /** Gifts in the order they arrived. Givers are named only once pairings are visible to me. */
  gift_feed?: {
    receiver: string; receiver_emoji: string | null; receiver_bg: string | null; receiver_sticker: string | null;
    note: string | null; at: string;
    giver: string | null; giver_emoji: string | null; giver_bg: string | null; giver_sticker: string | null;
  }[];
  /** My guess at who my Santa is. `correct` is set once pairings are visible. */
  guess?: { guessed_id: string | null; open: boolean; correct: boolean | null };
  /** How many have guessed; who got it right once pairings are visible. */
  guesses?: { made: number; correct: number | null; sherlocks: string[] | null };
  /** My own preferred Santas (never anyone else's), while the draw can still use them. */
  santa_wishes?: { max: number; mine: string[] };
  /** Messages with the person I gift and with my Santa. */
  chat?: { open: boolean; unread: { giftee: number; santa: number } };
  organiser?: {
    exclusions: { giver_id: string; receiver_id: string }[];
    invites_pending: number;
    invites_accepted: number;
    requests: (Person & { requested_at: string })[];
  };
  reveal?: {
    giver: string; giver_emoji: string | null; giver_bg: string | null; giver_sticker: string | null;
    receiver: string; receiver_emoji: string | null; receiver_bg: string | null; receiver_sticker: string | null;
  }[];
  my_feedback?: number | null;
};

/** When members can see everyone's matches: once they've unwrapped their own, or only when the exchange closes. */
export type RevealMode = 'after_unwrap' | 'at_close';

export type DashboardGroup = {
  id: string;
  name: string;
  emoji: string;
  department: string | null;
  country: string | null;
  description: string;
  budget_min: number | null;
  budget_max: number | null;
  currency: string;
  status: GroupStatus;
  exchange_date: string;
  draw_date: string | null;
  signup_deadline: string | null;
  max_participants: number | null;
  open_to_all: boolean;
  private?: boolean;
  members: number;
  participants: number;
  revealed: number;
  purchased: number;
  given: number;
  received: number;
  is_member: boolean;
  /** The caller's own request to join, if any. */
  my_request: 'pending' | 'declined' | null;
  /** Why nobody new can join right now, or null. */
  join_blocker: string | null;
};

export type Dashboard = {
  headline: {
    groups: number;
    active_groups: number;
    countries: number;
    participants: number;
    gifts_given: number;
    gifts_received: number;
    completed_groups: number;
    people_signed_up: number;
  };
  groups: DashboardGroup[];
  departments: { department: string; people: number; participants: number }[];
  countries: { country: string; groups: number; participants: number }[];
  fastest: { name: string; emoji: string; days: number }[];
};

export type Notification = {
  id: string;
  kind: string;
  group_id: string | null;
  body: string;
  created_at: string;
  read: boolean;
};

export type Device = {
  id: string;
  device_label: string;
  created_at: string;
  last_seen_at: string;
  is_current: boolean;
};

/** One conversation: with the person I gift ('giftee') or with my Santa ('santa'). */
export type ChatWith = 'giftee' | 'santa';
export type ChatThread = {
  with: ChatWith;
  can_send: boolean;
  group: { id: string; name: string; emoji: string; status: GroupStatus };
  /** The other person. Null for my Santa until the pairings are revealed. */
  other: Person | null;
  messages: { id: string; mine: boolean; body: string; at: string }[];
};

// Client-side product analytics. Most funnel events are recorded on the
// server inside the action itself (more reliable); this covers the few that
// only the browser knows about. Events carry no names or free text, and the
// server drops everything if the user opted out.
import { rpc, session } from './api';

export type ClientEvent =
  | 'invite_sent'
  | 'dashboard_filtered'
  | 'privacy_viewed'
  | 'pulse_dismissed'
  | 'onboarding_viewed'
  | 'profile_preferences_saved'
  | 'help_viewed'
  | 'help_topic_opened';

export function track(name: ClientEvent, props: Record<string, string | number | boolean> = {}) {
  if (!session.get()) return;
  rpc('track', { p_name: name, p_props: props }).catch(() => {
    /* analytics must never break the app */
  });
}

-- Secret Santa: countries, richer avatars, requests to join, clearer draws,
-- and fewer round trips at sign-in.
--
-- Compatible with the previous front end and Edge Functions: every changed
-- function keeps its old arguments, and new arguments have defaults, so the
-- site keeps working while this is deployed.

-- ===========================================================================
-- Schema
-- ===========================================================================

alter table app.users
  add column if not exists country        text check (char_length(country) <= 60),
  add column if not exists avatar_bg      text check (avatar_bg ~ '^[a-z0-9-]{1,24}$'),
  add column if not exists avatar_sticker text check (char_length(avatar_sticker) <= 16);

alter table app.groups
  add column if not exists country text check (char_length(country) <= 60);

-- Someone asking to join a group they found on the company page. Organisers
-- accept (the person becomes a member and the row is removed) or decline
-- (the row stays, so the same person cannot keep asking).
create table if not exists app.join_requests (
  group_id    uuid not null references app.groups(id) on delete cascade,
  user_id     uuid not null references app.users(id) on delete cascade,
  status      text not null default 'pending' check (status in ('pending', 'declined')),
  created_at  timestamptz not null default now(),
  decided_at  timestamptz,
  primary key (group_id, user_id)
);
create index if not exists join_requests_pending_idx on app.join_requests(group_id) where status = 'pending';
create index if not exists join_requests_user_idx on app.join_requests(user_id);

alter table app.join_requests enable row level security;
revoke all on app.join_requests from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on app.join_requests from %I', r);
    end if;
  end loop;
end $$;

-- ===========================================================================
-- Small helpers
-- ===========================================================================

-- Free-text country: trimmed, inner spaces collapsed, empty means none.
create or replace function app.clean_country(p text) returns text
language sql immutable
set search_path = ''
as $$ select nullif(left(regexp_replace(trim(coalesce(p, '')), '\s+', ' ', 'g'), 60), '') $$;

-- Avatar background: a short palette key the front end understands.
create or replace function app.clean_avatar_bg(p text) returns text
language sql immutable
set search_path = ''
as $$ select case when p ~ '^[a-z0-9-]{1,24}$' then p end $$;

-- The signed-in person's own profile, as the front end needs it.
create or replace function app.me_json(u app.users) returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', u.id,
    'display_name', u.display_name,
    'department', u.department,
    'country', u.country,
    'avatar_emoji', u.avatar_emoji,
    'avatar_bg', u.avatar_bg,
    'avatar_sticker', u.avatar_sticker,
    'is_admin', u.is_admin,
    'analytics_opt_out', u.analytics_opt_out,
    'onboarded', u.consented_at is not null,
    'created_at', u.created_at,
    'unread_notifications',
      (select count(*) from app.notifications where user_id = u.id and read_at is null))
$$;

-- How another person appears in a group: name and avatar, team, country.
create or replace function app.person_json(u app.users) returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', u.id, 'display_name', u.display_name, 'department', u.department, 'country', u.country,
    'avatar_emoji', u.avatar_emoji, 'avatar_bg', u.avatar_bg, 'avatar_sticker', u.avatar_sticker)
$$;

-- Add someone to a group (all checks already done by the caller), record it
-- and tell the organisers.
create or replace function app.add_member(p_group uuid, p_user uuid, p_via text) returns void
language plpgsql volatile
set search_path = ''
as $$
declare
  g  app.groups;
  u  app.users;
  o  record;
begin
  select * into g from app.groups where id = p_group;
  select * into u from app.users where id = p_user;
  insert into app.memberships(group_id, user_id) values (p_group, p_user) on conflict do nothing;
  delete from app.join_requests where group_id = p_group and user_id = p_user;
  perform app.track(p_user, 'group_joined', jsonb_build_object('via', p_via));
  for o in select user_id from app.memberships
            where group_id = p_group and role = 'organiser' and user_id <> p_user loop
    perform app.notify(o.user_id, 'member_joined', p_group,
      coalesce(nullif(u.display_name, ''), 'Someone') || ' joined "' || g.name || '".');
  end loop;
end $$;

-- Why a group cannot take one more person right now, or null if it can.
create or replace function app.join_blocker(g app.groups) returns text
language sql stable
set search_path = ''
as $$
  select case
    when g.status = 'cancelled' then 'This group was cancelled.'
    when g.status <> 'open' then 'Names have already been drawn in this group, so it is not taking new people.'
    when g.signup_deadline is not null and g.signup_deadline < current_date then 'Sign-ups for this group have closed.'
    when g.max_participants is not null and
         (select count(*) from app.memberships where group_id = g.id) >= g.max_participants then 'This group is full.'
  end
$$;

-- ===========================================================================
-- Sign-in: one database round trip, and the profile comes back with it
-- ===========================================================================

create or replace function app.start_session(
  p_email_hash text, p_token_hash text, p_device text, p_is_admin boolean, p_method text
) returns jsonb
language plpgsql volatile
set search_path = ''
as $$
declare
  u      app.users;
  is_new boolean := false;
begin
  select * into u from app.users where email_hash = p_email_hash for update;
  if not found then
    insert into app.users(email_hash, is_admin) values (p_email_hash, coalesce(p_is_admin, false))
    returning * into u;
    is_new := true;
  elsif u.deactivated_at is not null then
    return jsonb_build_object('ok', false, 'error', 'deactivated',
      'detail', 'This account has been deactivated. Contact the app admin if this is a mistake.');
  else
    update app.users set is_admin = coalesce(p_is_admin, false), last_seen_at = now()
     where id = u.id
    returning * into u;
  end if;

  insert into app.sessions(user_id, token_hash, device_label)
  values (u.id, p_token_hash, left(coalesce(nullif(p_device, ''), 'Unknown device'), 80));

  perform app.track(u.id, 'sign_in_completed', jsonb_build_object('is_new', is_new, 'method', p_method));
  return jsonb_build_object('ok', true, 'is_new', is_new, 'me', app.me_json(u));
end $$;

-- p_rate_bucket: the Edge Function's per-network bucket, checked here so
-- sign-in needs a single call to the database.
drop function if exists public.auth_google_sign_in(text, text, text, text, boolean);
create or replace function public.auth_google_sign_in(
  p_email_hash text, p_nonce_hash text, p_token_hash text, p_device text, p_is_admin boolean,
  p_rate_bucket text default null
) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  if p_rate_bucket is not null and not app.rate_hit(p_rate_bucket, 600, interval '1 hour') then
    return jsonb_build_object('ok', false, 'error', 'rate_limited',
      'detail', 'Too many sign-in attempts. Please wait a few minutes and try again.');
  end if;
  if coalesce(p_nonce_hash, '') = '' or not app.rate_hit('google_nonce:' || p_nonce_hash, 1, interval '1 day') then
    return jsonb_build_object('ok', false, 'error', 'invalid_token',
      'detail', 'That sign-in link has already been used. Please sign in again.');
  end if;
  return app.start_session(p_email_hash, p_token_hash, p_device, p_is_admin, 'google');
end $$;

-- ===========================================================================
-- Profile: country and avatar style
-- ===========================================================================

create or replace function public.me(p_session text) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  return app.me_json(app.caller(p_session));
end $$;

drop function if exists public.onboarding_complete(text, text, text, text, boolean);
create or replace function public.onboarding_complete(
  p_session text, p_display_name text, p_department text, p_avatar_emoji text, p_analytics_opt_out boolean,
  p_country text default null, p_avatar_bg text default null, p_avatar_sticker text default null
) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u app.users := app.caller(p_session);
begin
  if char_length(trim(coalesce(p_display_name, ''))) = 0 then
    perform app.fail('bad_request', 'Please choose a display name.');
  end if;
  update app.users
     set display_name = left(trim(p_display_name), 60),
         department = nullif(left(trim(coalesce(p_department, '')), 60), ''),
         country = app.clean_country(p_country),
         avatar_emoji = nullif(left(coalesce(p_avatar_emoji, ''), 16), ''),
         avatar_bg = app.clean_avatar_bg(p_avatar_bg),
         avatar_sticker = nullif(left(coalesce(p_avatar_sticker, ''), 16), ''),
         analytics_opt_out = coalesce(p_analytics_opt_out, false),
         consented_at = coalesce(consented_at, now())
   where id = u.id
  returning * into u;
  if coalesce(p_analytics_opt_out, false) then
    delete from app.events where analytics_id = u.analytics_id;
  else
    perform app.track(u.id, 'onboarding_completed', jsonb_build_object(
      'has_department', u.department is not null,
      'has_country', u.country is not null,
      'avatar_styled', u.avatar_bg is not null or u.avatar_sticker is not null));
  end if;
  return app.me_json(u);
end $$;

-- New arguments left out (null) keep their current value; an empty string
-- clears them.
drop function if exists public.profile_update(text, text, text, text);
create or replace function public.profile_update(
  p_session text, p_display_name text, p_department text, p_avatar_emoji text,
  p_country text default null, p_avatar_bg text default null, p_avatar_sticker text default null
) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u app.users := app.caller(p_session);
begin
  if char_length(trim(coalesce(p_display_name, ''))) = 0 then
    perform app.fail('bad_request', 'Your display name cannot be empty.');
  end if;
  update app.users
     set display_name = left(trim(p_display_name), 60),
         department = nullif(left(trim(coalesce(p_department, '')), 60), ''),
         avatar_emoji = nullif(left(coalesce(p_avatar_emoji, ''), 16), ''),
         country = case when p_country is null then country else app.clean_country(p_country) end,
         avatar_bg = case when p_avatar_bg is null then avatar_bg else app.clean_avatar_bg(p_avatar_bg) end,
         avatar_sticker = case when p_avatar_sticker is null then avatar_sticker
                               else nullif(left(p_avatar_sticker, 16), '') end
   where id = u.id
  returning * into u;
  return app.me_json(u);
end $$;

-- ===========================================================================
-- Groups: country
-- ===========================================================================

create or replace function app.apply_group_fields(g app.groups, p jsonb) returns app.groups
language plpgsql volatile
set search_path = ''
as $$
begin
  if p ? 'name' then g.name := left(trim(p->>'name'), 80); end if;
  if p ? 'description' then g.description := left(coalesce(p->>'description', ''), 500); end if;
  if p ? 'emoji' then g.emoji := left(coalesce(nullif(p->>'emoji', ''), '🎁'), 16); end if;
  if p ? 'department' then g.department := nullif(left(trim(coalesce(p->>'department', '')), 60), ''); end if;
  if p ? 'country' then g.country := app.clean_country(p->>'country'); end if;
  if p ? 'budget_min' then g.budget_min := nullif(p->>'budget_min', '')::numeric; end if;
  if p ? 'budget_max' then g.budget_max := nullif(p->>'budget_max', '')::numeric; end if;
  if p ? 'currency' then g.currency := upper(coalesce(nullif(p->>'currency', ''), 'GBP')); end if;
  if p ? 'exchange_date' then g.exchange_date := (p->>'exchange_date')::date; end if;
  if p ? 'signup_deadline' then g.signup_deadline := nullif(p->>'signup_deadline', '')::date; end if;
  if p ? 'draw_date' then g.draw_date := nullif(p->>'draw_date', '')::date; end if;
  if p ? 'max_participants' then g.max_participants := nullif(p->>'max_participants', '')::int; end if;
  if p ? 'open_to_all' then g.open_to_all := coalesce((p->>'open_to_all')::boolean, false); end if;
  if p ? 'reveal_mode' then
    if p->>'reveal_mode' not in ('after_unwrap', 'at_close') then
      perform app.fail('bad_request', 'Please choose when matches are revealed.');
    end if;
    g.reveal_mode := p->>'reveal_mode';
  end if;

  if g.name is null or char_length(g.name) = 0 then
    perform app.fail('bad_request', 'Please give the group a name.');
  end if;
  if g.exchange_date is null then
    perform app.fail('bad_request', 'Please choose an exchange date.');
  end if;
  if g.exchange_date < current_date then
    perform app.fail('bad_request', 'The exchange date cannot be in the past.');
  end if;
  if g.draw_date is not null and g.draw_date > g.exchange_date then
    perform app.fail('bad_request', 'The draw date must be on or before the exchange date.');
  end if;
  if g.signup_deadline is not null and g.signup_deadline > coalesce(g.draw_date, g.exchange_date) then
    perform app.fail('bad_request', 'The sign-up deadline must be before the draw.');
  end if;
  if g.budget_min is not null and g.budget_max is not null and g.budget_max < g.budget_min then
    perform app.fail('bad_request', 'The maximum budget must be at least the minimum.');
  end if;
  if g.max_participants is not null and g.max_participants < 3 then
    perform app.fail('bad_request', 'A group needs room for at least three people.');
  end if;
  return g;
exception
  when invalid_datetime_format or invalid_text_representation or datetime_field_overflow then
    perform app.fail('bad_request', 'Please check the dates and numbers.');
    return g;
end $$;

create or replace function public.group_create(p_session text, p_data jsonb) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u app.users := app.caller(p_session);
  g app.groups;
begin
  if not app.rate_hit('group_create:' || u.id, 10, interval '1 day') then
    perform app.fail('rate_limited', 'You have created a lot of groups today. Please try again tomorrow.');
  end if;
  g.currency := 'GBP';
  g.emoji := '🎁';
  g.description := '';
  g.open_to_all := false;
  g.reveal_mode := 'after_unwrap';
  g.country := u.country;   -- the organiser's country unless they choose another
  g := app.apply_group_fields(g, p_data);
  insert into app.groups(name, description, emoji, department, country, budget_min, budget_max, currency,
                         exchange_date, signup_deadline, draw_date, max_participants, open_to_all,
                         reveal_mode, invite_token, created_by)
  values (g.name, g.description, g.emoji, g.department, g.country, g.budget_min, g.budget_max, g.currency,
          g.exchange_date, g.signup_deadline, g.draw_date, g.max_participants, g.open_to_all,
          g.reveal_mode, app.random_token(), u.id)
  returning * into g;
  insert into app.memberships(group_id, user_id, role, participating)
  values (g.id, u.id, 'organiser', coalesce((p_data->>'organiser_participating')::boolean, true));
  perform app.track(u.id, 'group_created', jsonb_build_object(
    'has_department', g.department is not null,
    'has_country', g.country is not null,
    'has_budget', g.budget_max is not null,
    'has_draw_date', g.draw_date is not null,
    'open_to_all', g.open_to_all,
    'reveal_mode', g.reveal_mode,
    'days_to_exchange', g.exchange_date - current_date));
  perform app.audit('group_created', 'user', g.id);
  return jsonb_build_object('id', g.id);
end $$;

create or replace function public.group_update(p_session text, p_group uuid, p_data jsonb) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u app.users := app.caller(p_session);
  g app.groups;
begin
  perform app.require_organiser(p_group, u.id);
  g := app.lock_group(p_group, array['open']);
  g := app.apply_group_fields(g, p_data);
  if g.max_participants is not null and
     g.max_participants < (select count(*) from app.memberships where group_id = p_group) then
    perform app.fail('bad_request', 'The group already has more members than that.');
  end if;
  update app.groups set
    name = g.name, description = g.description, emoji = g.emoji, department = g.department,
    country = g.country,
    budget_min = g.budget_min, budget_max = g.budget_max, currency = g.currency,
    exchange_date = g.exchange_date, signup_deadline = g.signup_deadline, draw_date = g.draw_date,
    max_participants = g.max_participants, open_to_all = g.open_to_all,
    reveal_mode = g.reveal_mode
  where id = p_group;
  return jsonb_build_object('ok', true);
end $$;

-- Organisers can set or clear the automatic draw date from the group page.
create or replace function public.group_set_draw_date(p_session text, p_group uuid, p_draw_date date) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u app.users := app.caller(p_session);
  g app.groups;
begin
  perform app.require_organiser(p_group, u.id);
  g := app.lock_group(p_group, array['open']);
  if p_draw_date is not null and p_draw_date < current_date then
    perform app.fail('bad_request', 'The draw date cannot be in the past.');
  end if;
  if p_draw_date is not null and p_draw_date > g.exchange_date then
    perform app.fail('bad_request', 'The draw date must be on or before the exchange date.');
  end if;
  if p_draw_date is not null and g.signup_deadline is not null and g.signup_deadline > p_draw_date then
    perform app.fail('bad_request', 'The draw date cannot be before the sign-up deadline.');
  end if;
  update app.groups set draw_date = p_draw_date where id = p_group;
  return jsonb_build_object('ok', true, 'draw_date', p_draw_date);
end $$;

-- ===========================================================================
-- Group page
-- ===========================================================================

-- Full group view for a member. Pairings: a participant sees who THEY gift.
-- The full list appears once the group is complete or, in 'after_unwrap'
-- groups, to each participant once they have unwrapped their own match.
-- Non-participants (e.g. an organiser sitting out) wait for completion.
create or replace function public.group_get(p_session text, p_group uuid) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  u      app.users := app.caller(p_session);
  m      app.memberships := app.membership(p_group, u.id);
  g      app.groups;
  a      app.assignments;
  mine   app.assignments;
  result jsonb;
begin
  select * into g from app.groups where id = p_group;

  result := jsonb_build_object(
    'group', jsonb_build_object(
      'id', g.id, 'name', g.name, 'description', g.description, 'emoji', g.emoji,
      'department', g.department, 'country', g.country,
      'budget_min', g.budget_min, 'budget_max', g.budget_max,
      'currency', g.currency, 'exchange_date', g.exchange_date,
      'signup_deadline', g.signup_deadline, 'draw_date', g.draw_date,
      'max_participants', g.max_participants, 'status', g.status,
      'needs_redraw', g.needs_redraw, 'open_to_all', g.open_to_all,
      'reveal_mode', g.reveal_mode,
      'created_at', g.created_at, 'drawn_at', g.drawn_at, 'completed_at', g.completed_at,
      'invite_token', case when g.status = 'open' then g.invite_token end),
    'me', jsonb_build_object('role', m.role, 'participating', m.participating),
    'members', (
      select coalesce(jsonb_agg(app.person_json(usr) || jsonb_build_object(
               'role', ms.role, 'participating', ms.participating, 'is_me', usr.id = u.id)
               order by ms.joined_at), '[]'::jsonb)
        from app.memberships ms join app.users usr on usr.id = ms.user_id
       where ms.group_id = p_group),
    -- Counts only, so everyone can see how ready the group is for the draw.
    'readiness', (
      select jsonb_build_object(
               'participants', count(*),
               'with_wishlist', count(*) filter (where p.user_id is not null and
                                  (trim(p.wishlist) <> '' or trim(p.likes) <> '')))
        from app.memberships ms left join app.preferences p on p.user_id = ms.user_id
       where ms.group_id = p_group and ms.participating),
    'progress', (
      select jsonb_build_object(
               'participants', count(*),
               'revealed', count(*) filter (where revealed_at is not null),
               'purchased', count(*) filter (where purchased_at is not null),
               'given', count(*) filter (where given_at is not null),
               'received', count(*) filter (where received_at is not null))
        from app.assignments where group_id = p_group));

  -- Who I gift (with their wishlist and delivery details).
  select * into a from app.assignments where group_id = p_group and giver_id = u.id;
  if found then
    result := result || jsonb_build_object('assignment', (
      select jsonb_build_object(
               'receiver', app.person_json(r) || jsonb_build_object(
                 'preferences', jsonb_build_object(
                   'wishlist', coalesce(p.wishlist, ''), 'likes', coalesce(p.likes, ''),
                   'dislikes', coalesce(p.dislikes, ''), 'avoid', coalesce(p.avoid, ''),
                   'note', coalesce(p.note, ''), 'delivery', coalesce(p.delivery, ''),
                   'remote', coalesce(p.remote, false))),
               'revealed', a.revealed_at is not null,
               'purchased', a.purchased_at is not null,
               'given', a.given_at is not null,
               'received', a.received_at is not null)
        from app.users r left join app.preferences p on p.user_id = r.id
       where r.id = a.receiver_id));
  end if;

  -- Whether I have marked my own gift received. Never who it is from.
  select * into mine from app.assignments where group_id = p_group and receiver_id = u.id;
  if found then
    result := result || jsonb_build_object('my_gift', jsonb_build_object(
      'received', mine.received_at is not null));
  end if;

  if m.role = 'organiser' then
    result := result || jsonb_build_object('organiser', jsonb_build_object(
      'exclusions', (select coalesce(jsonb_agg(jsonb_build_object(
                       'giver_id', giver_id, 'receiver_id', receiver_id)), '[]'::jsonb)
                       from app.exclusions where group_id = p_group),
      'invites_pending', (select count(*) from app.invites
                           where group_id = p_group and accepted_at is null and revoked_at is null),
      'invites_accepted', (select count(*) from app.invites
                            where group_id = p_group and accepted_at is not null),
      'requests', (select coalesce(jsonb_agg(app.person_json(usr) || jsonb_build_object(
                     'requested_at', jr.created_at) order by jr.created_at), '[]'::jsonb)
                     from app.join_requests jr join app.users usr on usr.id = jr.user_id
                    where jr.group_id = p_group and jr.status = 'pending')));
  end if;

  -- The full list of pairings (see the rule above). Hidden while a re-draw
  -- is pending, because the chain is incomplete.
  if g.status = 'completed'
     or (g.status = 'drawn' and g.reveal_mode = 'after_unwrap' and not g.needs_redraw
         and a.revealed_at is not null) then
    result := result || jsonb_build_object('reveal', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'giver', gv.display_name, 'giver_emoji', gv.avatar_emoji,
               'giver_bg', gv.avatar_bg, 'giver_sticker', gv.avatar_sticker,
               'receiver', rv.display_name, 'receiver_emoji', rv.avatar_emoji,
               'receiver_bg', rv.avatar_bg, 'receiver_sticker', rv.avatar_sticker)
               order by gv.display_name), '[]'::jsonb)
        from app.assignments x
        join app.users gv on gv.id = x.giver_id
        join app.users rv on rv.id = x.receiver_id
       where x.group_id = p_group));
  end if;
  if g.status = 'completed' then
    result := result || jsonb_build_object(
      'my_feedback', (select rating from app.feedback where group_id = p_group and user_id = u.id));
  end if;

  return result;
end $$;

create or replace function public.groups_mine(p_session text) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  u app.users := app.caller(p_session);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', g.id, 'name', g.name, 'emoji', g.emoji, 'status', g.status, 'country', g.country,
             'needs_redraw', g.needs_redraw, 'exchange_date', g.exchange_date,
             'draw_date', g.draw_date, 'role', ms.role, 'participating', ms.participating,
             'members', (select count(*) from app.memberships x where x.group_id = g.id),
             'pending_requests', case when ms.role = 'organiser' then
                                   (select count(*) from app.join_requests jr
                                     where jr.group_id = g.id and jr.status = 'pending') else 0 end,
             'has_assignment', exists (select 1 from app.assignments a
                                        where a.group_id = g.id and a.giver_id = u.id),
             'revealed', exists (select 1 from app.assignments a
                                  where a.group_id = g.id and a.giver_id = u.id and a.revealed_at is not null),
             'given', exists (select 1 from app.assignments a
                               where a.group_id = g.id and a.giver_id = u.id and a.given_at is not null))
           order by (g.status in ('completed', 'cancelled')), g.exchange_date)
      from app.memberships ms join app.groups g on g.id = ms.group_id
     where ms.user_id = u.id), '[]'::jsonb);
end $$;

create or replace function public.group_preview(p_session text, p_kind text, p_token text) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u   app.users := app.caller(p_session);
  gid uuid;
  g   app.groups;
begin
  if not app.rate_hit('preview:' || u.id, 120, interval '1 hour') then
    perform app.fail('rate_limited', 'Too many attempts. Please wait a while and try again.');
  end if;
  gid := app.resolve_invite(p_kind, p_token);
  select * into g from app.groups where id = gid;
  return jsonb_build_object(
    'id', g.id, 'name', g.name, 'description', g.description, 'emoji', g.emoji,
    'department', g.department, 'country', g.country,
    'budget_min', g.budget_min, 'budget_max', g.budget_max,
    'currency', g.currency, 'exchange_date', g.exchange_date, 'draw_date', g.draw_date,
    'signup_deadline', g.signup_deadline, 'status', g.status, 'reveal_mode', g.reveal_mode,
    'members', (select count(*) from app.memberships where group_id = g.id),
    'max_participants', g.max_participants,
    'organisers', (select coalesce(jsonb_agg(usr.display_name), '[]'::jsonb)
                     from app.memberships ms join app.users usr on usr.id = ms.user_id
                    where ms.group_id = g.id and ms.role = 'organiser'),
    'already_member', exists (select 1 from app.memberships where group_id = g.id and user_id = u.id));
end $$;

create or replace function public.group_join(p_session text, p_kind text, p_token text) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u   app.users := app.caller(p_session);
  gid uuid;
  g   app.groups;
  inv app.invites;
begin
  if not app.rate_hit('join:' || u.id, 60, interval '1 hour') then
    perform app.fail('rate_limited', 'Too many attempts. Please wait a while and try again.');
  end if;
  gid := app.resolve_invite(p_kind, p_token);
  if exists (select 1 from app.memberships where group_id = gid and user_id = u.id) then
    return jsonb_build_object('id', gid, 'already_member', true);
  end if;
  g := app.lock_group(gid, array['open']);
  if g.signup_deadline is not null and g.signup_deadline < current_date then
    perform app.fail('closed', 'Sign-ups for this group have closed.');
  end if;
  if g.max_participants is not null and
     (select count(*) from app.memberships where group_id = gid) >= g.max_participants then
    perform app.fail('full', 'This group is full.');
  end if;

  if p_kind = 'email' then
    select * into inv from app.invites where token_hash = app.sha256(p_token) for update;
    if inv.accepted_at is not null then
      perform app.fail('invalid_invite', 'This invite has already been used. Ask the organiser for a new one.');
    end if;
    update app.invites set accepted_at = now() where id = inv.id;
  end if;

  perform app.track(u.id, 'invite_accepted', jsonb_build_object('channel', p_kind));
  perform app.add_member(gid, u.id, p_kind);
  return jsonb_build_object('id', gid, 'already_member', false);
end $$;

-- ===========================================================================
-- Requests to join (from the company page)
-- ===========================================================================

-- Ask to join a group. Groups open to everyone let people straight in.
-- Returns {status: 'member' | 'pending', id}.
create or replace function public.group_request_join(p_session text, p_group uuid) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u   app.users := app.caller(p_session);
  g   app.groups;
  jr  app.join_requests;
  why text;
  o   record;
begin
  if not app.rate_hit('request:' || u.id, 30, interval '1 hour') then
    perform app.fail('rate_limited', 'You have sent a lot of requests. Please wait a while and try again.');
  end if;
  select * into g from app.groups where id = p_group and not hidden for update;
  if not found then
    perform app.fail('not_found', 'That group does not exist any more.');
  end if;
  if exists (select 1 from app.memberships where group_id = g.id and user_id = u.id) then
    return jsonb_build_object('status', 'member', 'id', g.id);
  end if;
  why := app.join_blocker(g);
  if why is not null then
    perform app.fail('closed', why);
  end if;

  if g.open_to_all then
    perform app.add_member(g.id, u.id, 'open');
    return jsonb_build_object('status', 'member', 'id', g.id);
  end if;

  select * into jr from app.join_requests where group_id = g.id and user_id = u.id for update;
  if found and jr.status = 'pending' then
    return jsonb_build_object('status', 'pending', 'id', g.id);
  elsif found then
    perform app.fail('declined', 'The organiser has declined your request to join this group.');
  end if;

  insert into app.join_requests(group_id, user_id) values (g.id, u.id);
  for o in select user_id from app.memberships where group_id = g.id and role = 'organiser' loop
    perform app.notify(o.user_id, 'join_requested', g.id,
      coalesce(nullif(u.display_name, ''), 'Someone') || ' asked to join "' || g.name || '".');
  end loop;
  perform app.track(u.id, 'join_requested', '{}'::jsonb);
  return jsonb_build_object('status', 'pending', 'id', g.id);
end $$;

create or replace function public.group_cancel_request(p_session text, p_group uuid) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u app.users := app.caller(p_session);
begin
  delete from app.join_requests where group_id = p_group and user_id = u.id and status = 'pending';
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.group_decide_request(p_session text, p_group uuid, p_user uuid, p_approve boolean)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u  app.users := app.caller(p_session);
  g  app.groups;
  jr app.join_requests;
begin
  perform app.require_organiser(p_group, u.id);
  g := app.lock_group(p_group, array['open']);
  select * into jr from app.join_requests
   where group_id = p_group and user_id = p_user and status = 'pending' for update;
  if not found then
    perform app.fail('not_found', 'That request was withdrawn or has already been answered.');
  end if;

  if coalesce(p_approve, false) then
    if g.max_participants is not null and
       (select count(*) from app.memberships where group_id = p_group) >= g.max_participants then
      perform app.fail('full', 'The group is full. Raise the size limit in the group details first.');
    end if;
    perform app.add_member(p_group, p_user, 'request');
    perform app.notify(p_user, 'join_approved', p_group,
      'You’re in! Your request to join "' || g.name || '" was accepted.');
  else
    update app.join_requests set status = 'declined', decided_at = now()
     where group_id = p_group and user_id = p_user;
    -- No group link: they cannot open a group they are not in.
    perform app.notify(p_user, 'join_declined', null,
      'Your request to join "' || g.name || '" was not accepted this time.');
  end if;
  perform app.track(u.id, 'join_request_decided', jsonb_build_object('approved', coalesce(p_approve, false)));
  perform app.audit(case when p_approve then 'request_approved' else 'request_declined' end, 'organiser', p_group);
  return jsonb_build_object('ok', true);
end $$;

-- ===========================================================================
-- The draw: close open requests; tell organisers when an automatic draw fails
-- ===========================================================================

create or replace function app.close_requests(p_group uuid, p_reason text) returns void
language plpgsql volatile
set search_path = ''
as $$
declare
  r record;
  g app.groups;
begin
  select * into g from app.groups where id = p_group;
  for r in select user_id from app.join_requests where group_id = p_group and status = 'pending' loop
    perform app.notify(r.user_id, 'join_closed', null,
      'Your request to join "' || g.name || '" closed: ' || p_reason);
  end loop;
  delete from app.join_requests where group_id = p_group;
end $$;

create or replace function app.run_draw(p_group uuid, p_actor text) returns jsonb
language plpgsql volatile
set search_path = ''
as $$
declare
  g        app.groups;
  members  uuid[];
  ex_g     uuid[];
  ex_r     uuid[];
  how      text;
  n        int;
  redraw   boolean;
  r        record;
begin
  select * into g from app.groups where id = p_group for update;
  if not found then
    perform app.fail('not_found', 'That group does not exist.');
  end if;
  redraw := g.status = 'drawn';
  if g.status = 'drawn' and not g.needs_redraw then
    perform app.fail('wrong_stage', 'The draw has already happened.');
  end if;
  if g.status not in ('open', 'drawn') then
    perform app.fail('wrong_stage', 'This group can no longer be drawn.');
  end if;

  select array_agg(user_id order by joined_at) into members
    from app.memberships where group_id = p_group and participating;
  n := coalesce(array_length(members, 1), 0);

  select coalesce(array_agg(giver_id), '{}'), coalesce(array_agg(receiver_id), '{}')
    into ex_g, ex_r
    from app.exclusions where group_id = p_group;

  delete from app.assignments where group_id = p_group;

  for r in select * from app.match(members, ex_g, ex_r) loop
    insert into app.assignments(group_id, giver_id, receiver_id)
    values (p_group, r.giver_id, r.receiver_id);
    how := r.method;
  end loop;

  update app.groups
     set status = 'drawn', drawn_at = now(), needs_redraw = false
   where id = p_group;

  perform app.close_requests(p_group, 'names have been drawn, so the group is not taking new people.');

  for r in select user_id from app.memberships where group_id = p_group loop
    perform app.notify(r.user_id, 'draw_completed', p_group,
      case when redraw
        then 'The draw for "' || g.name || '" was re-run. Check who you are gifting now.'
        else 'The draw for "' || g.name || '" is done. Find out who you are gifting!' end);
  end loop;

  perform app.audit(case when redraw then 'redraw' else 'draw' end, p_actor, p_group,
                    jsonb_build_object('participants', n, 'method', how));
  return jsonb_build_object('participants', n, 'method', how, 'redraw', redraw);
end $$;

create or replace function public.group_cancel(p_session text, p_group uuid) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u app.users := app.caller(p_session);
  g app.groups;
  r record;
begin
  perform app.require_organiser(p_group, u.id);
  g := app.lock_group(p_group, array['open', 'drawn']);
  update app.groups set status = 'cancelled', invite_token = null where id = p_group;
  delete from app.assignments where group_id = p_group;
  perform app.close_requests(p_group, 'the group was cancelled.');
  for r in select user_id from app.memberships where group_id = p_group and user_id <> u.id loop
    perform app.notify(r.user_id, 'group_cancelled', p_group, '"' || g.name || '" was cancelled by its organiser.');
  end loop;
  perform app.audit('group_cancelled', 'organiser', p_group);
  return jsonb_build_object('ok', true);
end $$;

-- Scheduled jobs, run by public.ping() at most hourly.
create or replace function app.run_scheduled() returns jsonb
language plpgsql volatile
set search_path = ''
as $$
declare
  g record;
  o record;
  drawn int := 0;
  closed int := 0;
  failed int := 0;
  expired int := 0;
  res jsonb;
  org uuid;
  why text;
begin
  -- Automatic draws on the draw date.
  for g in select id, name from app.groups
            where status = 'open' and draw_date is not null and draw_date <= current_date loop
    begin
      res := app.run_draw(g.id, 'schedule');
      drawn := drawn + 1;
      -- Count it in the funnel against the (longest-standing) organiser.
      select user_id into org from app.memberships
       where group_id = g.id and role = 'organiser' order by joined_at limit 1;
      if org is not null then
        perform app.track(org, 'draw_completed', jsonb_build_object(
          'size', res->'participants', 'method', res->'method', 'redraw', res->'redraw',
          'exclusions', (select count(*) from app.exclusions where group_id = g.id),
          'trigger', 'schedule'));
      end if;
    exception when others then
      -- e.g. too few people. Tell the organisers once, and stop retrying:
      -- they can fix it and draw by hand, or pick a new date.
      failed := failed + 1;
      get stacked diagnostics why = pg_exception_detail;
      update app.groups set draw_date = null where id = g.id;
      for o in select user_id from app.memberships where group_id = g.id and role = 'organiser' loop
        perform app.notify(o.user_id, 'draw_failed', g.id,
          'The automatic draw for "' || g.name || '" could not run. ' ||
          coalesce(nullif(why, ''), 'Something went wrong.') || ' Draw names by hand once it’s ready.');
      end loop;
      perform app.audit('draw_failed', 'schedule', g.id);
    end;
  end loop;

  -- Auto-close groups 7 days after the exchange date, even if not every gift
  -- was marked received.
  for g in select id from app.groups
            where status = 'drawn' and not needs_redraw
              and exchange_date + 7 <= current_date loop
    perform app.complete_group(g.id, 'schedule');
    closed := closed + 1;
  end loop;

  -- Groups whose exchange date passed without a draw will never happen:
  -- cancel them so they stop showing as "open" on the company page.
  for g in select id, name from app.groups where status = 'open' and exchange_date < current_date loop
    update app.groups set status = 'cancelled', invite_token = null where id = g.id;
    perform app.close_requests(g.id, 'the exchange date passed.');
    for o in select user_id from app.memberships where group_id = g.id loop
      perform app.notify(o.user_id, 'group_cancelled', g.id,
        '"' || g.name || '" was closed because its exchange date passed before names were drawn.');
    end loop;
    perform app.audit('group_expired', 'schedule', g.id);
    expired := expired + 1;
  end loop;

  delete from app.auth_codes where expires_at < now() - interval '1 day';
  delete from app.rate_events where created_at < now() - interval '1 day';
  delete from app.sessions where expires_at < now();

  return jsonb_build_object('drawn', drawn, 'closed', closed, 'draw_failed', failed, 'expired', expired);
end $$;

-- ===========================================================================
-- Company page: countries, budgets and the caller's own request status
-- ===========================================================================

create or replace function public.dashboard(p_session text) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u app.users := app.caller(p_session);
begin
  perform app.track(u.id, 'dashboard_viewed', jsonb_build_object(
    'in_a_group', exists (select 1 from app.memberships where user_id = u.id)));

  return jsonb_build_object(
    'headline', (
      select jsonb_build_object(
        'groups', (select count(*) from app.groups where status <> 'cancelled' and not hidden),
        'active_groups', (select count(*) from app.groups where status in ('open', 'drawn') and not hidden),
        'participants', (select count(distinct ms.user_id) from app.memberships ms
                           join app.groups g on g.id = ms.group_id
                          where g.status <> 'cancelled' and not g.hidden),
        'countries', (select count(distinct lower(country)) from app.groups
                       where status <> 'cancelled' and not hidden and country is not null),
        'gifts_given', (select count(*) from app.assignments a join app.groups g on g.id = a.group_id
                         where a.given_at is not null and not g.hidden),
        'gifts_received', (select count(*) from app.assignments a join app.groups g on g.id = a.group_id
                            where a.received_at is not null and not g.hidden),
        'completed_groups', (select count(*) from app.groups where status = 'completed' and not hidden),
        'people_signed_up', (select count(*) from app.users where deactivated_at is null))),
    'groups', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', g.id, 'name', g.name, 'emoji', g.emoji, 'department', g.department,
               'country', g.country, 'description', left(g.description, 200),
               'budget_min', g.budget_min, 'budget_max', g.budget_max, 'currency', g.currency,
               'status', g.status, 'exchange_date', g.exchange_date, 'draw_date', g.draw_date,
               'signup_deadline', g.signup_deadline, 'max_participants', g.max_participants,
               'open_to_all', g.open_to_all and g.status = 'open',
               'members', (select count(*) from app.memberships ms where ms.group_id = g.id),
               'participants', (select count(*) from app.memberships ms
                                 where ms.group_id = g.id and ms.participating),
               'revealed', (select count(*) from app.assignments a
                             where a.group_id = g.id and a.revealed_at is not null),
               'purchased', (select count(*) from app.assignments a
                              where a.group_id = g.id and a.purchased_at is not null),
               'given', (select count(*) from app.assignments a
                          where a.group_id = g.id and a.given_at is not null),
               'received', (select count(*) from app.assignments a
                             where a.group_id = g.id and a.received_at is not null),
               'is_member', exists (select 1 from app.memberships ms
                                     where ms.group_id = g.id and ms.user_id = u.id),
               'my_request', (select jr.status from app.join_requests jr
                               where jr.group_id = g.id and jr.user_id = u.id),
               'join_blocker', app.join_blocker(g))
               order by g.exchange_date, g.name), '[]'::jsonb)
        from app.groups g
       where g.status <> 'cancelled' and not g.hidden),
    'departments', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'department', d.department, 'people', d.people, 'participants', d.participants)
               order by d.participants desc, d.department), '[]'::jsonb)
        from (select usr.department,
                     count(*) as people,
                     count(*) filter (where exists (
                       select 1 from app.memberships ms join app.groups g on g.id = ms.group_id
                        where ms.user_id = usr.id and g.status <> 'cancelled' and not g.hidden)) as participants
                from app.users usr
               where usr.department is not null and usr.deactivated_at is null
               group by usr.department) d),
    -- Per country, by the country of each group (people may be in several).
    'countries', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'country', c.country, 'groups', c.groups, 'participants', c.participants)
               order by c.participants desc, c.country), '[]'::jsonb)
        from (select min(g.country) as country,
                     count(distinct g.id) as groups,
                     count(distinct ms.user_id) as participants
                from app.groups g left join app.memberships ms on ms.group_id = g.id
               where g.status <> 'cancelled' and not g.hidden and g.country is not null
               group by lower(g.country)) c),
    'fastest', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'name', f.name, 'emoji', f.emoji, 'days', f.days) order by f.days, f.name), '[]'::jsonb)
        from (select g.name, g.emoji,
                     round(extract(epoch from (g.completed_at - g.drawn_at)) / 86400.0, 1) as days
                from app.groups g
               where g.status = 'completed' and not g.hidden and g.drawn_at is not null
               order by g.completed_at - g.drawn_at limit 3) f));
end $$;

-- ===========================================================================
-- Export, analytics
-- ===========================================================================

create or replace function public.my_data_export(p_session text) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  u app.users := app.caller(p_session);
begin
  return jsonb_build_object(
    'exported_at', now(),
    'note', 'Your email address is not included because this app never stores it.',
    'profile', jsonb_build_object(
      'display_name', u.display_name, 'department', u.department, 'country', u.country,
      'avatar_emoji', u.avatar_emoji, 'avatar_bg', u.avatar_bg, 'avatar_sticker', u.avatar_sticker,
      'created_at', u.created_at, 'analytics_opt_out', u.analytics_opt_out),
    'preferences', public.preferences_get(p_session),
    'groups', (select coalesce(jsonb_agg(jsonb_build_object(
                 'name', g.name, 'role', ms.role, 'joined_at', ms.joined_at, 'status', g.status,
                 'exchange_date', g.exchange_date,
                 'you_gift', (select r.display_name from app.assignments a join app.users r on r.id = a.receiver_id
                               where a.group_id = g.id and a.giver_id = u.id))), '[]'::jsonb)
                 from app.memberships ms join app.groups g on g.id = ms.group_id
                where ms.user_id = u.id),
    'join_requests', (select coalesce(jsonb_agg(jsonb_build_object(
                        'group', g.name, 'status', jr.status, 'requested_at', jr.created_at)), '[]'::jsonb)
                        from app.join_requests jr join app.groups g on g.id = jr.group_id
                       where jr.user_id = u.id),
    'devices', public.sessions_list(p_session),
    'notifications', public.notifications_list(p_session),
    'feedback', (select coalesce(jsonb_agg(jsonb_build_object('group', g.name, 'rating', f.rating)), '[]'::jsonb)
                   from app.feedback f join app.groups g on g.id = f.group_id where f.user_id = u.id),
    'analytics_events', (select coalesce(jsonb_agg(jsonb_build_object(
                           'name', e.name, 'props', e.props, 'at', e.created_at) order by e.created_at), '[]'::jsonb)
                           from app.events e where e.analytics_id = u.analytics_id));
end $$;

create or replace function public.admin_analytics(p_session text) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  funnel_names text[] := array['sign_in_completed', 'dashboard_viewed', 'group_created', 'join_requested',
    'group_joined', 'invite_sent', 'invite_accepted', 'draw_completed', 'reveal_viewed',
    'gift_marked_purchased', 'gift_marked_given', 'gift_marked_received', 'group_completed',
    'feedback_submitted'];
begin
  perform app.require_admin(p_session);
  return jsonb_build_object(
    'generated_at', now(),
    'users', jsonb_build_object(
      'registered', (select count(*) from app.users),
      'active', (select count(*) from app.users where deactivated_at is null),
      'onboarded', (select count(*) from app.users where consented_at is not null),
      'opted_out', (select count(*) from app.users where analytics_opt_out),
      'with_department', (select count(*) from app.users where department is not null),
      'with_country', (select count(*) from app.users where country is not null)),
    'funnel', (
      select jsonb_agg(jsonb_build_object('event', nm,
               'users', (select count(distinct analytics_id) from app.events where name = nm),
               'events', (select count(*) from app.events where name = nm)) order by ord)
        from unnest(funnel_names) with ordinality as t(nm, ord)),
    'activation', (
      with firsts as (
        select analytics_id, min(created_at) as first_at from app.events
         where name = 'sign_in_completed' and (props->>'is_new')::boolean group by analytics_id),
      activated as (
        select f.analytics_id from firsts f
         where exists (select 1 from app.events e where e.analytics_id = f.analytics_id
                         and e.name in ('group_created', 'group_joined')
                         and e.created_at <= f.first_at + interval '24 hours'))
      select jsonb_build_object('new_users', (select count(*) from firsts),
                                'activated', (select count(*) from activated))),
    'return_7d', (
      with firsts as (
        select analytics_id, min(created_at) as first_at from app.events
         where name in ('sign_in_completed', 'session_started') group by analytics_id
        having min(created_at) <= now() - interval '7 days')
      select jsonb_build_object(
        'eligible', (select count(*) from firsts),
        'returned', (select count(*) from firsts f where exists (
                       select 1 from app.events e where e.analytics_id = f.analytics_id
                          and e.name = 'session_started' and e.created_at >= f.first_at + interval '7 days')))),
    'invites', jsonb_build_object(
      'email_sent', (select count(*) from app.invites),
      'email_accepted', (select count(*) from app.invites where accepted_at is not null),
      'link_joins', (select count(*) from app.events where name = 'group_joined' and props->>'via' = 'link'),
      'open_joins', (select count(*) from app.events where name = 'group_joined' and props->>'via' = 'open'),
      'request_joins', (select count(*) from app.events where name = 'group_joined' and props->>'via' = 'request'),
      'requests_pending', (select count(*) from app.join_requests where status = 'pending'),
      'requests_declined', (select count(*) from app.join_requests where status = 'declined'),
      'link_shares', (select count(*) from app.events where name = 'invite_sent' and props->>'channel' = 'link')),
    'groups', jsonb_build_object(
      'by_status', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
                      from (select status, count(*) n from app.groups group by status) s),
      'eligible_for_draw', (select count(*) from app.groups g
                             where (select count(*) from app.memberships ms where ms.group_id = g.id and ms.participating) >= 3),
      'drawn_or_later', (select count(*) from app.groups where drawn_at is not null),
      'avg_size', (select round(avg(n), 1) from (select count(*) n from app.memberships group by group_id) s),
      'avg_days_draw_to_exchange', (select round(avg(exchange_date - drawn_at::date), 1)
                                      from app.groups where drawn_at is not null)),
    'gifts', (select jsonb_build_object(
                'assignments', count(*),
                'revealed', count(*) filter (where revealed_at is not null),
                'purchased', count(*) filter (where purchased_at is not null),
                'given', count(*) filter (where given_at is not null),
                'received', count(*) filter (where received_at is not null))
                from app.assignments),
    'satisfaction', (select jsonb_build_object('responses', count(*), 'average', round(avg(rating), 2),
                       'distribution', coalesce((select jsonb_object_agg(rating, n) from
                         (select rating, count(*) n from app.feedback group by rating) d), '{}'::jsonb))
                       from app.feedback),
    'devices', (select coalesce(jsonb_object_agg(dt, n), '{}'::jsonb) from
                  (select coalesce(props->>'device_type', 'unknown') dt, count(distinct analytics_id) n
                     from app.events where name = 'session_started' group by 1) d),
    'daily_active', (
      select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'users', d.users) order by d.day), '[]'::jsonb)
        from (select gs::date as day,
                     (select count(distinct analytics_id) from app.events e
                       where e.created_at >= gs and e.created_at < gs + interval '1 day') as users
                from generate_series(current_date - 29, current_date, interval '1 day') gs) d),
    'departments', (select coalesce(jsonb_agg(jsonb_build_object('department', department, 'users', n) order by n desc), '[]'::jsonb)
                      from (select coalesce(department, '(none)') department, count(*) n
                              from app.users group by 1) d),
    'countries', (select coalesce(jsonb_agg(jsonb_build_object('country', country, 'users', n) order by n desc), '[]'::jsonb)
                    from (select coalesce(min(country), '(none)') country, count(*) n
                            from app.users group by lower(country)) d));
end $$;

-- ===========================================================================
-- Grants (same rules as the api migration, re-applied to the new functions)
-- ===========================================================================
do $$
declare
  f record;
  service_only text[] := array['auth_rate_hit', 'auth_store_code', 'auth_verify_code',
                               'auth_google_sign_in', 'admin_account', 'invites_create'];
  has_roles boolean := exists (select 1 from pg_roles where rolname = 'anon');
begin
  for f in
    select p.oid::regprocedure as sig, p.proname
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prokind = 'f'
       and pg_get_userbyid(p.proowner) = current_user
  loop
    execute format('revoke all on function %s from public', f.sig);
    if has_roles then
      execute format('revoke all on function %s from anon, authenticated', f.sig);
      if f.proname = any(service_only) then
        execute format('grant execute on function %s to service_role', f.sig);
      else
        execute format('grant execute on function %s to anon, authenticated, service_role', f.sig);
      end if;
    end if;
  end loop;

  for f in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'app'
  loop
    execute format('revoke all on function %s from public', f.sig);
  end loop;
end $$;

-- Faster buttons, joining while a re-draw is pending, deleting groups.
--
-- 1. public.group_do runs one group action and returns the group as it now
--    looks, so the website needs one round trip per button instead of two.
-- 2. When someone leaves after the draw, the group needs a re-draw. Until it
--    is re-drawn, new people can join (by link, by request or straight in),
--    so the gap can be filled before the organiser re-runs the draw.
-- 3. Members can leave, and organisers can remove people, after the draw.
-- 4. Organisers can delete a group outright (at any stage).
-- 5. The profile and the group view say whether I have written a wishlist,
--    so the website can nudge me.
-- 6. Two analytics events for the new help page.

-- ===========================================================================
-- Who can still join
-- ===========================================================================

-- Whether a group is taking new people at this stage (before the draw, or
-- after it while a re-draw is pending).
create or replace function app.taking_people(g app.groups) returns boolean
language sql stable
set search_path = ''
as $$ select g.status = 'open' or (g.status = 'drawn' and g.needs_redraw) $$;

-- Why a group cannot take one more person right now, as a short code, or
-- null if it can: cancelled, completed, drawn, deadline or full.
create or replace function app.join_block(g app.groups) returns text
language sql stable
set search_path = ''
as $$
  select case
    when g.status = 'cancelled' then 'cancelled'
    when g.status = 'completed' then 'completed'
    when not app.taking_people(g) then 'drawn'
    -- The sign-up deadline does not stop someone filling a gap before a re-draw.
    when g.status = 'open' and g.signup_deadline is not null
         and g.signup_deadline < current_date then 'deadline'
    when g.max_participants is not null and
         (select count(*) from app.memberships where group_id = g.id) >= g.max_participants then 'full'
  end
$$;

create or replace function app.join_blocker(g app.groups) returns text
language sql stable
set search_path = ''
as $$
  select case app.join_block(g)
    when 'cancelled' then 'This group was cancelled.'
    when 'completed' then 'This group has finished.'
    when 'drawn' then 'Names have already been drawn in this group, so it is not taking new people.'
    when 'deadline' then 'Sign-ups for this group have closed.'
    when 'full' then 'This group is full.'
  end
$$;

-- Whether someone has written anything the person who draws them can use.
create or replace function app.has_wishlist(p_user uuid) returns boolean
language sql stable
set search_path = ''
as $$
  select exists (select 1 from app.preferences p
                  where p.user_id = p_user
                    and (trim(coalesce(p.wishlist, '')) <> '' or trim(coalesce(p.likes, '')) <> ''))
$$;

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
    'has_wishlist', app.has_wishlist(u.id),
    'unread_notifications',
      (select count(*) from app.notifications where user_id = u.id and read_at is null))
$$;

-- Same as before, with a message that says new people can now fill the gap.
create or replace function app.remove_from_group(p_group uuid, p_user uuid) returns void
language plpgsql volatile
set search_path = ''
as $$
declare
  g        app.groups;
  m        app.memberships;
  had_pair boolean;
  o        record;
begin
  select * into g from app.groups where id = p_group for update;
  select * into m from app.memberships where group_id = p_group and user_id = p_user;
  if not found then return; end if;

  had_pair := exists (select 1 from app.assignments
                       where group_id = p_group and (giver_id = p_user or receiver_id = p_user));

  delete from app.exclusions where group_id = p_group and (giver_id = p_user or receiver_id = p_user);
  delete from app.memberships where group_id = p_group and user_id = p_user;

  -- Hand the organiser role to the longest-standing member if needed.
  if m.role = 'organiser' and not exists (
       select 1 from app.memberships where group_id = p_group and role = 'organiser') then
    update app.memberships set role = 'organiser'
     where group_id = p_group
       and user_id = (select user_id from app.memberships where group_id = p_group
                       order by joined_at limit 1);
  end if;

  if not exists (select 1 from app.memberships where group_id = p_group) then
    update app.groups set status = 'cancelled' where id = p_group and status in ('open', 'drawn');
    delete from app.assignments where group_id = p_group;
    return;
  end if;

  if g.status = 'drawn' and had_pair then
    -- Remove the broken pairings and ask organisers to re-draw.
    delete from app.assignments
     where group_id = p_group and (giver_id = p_user or receiver_id = p_user);
    update app.groups set needs_redraw = true where id = p_group;
    for o in select user_id from app.memberships where group_id = p_group and role = 'organiser' loop
      perform app.notify(o.user_id, 'redraw_needed', p_group,
        'A participant left "' || g.name || '" after the draw. New people can join until you '
        || 're-run the draw, so invite anyone who wants to fill the gap, then re-draw.');
    end loop;
    perform app.audit('redraw_flagged', 'system', p_group);
  end if;
end $$;

-- ===========================================================================
-- Joining
-- ===========================================================================

create or replace function public.group_join(p_session text, p_kind text, p_token text) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u   app.users := app.caller(p_session);
  gid uuid;
  g   app.groups;
  inv app.invites;
  why text;
begin
  if not app.rate_hit('join:' || u.id, 60, interval '1 hour') then
    perform app.fail('rate_limited', 'Too many attempts. Please wait a while and try again.');
  end if;
  gid := app.resolve_invite(p_kind, p_token);
  if exists (select 1 from app.memberships where group_id = gid and user_id = u.id) then
    return jsonb_build_object('id', gid, 'already_member', true);
  end if;
  g := app.lock_group(gid, array['open', 'drawn']);
  why := app.join_block(g);
  if why is not null then
    perform app.fail(case why when 'full' then 'full' else 'closed' end, app.join_blocker(g));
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
    'needs_redraw', g.needs_redraw,
    'join_blocker', app.join_blocker(g),
    'members', (select count(*) from app.memberships where group_id = g.id),
    'max_participants', g.max_participants,
    'organisers', (select coalesce(jsonb_agg(usr.display_name), '[]'::jsonb)
                     from app.memberships ms join app.users usr on usr.id = ms.user_id
                    where ms.group_id = g.id and ms.role = 'organiser'),
    'already_member', exists (select 1 from app.memberships where group_id = g.id and user_id = u.id));
end $$;

create or replace function public.group_decide_request(p_session text, p_group uuid, p_user uuid, p_approve boolean)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u   app.users := app.caller(p_session);
  g   app.groups;
  jr  app.join_requests;
  why text;
begin
  perform app.require_organiser(p_group, u.id);
  g := app.lock_group(p_group, array['open', 'drawn']);
  select * into jr from app.join_requests
   where group_id = p_group and user_id = p_user and status = 'pending' for update;
  if not found then
    perform app.fail('not_found', 'That request was withdrawn or has already been answered.');
  end if;

  if coalesce(p_approve, false) then
    why := app.join_block(g);
    if why = 'full' then
      perform app.fail('full', 'The group is full. Raise the size limit in the group details first.');
    elsif why in ('cancelled', 'completed', 'drawn') then
      perform app.fail('wrong_stage', app.join_blocker(g));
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

create or replace function public.group_set_invite_link(p_session text, p_group uuid, p_enabled boolean, p_regenerate boolean)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u app.users := app.caller(p_session);
  g app.groups;
begin
  perform app.require_organiser(p_group, u.id);
  g := app.lock_group(p_group, array['open', 'drawn']);
  if not app.taking_people(g) then
    perform app.fail('wrong_stage', 'The draw has already happened, so this can no longer be changed.');
  end if;
  update app.groups set invite_token = case
      when not p_enabled then null
      when p_regenerate or invite_token is null then app.random_token()
      else invite_token end
   where id = p_group
  returning * into g;
  return jsonb_build_object('invite_token', g.invite_token);
end $$;

-- ===========================================================================
-- Leaving after the draw
-- ===========================================================================

create or replace function public.group_leave(p_session text, p_group uuid) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u app.users := app.caller(p_session);
  m app.memberships := app.membership(p_group, u.id);
begin
  perform app.lock_group(p_group, array['open', 'drawn']);
  perform app.remove_from_group(p_group, u.id);
  perform app.track(u.id, 'group_left', '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.group_remove_member(p_session text, p_group uuid, p_user uuid) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u app.users := app.caller(p_session);
  g app.groups;
begin
  perform app.require_organiser(p_group, u.id);
  g := app.lock_group(p_group, array['open', 'drawn']);
  if p_user = u.id then
    perform app.fail('bad_request', 'Use "Leave group" to remove yourself.');
  end if;
  perform app.membership(p_group, p_user);
  perform app.remove_from_group(p_group, p_user);
  if g.status = 'drawn' then
    perform app.notify(p_user, 'removed_from_group', null,
      'You were removed from "' || g.name || '" by its organiser.');
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ===========================================================================
-- Deleting a group
-- ===========================================================================

-- Gone for good: memberships, pairings, exclusions, invites, requests and the
-- group's notifications go with it (they all cascade). The audit log keeps a
-- line saying it happened, without the name.
create or replace function public.group_delete(p_session text, p_group uuid) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u app.users := app.caller(p_session);
  g app.groups;
  r record;
begin
  perform app.require_organiser(p_group, u.id);
  select * into g from app.groups where id = p_group for update;
  perform app.close_requests(p_group, 'the group was deleted.');
  -- Their notifications about this group are deleted with it, so this one
  -- carries no group link.
  for r in select user_id from app.memberships where group_id = p_group and user_id <> u.id loop
    perform app.notify(r.user_id, 'group_deleted', null,
      '"' || g.name || '" was deleted by its organiser.');
  end loop;
  perform app.audit('group_deleted', 'organiser', p_group,
                    jsonb_build_object('status', g.status,
                                       'members', (select count(*) from app.memberships where group_id = p_group)));
  perform app.track(u.id, 'group_deleted', jsonb_build_object('status', g.status));
  delete from app.groups where id = p_group;
  return jsonb_build_object('ok', true);
end $$;

-- ===========================================================================
-- The group view
-- ===========================================================================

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
      'invite_token', case when app.taking_people(g) then g.invite_token end),
    'me', jsonb_build_object('role', m.role, 'participating', m.participating,
                            'has_wishlist', app.has_wishlist(u.id)),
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

-- ===========================================================================
-- Analytics: two more client events, for the help page
-- ===========================================================================

create or replace function public.track(p_session text, p_name text, p_props jsonb) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u     app.users := app.caller(p_session);
  clean jsonb := '{}'::jsonb;
  kv    record;
begin
  if p_name not in ('invite_sent', 'dashboard_filtered', 'privacy_viewed', 'pulse_dismissed',
                    'onboarding_viewed', 'profile_preferences_saved',
                    'help_viewed', 'help_topic_opened') then
    perform app.fail('bad_request', 'Unknown event.');
  end if;
  if not app.rate_hit('track:' || u.id, 300, interval '1 hour') then
    return jsonb_build_object('ok', false);
  end if;
  for kv in select key, value from jsonb_each(coalesce(p_props, '{}'::jsonb)) limit 10 loop
    if char_length(kv.key) <= 30 and jsonb_typeof(kv.value) in ('string', 'number', 'boolean')
       and char_length(kv.value::text) <= 60 then
      clean := clean || jsonb_build_object(kv.key, kv.value);
    end if;
  end loop;
  perform app.track(u.id, p_name, clean);
  return jsonb_build_object('ok', true);
end $$;

-- ===========================================================================
-- One round trip per button
-- ===========================================================================

-- Run one of the group actions below and return {result, view}: what the
-- action returned, and the group as the caller now sees it (as group_get
-- gives it), or null when they can no longer see it (they left, it was
-- deleted, or they only asked to join).
--
-- Security invoker: it runs with the caller's own rights, so it can only call
-- functions the caller could call directly, and each of those does its own
-- checks. The function name must be on the list; argument names must look
-- like p_<name>; every value is passed as a quoted literal.
create or replace function public.group_do(p_session text, p_fn text, p_args jsonb default '{}'::jsonb)
returns jsonb
language plpgsql volatile security invoker
set search_path = ''
as $$
declare
  allowed constant text[] := array[
    'group_create', 'group_update', 'group_set_draw_date', 'group_set_invite_link',
    'group_set_participating', 'group_set_role', 'group_remove_member', 'exclusion_set',
    'invites_revoke_all', 'group_draw', 'gift_mark', 'group_nudge', 'group_complete',
    'feedback_submit', 'group_decide_request', 'group_cancel', 'group_request_join',
    'group_cancel_request', 'group_join', 'group_leave', 'group_delete'];
  no_view constant text[] := array['group_leave', 'group_delete', 'group_cancel_request'];
  call_args text := 'p_session => ' || quote_nullable(p_session);
  arg   record;
  res   jsonb;
  gid   uuid;
  v     jsonb;
begin
  if p_fn is null or not (p_fn = any(allowed)) then
    raise exception 'bad_request' using detail = 'Unknown action.';
  end if;
  if p_args is not null and jsonb_typeof(p_args) <> 'object' then
    raise exception 'bad_request' using detail = 'Bad arguments.';
  end if;
  for arg in select key, value from jsonb_each(coalesce(p_args, '{}'::jsonb)) loop
    if arg.key !~ '^p_[a-z_]{1,40}$' or arg.key = 'p_session' then
      raise exception 'bad_request' using detail = 'Bad arguments.';
    end if;
    call_args := call_args || ', ' || quote_ident(arg.key) || ' => '
      || case when jsonb_typeof(arg.value) = 'null' then 'null'
              else quote_literal(arg.value #>> '{}') end;
  end loop;

  execute format('select public.%I(%s)', p_fn, call_args) into res;

  if not (p_fn = any(no_view)) then
    begin
      gid := coalesce(p_args->>'p_group', res->>'id')::uuid;
      if gid is not null then
        v := public.group_get(p_session, gid);
      end if;
    exception when others then
      v := null;
    end;
  end if;
  return jsonb_build_object('result', res, 'view', v);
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

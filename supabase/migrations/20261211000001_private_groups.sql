-- Private groups: an organiser can keep a group off the Company page.
-- A private group is not listed, cannot be requested from the Company page
-- and has no "open to everyone" join. People join it through its invite
-- link or an email invite. Its members still see it in My groups.
-- Anonymous company totals (people taking part, gifts given) still count it,
-- because they name no group.

alter table app.groups add column if not exists private boolean not null default false;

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
  if p ? 'private' then g.private := coalesce((p->>'private')::boolean, false); end if;
  -- A private group is only reachable by invite, so nobody joins it without one.
  if g.private then g.open_to_all := false; end if;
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
  g.private := false;
  g.reveal_mode := 'after_unwrap';
  g.country := u.country;   -- the organiser's country unless they choose another
  g := app.apply_group_fields(g, p_data);
  insert into app.groups(name, description, emoji, department, country, budget_min, budget_max, currency,
                         exchange_date, signup_deadline, draw_date, max_participants, open_to_all, private,
                         reveal_mode, invite_token, created_by)
  values (g.name, g.description, g.emoji, g.department, g.country, g.budget_min, g.budget_max, g.currency,
          g.exchange_date, g.signup_deadline, g.draw_date, g.max_participants, g.open_to_all, g.private,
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
    'private', g.private,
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
    max_participants = g.max_participants, open_to_all = g.open_to_all, private = g.private,
    reveal_mode = g.reveal_mode
  where id = p_group;
  return jsonb_build_object('ok', true);
end $$;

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
      'reveal_mode', g.reveal_mode, 'private', g.private,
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
             'private', g.private,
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
               'private', g.private,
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
       where g.status <> 'cancelled' and not g.hidden
         -- Private groups are listed only for their own members.
         and (not g.private or exists (select 1 from app.memberships ms
                                        where ms.group_id = g.id and ms.user_id = u.id))),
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
               where g.status = 'completed' and not g.hidden and not g.private and g.drawn_at is not null
               order by g.completed_at - g.drawn_at limit 3) f));
end $$;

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
  -- A private group answers like a missing one, unless you are already in it.
  if not found or (g.private and not exists (select 1 from app.memberships
                                              where group_id = g.id and user_id = u.id)) then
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

create or replace function app.resolve_invite(p_kind text, p_token text) returns uuid
language plpgsql stable
set search_path = ''
as $$
declare
  gid uuid;
  inv app.invites;
begin
  if p_kind = 'link' then
    select id into gid from app.groups where invite_token = p_token;
  elsif p_kind = 'email' then
    select * into inv from app.invites where token_hash = app.sha256(p_token);
    if found and inv.revoked_at is null then gid := inv.group_id; end if;
  elsif p_kind = 'open' then
    begin
      select id into gid from app.groups where id = p_token::uuid and open_to_all and not hidden and not private;
    exception when invalid_text_representation then gid := null;
    end;
  end if;
  if gid is null then
    perform app.fail('invalid_invite', 'This invite link is not valid any more. Ask the organiser for a new one.');
  end if;
  return gid;
end $$;

create or replace function public.admin_groups(p_session text) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform app.require_admin(p_session);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', g.id, 'name', g.name, 'emoji', g.emoji, 'department', g.department,
             'status', g.status, 'hidden', g.hidden, 'private', g.private, 'needs_redraw', g.needs_redraw,
             'exchange_date', g.exchange_date, 'created_at', g.created_at,
             'members', (select count(*) from app.memberships ms where ms.group_id = g.id))
           order by g.created_at desc)
      from app.groups g), '[]'::jsonb);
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

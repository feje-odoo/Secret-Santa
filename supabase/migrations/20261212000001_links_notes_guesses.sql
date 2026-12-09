-- Wishlist links, "what I got", thank-you notes, the gift feed and
-- Guess your Santa.
--
-- * Links: up to 5 https:// shopping links on the wishlist, shown only to
--   the person who draws you (like the rest of the wishlist).
-- * "What I got": when you mark your gift received you can say what it was.
--   Everyone in the group sees a feed of gifts in the order they arrived.
--   It names the giver only once the group's reveal rules allow it.
-- * Thank-you note: the receiver can thank their (still anonymous) Santa.
--   Only that Santa sees it.
-- * Guess your Santa: until you can see who your Santa is, pick who you
--   think it is. Results show once the pairings are revealed.
-- * New groups keep the pairings secret until the end by default, which is
--   what makes guessing work.

alter table app.preferences add column if not exists links jsonb not null default '[]'::jsonb;
alter table app.preferences drop constraint if exists preferences_links_check;
alter table app.preferences add constraint preferences_links_check
  check (jsonb_typeof(links) = 'array' and jsonb_array_length(links) <= 5);

alter table app.assignments add column if not exists received_note text
  check (char_length(received_note) <= 140);
alter table app.assignments add column if not exists thanks_note text
  check (char_length(thanks_note) <= 500);
alter table app.assignments add column if not exists thanks_at timestamptz;

create table if not exists app.guesses (
  group_id    uuid not null references app.groups(id) on delete cascade,
  guesser_id  uuid not null references app.users(id) on delete cascade,
  guessed_id  uuid not null references app.users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (group_id, guesser_id),
  check (guesser_id <> guessed_id)
);
alter table app.guesses enable row level security;
revoke all on app.guesses from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on app.guesses from anon, authenticated;
  end if;
end $$;

-- When someone's Santa changes (a re-draw, or their Santa left), their guess
-- no longer means anything, so it goes.
create or replace function app.assignments_drop_guess() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  delete from app.guesses where group_id = old.group_id and guesser_id = old.receiver_id;
  return null;
end $$;
drop trigger if exists assignments_drop_guess on app.assignments;
create trigger assignments_drop_guess after delete on app.assignments
  for each row execute function app.assignments_drop_guess();

-- Whether this member may see the full list of pairings (the rule used by
-- group_get's "reveal").
create or replace function app.pairs_visible(g app.groups, p_user uuid) returns boolean
language sql stable
set search_path = ''
as $$
  select g.status = 'completed'
      or (g.status = 'drawn' and g.reveal_mode = 'after_unwrap' and not g.needs_redraw
          and exists (select 1 from app.assignments a
                       where a.group_id = g.id and a.giver_id = p_user and a.revealed_at is not null))
$$;

-- Clean a list of links: trimmed, https only, no duplicates, at most 5.
create or replace function app.clean_links(p jsonb) returns jsonb
language plpgsql stable
set search_path = ''
as $$
declare
  out jsonb := '[]'::jsonb;
  v text;
begin
  if p is null or jsonb_typeof(p) = 'null' then return out; end if;
  if jsonb_typeof(p) <> 'array' then
    perform app.fail('bad_request', 'Links must be a list.');
  end if;
  for v in select trim(x) from jsonb_array_elements_text(p) x loop
    continue when v = '';
    if char_length(v) > 500 then
      perform app.fail('bad_request', 'That link is too long. Try a shorter one.');
    end if;
    if v !~* '^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{1,5})?([/?#][^[:space:]<>"]*)?$' then
      perform app.fail('bad_request', 'Links must be full web addresses starting with https://');
    end if;
    continue when out @> jsonb_build_array(v);
    out := out || jsonb_build_array(v);
  end loop;
  if jsonb_array_length(out) > 5 then
    perform app.fail('bad_request', 'You can add up to 5 links.');
  end if;
  return out;
end $$;

create or replace function app.has_wishlist(p_user uuid) returns boolean
language sql stable
set search_path = ''
as $$
  select exists (select 1 from app.preferences p
                  where p.user_id = p_user
                    and (trim(coalesce(p.wishlist, '')) <> '' or trim(coalesce(p.likes, '')) <> ''
                         or jsonb_array_length(p.links) > 0))
$$;

create or replace function public.preferences_get(p_session text) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  u app.users := app.caller(p_session);
  p app.preferences;
begin
  select * into p from app.preferences where user_id = u.id;
  if not found then
    return jsonb_build_object('wishlist', '', 'likes', '', 'dislikes', '', 'avoid', '',
                              'note', '', 'delivery', '', 'remote', false, 'links', '[]'::jsonb);
  end if;
  return jsonb_build_object('wishlist', p.wishlist, 'likes', p.likes, 'dislikes', p.dislikes,
                            'avoid', p.avoid, 'note', p.note, 'delivery', p.delivery,
                            'remote', p.remote, 'links', p.links, 'updated_at', p.updated_at);
end $$;

-- Links are only changed when sent, so an older page cannot wipe them.
create or replace function public.preferences_update(p_session text, p_prefs jsonb) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u app.users := app.caller(p_session);
  l jsonb := case when p_prefs ? 'links' then app.clean_links(p_prefs->'links') end;
begin
  insert into app.preferences as p (user_id, wishlist, likes, dislikes, avoid, note, delivery, remote, links, updated_at)
  values (u.id,
          left(coalesce(p_prefs->>'wishlist', ''), 2000),
          left(coalesce(p_prefs->>'likes', ''), 1000),
          left(coalesce(p_prefs->>'dislikes', ''), 1000),
          left(coalesce(p_prefs->>'avoid', ''), 1000),
          left(coalesce(p_prefs->>'note', ''), 1000),
          left(coalesce(p_prefs->>'delivery', ''), 500),
          coalesce((p_prefs->>'remote')::boolean, false),
          coalesce(l, '[]'::jsonb),
          now())
  on conflict (user_id) do update set
    wishlist = excluded.wishlist, likes = excluded.likes, dislikes = excluded.dislikes,
    avoid = excluded.avoid, note = excluded.note, delivery = excluded.delivery,
    remote = excluded.remote, links = coalesce(l, p.links), updated_at = now();
  if l is not null then
    perform app.track(u.id, 'wishlist_links_saved', jsonb_build_object('count', jsonb_array_length(l)));
  end if;
  return public.preferences_get(p_session);
end $$;

-- What I got ('got', everyone in the group sees it) or a thank-you note to my
-- Santa ('thanks', only they see it). Both belong to the receiver, after
-- they have marked the gift received.
create or replace function public.gift_note_set(p_session text, p_group uuid, p_kind text, p_text text)
returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u   app.users := app.caller(p_session);
  g   app.groups;
  a   app.assignments;
  t   text := nullif(trim(coalesce(p_text, '')), '');
begin
  perform app.membership(p_group, u.id);
  g := app.lock_group(p_group, array['drawn', 'completed']);
  if not app.rate_hit('gift_note:' || u.id, 40, interval '1 hour') then
    perform app.fail('rate_limited', 'That''s a lot of edits. Please wait a while and try again.');
  end if;
  select * into a from app.assignments where group_id = p_group and receiver_id = u.id for update;
  if not found then
    perform app.fail('not_found', 'You do not have a gift in this group.');
  end if;
  if a.received_at is null then
    perform app.fail('not_received', 'Mark your gift as received first.');
  end if;
  if p_kind = 'got' then
    if char_length(t) > 140 then
      perform app.fail('bad_request', 'Keep it short: 140 characters at most.');
    end if;
    update app.assignments set received_note = t where group_id = p_group and receiver_id = u.id;
    if t is not null and a.received_note is null then
      perform app.track(u.id, 'gift_note_added');
    end if;
  elsif p_kind = 'thanks' then
    if char_length(t) > 500 then
      perform app.fail('bad_request', 'Keep it to 500 characters.');
    end if;
    update app.assignments set thanks_note = t,
                               thanks_at = case when t is null then null else coalesce(thanks_at, now()) end
     where group_id = p_group and receiver_id = u.id;
    if t is not null and a.thanks_at is null then
      perform app.track(u.id, 'thanks_sent');
      perform app.notify(a.giver_id, 'thanks', p_group,
        '💌 Your giftee in "' || g.name || '" sent you a thank-you note.');
    end if;
  else
    perform app.fail('bad_request', 'Unknown note.');
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Guess who your Santa is (null clears the guess). Open while the group is
-- drawn and you cannot yet see the pairings.
create or replace function public.guess_set(p_session text, p_group uuid, p_user uuid) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u app.users := app.caller(p_session);
  g app.groups;
begin
  perform app.membership(p_group, u.id);
  g := app.lock_group(p_group, array['drawn']);
  if app.pairs_visible(g, u.id) then
    perform app.fail('wrong_stage', 'Guessing has closed: you can already see who your Santa is.');
  end if;
  if not exists (select 1 from app.assignments where group_id = p_group and receiver_id = u.id) then
    perform app.fail('not_found', 'You are not in this draw, so there is no Santa to guess.');
  end if;
  if p_user is null then
    delete from app.guesses where group_id = p_group and guesser_id = u.id;
    return jsonb_build_object('ok', true);
  end if;
  if p_user = u.id then
    perform app.fail('bad_request', 'You can’t be your own Secret Santa!');
  end if;
  if not exists (select 1 from app.assignments where group_id = p_group and giver_id = p_user) then
    perform app.fail('bad_request', 'That person isn’t giving a gift in this group.');
  end if;
  insert into app.guesses(group_id, guesser_id, guessed_id) values (p_group, u.id, p_user)
  on conflict (group_id, guesser_id) do update set guessed_id = excluded.guessed_id, created_at = now();
  perform app.track(u.id, 'santa_guessed');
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
  see_pairs boolean := false;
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
                                  (trim(p.wishlist) <> '' or trim(p.likes) <> ''
                                   or jsonb_array_length(p.links) > 0)))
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
                   'remote', coalesce(p.remote, false),
                   'links', coalesce(p.links, '[]'::jsonb))),
               'revealed', a.revealed_at is not null,
               'purchased', a.purchased_at is not null,
               'given', a.given_at is not null,
               'received', a.received_at is not null,
               -- Their thank-you note to me (I know who they are anyway).
               'thanks', a.thanks_note)
        from app.users r left join app.preferences p on p.user_id = r.id
       where r.id = a.receiver_id));
  end if;

  -- Whether I have marked my own gift received. Never who it is from.
  select * into mine from app.assignments where group_id = p_group and receiver_id = u.id;
  if found then
    result := result || jsonb_build_object('my_gift', jsonb_build_object(
      'received', mine.received_at is not null,
      'note', mine.received_note,
      'thanks', mine.thanks_note));
  end if;

  if g.status in ('drawn', 'completed') then
    see_pairs := app.pairs_visible(g, u.id);

    -- Gifts in the order they arrived. The giver is named only when this
    -- member may see the pairings anyway.
    result := result || jsonb_build_object('gift_feed', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'receiver', rv.display_name, 'receiver_emoji', rv.avatar_emoji,
               'receiver_bg', rv.avatar_bg, 'receiver_sticker', rv.avatar_sticker,
               'note', x.received_note, 'at', x.received_at,
               'giver', case when see_pairs then gv.display_name end,
               'giver_emoji', case when see_pairs then gv.avatar_emoji end,
               'giver_bg', case when see_pairs then gv.avatar_bg end,
               'giver_sticker', case when see_pairs then gv.avatar_sticker end)
               order by x.received_at, rv.display_name), '[]'::jsonb)
        from app.assignments x
        join app.users gv on gv.id = x.giver_id
        join app.users rv on rv.id = x.receiver_id
       where x.group_id = p_group and x.received_at is not null));

    -- Guess your Santa.
    if mine.receiver_id is not null then
      result := result || jsonb_build_object('guess', (
        select jsonb_build_object(
                 'guessed_id', gs.guessed_id,
                 'open', g.status = 'drawn' and not see_pairs,
                 'correct', case when see_pairs and gs.guessed_id is not null
                                 then gs.guessed_id = mine.giver_id end)
          from (select 1) one
          left join app.guesses gs on gs.group_id = p_group and gs.guesser_id = u.id));
    end if;
    result := result || jsonb_build_object('guesses', (
      select jsonb_build_object(
               'made', count(*),
               'correct', case when see_pairs then count(*) filter (where x.giver_id = gs.guessed_id) end,
               'sherlocks', case when see_pairs then coalesce(
                  jsonb_agg(gu.display_name order by gu.display_name)
                    filter (where x.giver_id = gs.guessed_id), '[]'::jsonb) end)
        from app.guesses gs
        join app.users gu on gu.id = gs.guesser_id
        left join app.assignments x on x.group_id = gs.group_id and x.receiver_id = gs.guesser_id
       where gs.group_id = p_group));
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
  g.reveal_mode := 'at_close';   -- secret until the end, so people can guess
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
    'group_cancel_request', 'group_join', 'group_leave', 'group_delete',
    'gift_note_set', 'guess_set'];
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
    'gift_notes', (select coalesce(jsonb_agg(jsonb_build_object(
                     'group', g.name, 'what_i_got', a.received_note, 'thanks_to_my_santa', a.thanks_note)), '[]'::jsonb)
                     from app.assignments a join app.groups g on g.id = a.group_id
                    where a.receiver_id = u.id and (a.received_note is not null or a.thanks_note is not null)),
    'santa_guesses', (select coalesce(jsonb_agg(jsonb_build_object(
                        'group', g.name, 'guessed', gu.display_name, 'at', gs.created_at)), '[]'::jsonb)
                        from app.guesses gs join app.groups g on g.id = gs.group_id
                        join app.users gu on gu.id = gs.guessed_id
                       where gs.guesser_id = u.id),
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

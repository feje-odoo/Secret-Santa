-- Preferred Santas and anonymous chat.
--
-- Preferred Santas ("wishes"): before the draw, each participant may name up
-- to a third of the group as people they'd like to be their Santa. Nobody
-- else ever sees these. The draw treats them as a gentle nudge, never a
-- rule: it samples many valid loops and picks one with weight 2^k, where k is
-- how many wishes that loop grants. Exclusions stay hard rules. If no wish
-- can be granted the draw is exactly as before. Wishes are deleted when the
-- group closes or is cancelled.
--
-- Chat: after the draw, each participant can message the person they gift
-- (who doesn't learn who is writing) and their own Santa (whose name stays
-- hidden). Messages live with the pairing: a re-draw or someone leaving
-- deletes that conversation. Read-only once the group closes, deleted 30 days
-- later. Recipients can report a message, which hides it.

-- ---------------------------------------------------------------------------
-- Preferred Santas
-- ---------------------------------------------------------------------------
create table if not exists app.santa_wishes (
  group_id    uuid not null references app.groups(id) on delete cascade,
  user_id     uuid not null references app.users(id) on delete cascade,  -- who is wishing
  santa_id    uuid not null references app.users(id) on delete cascade,  -- who they'd like as Santa
  created_at  timestamptz not null default now(),
  primary key (group_id, user_id, santa_id),
  check (user_id <> santa_id)
);
alter table app.santa_wishes enable row level security;
revoke all on app.santa_wishes from public;

-- How many people each participant may name: a third of those taking part
-- (at least one).
create or replace function app.wish_limit(p_group uuid) returns int
language sql stable
set search_path = ''
as $$
  select greatest(1, (count(*) / 3)::int)
    from app.memberships where group_id = p_group and participating
$$;

create or replace function public.santa_wishes_set(p_session text, p_group uuid, p_users jsonb) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u    app.users := app.caller(p_session);
  m    app.memberships := app.membership(p_group, u.id);
  g    app.groups;
  ids  uuid[];
  lim  int;
begin
  g := app.lock_group(p_group, array['open', 'drawn']);
  if g.status = 'drawn' and not g.needs_redraw then
    perform app.fail('wrong_stage', 'Names are already drawn, so it’s too late to change this.');
  end if;
  if not m.participating then
    perform app.fail('bad_request', 'You’re not in the draw for this group.');
  end if;
  if p_users is null or jsonb_typeof(p_users) = 'null' then
    ids := '{}';
  elsif jsonb_typeof(p_users) <> 'array' then
    perform app.fail('bad_request', 'Pick people from the group.');
  else
    begin
      select coalesce(array_agg(distinct x::uuid), '{}') into ids from jsonb_array_elements_text(p_users) x;
    exception when invalid_text_representation then
      perform app.fail('bad_request', 'Pick people from the group.');
    end;
  end if;
  lim := app.wish_limit(p_group);
  if coalesce(array_length(ids, 1), 0) > lim then
    perform app.fail('bad_request', 'You can pick up to ' || lim || case when lim = 1 then ' person.' else ' people.' end);
  end if;
  if u.id = any(ids) then
    perform app.fail('bad_request', 'You can’t be your own Secret Santa!');
  end if;
  if exists (select 1 from unnest(ids) x
              where not exists (select 1 from app.memberships
                                 where group_id = p_group and user_id = x and participating)) then
    perform app.fail('bad_request', 'Pick people who are taking part in this group.');
  end if;
  delete from app.santa_wishes where group_id = p_group and user_id = u.id;
  insert into app.santa_wishes(group_id, user_id, santa_id)
  select p_group, u.id, x from unnest(ids) x;
  perform app.track(u.id, 'santa_wishes_set', jsonb_build_object('count', coalesce(array_length(ids, 1), 0)));
  return jsonb_build_object('ok', true, 'count', coalesce(array_length(ids, 1), 0));
end $$;

-- The matcher gains optional wishes (p_pref_giver[i] is a Santa that
-- p_pref_recv[i] would like). Without wishes it behaves exactly as before.
drop function if exists app.match(uuid[], uuid[], uuid[]);
create or replace function app.match(
  p_members    uuid[],
  p_ex_giver   uuid[] default '{}',
  p_ex_recv    uuid[] default '{}',
  p_pref_giver uuid[] default '{}',
  p_pref_recv  uuid[] default '{}'
) returns table (giver_id uuid, receiver_id uuid, method text)
language plpgsql volatile
set search_path = ''
as $$
declare
  n       int := coalesce(array_length(p_members, 1), 0);
  bad     boolean[];
  pref    boolean[];
  has_pref boolean := false;
  recv    int[];
  cand    int[];
  how     text;
  i int; gi int; ri int; attempt int; ok boolean;
  found   int := 0;
  score   int;
  wt      float8;
  total   float8 := 0;
  -- How strongly a granted wish counts, and how many valid loops to compare.
  wish_weight constant float8 := 2;
  samples     constant int := 60;
begin
  if n < 3 then
    perform app.fail('too_small', 'A draw needs at least three participants.');
  end if;
  if (select count(distinct m) from unnest(p_members) m) <> n then
    raise exception 'match: duplicate members';
  end if;

  bad := array_fill(false, array[n, n]);
  for i in 1..n loop bad[i][i] := true; end loop;
  for i in 1..coalesce(array_length(p_ex_giver, 1), 0) loop
    gi := array_position(p_members, p_ex_giver[i]);
    ri := array_position(p_members, p_ex_recv[i]);
    if gi is not null and ri is not null then
      bad[gi][ri] := true;
    end if;
  end loop;

  pref := array_fill(false, array[n, n]);
  for i in 1..coalesce(array_length(p_pref_giver, 1), 0) loop
    gi := array_position(p_members, p_pref_giver[i]);
    ri := array_position(p_members, p_pref_recv[i]);
    if gi is not null and ri is not null and gi <> ri and not bad[gi][ri] then
      pref[gi][ri] := true;
      has_pref := true;
    end if;
  end loop;

  if not has_pref then
    -- 1. Uniform single loop by rejection sampling.
    for attempt in 1..300 loop
      recv := app.sattolo(n);
      ok := true;
      for i in 1..n loop
        if bad[i][recv[i]] then ok := false; exit; end if;
      end loop;
      if ok then how := 'loop'; exit; end if;
      recv := null;
    end loop;
  else
    -- 1'. Collect up to `samples` valid random loops and keep one, chosen
    -- with weight wish_weight^(wishes granted) (weighted reservoir).
    for attempt in 1..600 loop
      cand := app.sattolo(n);
      ok := true;
      score := 0;
      for i in 1..n loop
        if bad[i][cand[i]] then ok := false; exit; end if;
        if pref[i][cand[i]] then score := score + 1; end if;
      end loop;
      continue when not ok;
      found := found + 1;
      wt := wish_weight ^ score;
      total := total + wt;
      if (app.rand_below(1000000000)::float8 / 1000000000.0) * total < wt then
        recv := cand;
      end if;
      exit when found >= samples;
    end loop;
    if recv is not null then how := 'loop'; end if;
  end if;

  -- 2. Single loop by search.
  if recv is null then
    recv := app.find_cycle_dfs(n, bad, 200000);
    if recv is not null then how := 'loop-search'; end if;
  end if;

  -- 3. Any derangement.
  if recv is null then
    recv := app.find_derangement_dfs(n, bad, 200000);
    if recv is not null then how := 'derangement'; end if;
  end if;

  if recv is null then
    perform app.fail('draw_impossible',
      'No valid draw exists with these exclusion rules. Remove some exclusions and try again.');
  end if;

  return query
    select p_members[i2], p_members[recv[i2]], how
      from generate_series(1, n) as i2;
end $$;

-- Wishes go when the group closes or is cancelled.
create or replace function app.groups_drop_wishes() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status in ('completed', 'cancelled') and old.status is distinct from new.status then
    delete from app.santa_wishes where group_id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists groups_drop_wishes on app.groups;
create trigger groups_drop_wishes after update of status on app.groups
  for each row execute function app.groups_drop_wishes();

-- ---------------------------------------------------------------------------
-- Chat
-- ---------------------------------------------------------------------------
create table if not exists app.messages (
  id           uuid primary key default gen_random_uuid(),
  group_id     uuid not null references app.groups(id) on delete cascade,
  giver_id     uuid not null references app.users(id) on delete cascade,
  receiver_id  uuid not null references app.users(id) on delete cascade,
  from_giver   boolean not null,
  body         text not null check (char_length(body) between 1 and 1000),
  created_at   timestamptz not null default now(),
  hidden_at    timestamptz            -- reported by the person it was sent to
);
create index if not exists messages_thread_idx on app.messages(group_id, giver_id, receiver_id, created_at);
alter table app.messages enable row level security;
revoke all on app.messages from public;

alter table app.assignments add column if not exists giver_read_at timestamptz;
alter table app.assignments add column if not exists receiver_read_at timestamptz;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on app.santa_wishes, app.messages from anon, authenticated;
  end if;
end $$;

-- A conversation belongs to its pairing: when the pairing goes, so does it.
create or replace function app.assignments_drop_chat() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  delete from app.messages
   where group_id = old.group_id and giver_id = old.giver_id and receiver_id = old.receiver_id;
  return null;
end $$;
drop trigger if exists assignments_drop_chat on app.assignments;
create trigger assignments_drop_chat after delete on app.assignments
  for each row execute function app.assignments_drop_chat();

-- The pairing behind a conversation, for the caller. p_with is 'giftee' (the
-- person I gift) or 'santa' (the person who gifts me).
create or replace function app.chat_pair(p_group uuid, p_user uuid, p_with text) returns app.assignments
language plpgsql stable
set search_path = ''
as $$
declare
  a app.assignments;
begin
  if p_with = 'giftee' then
    select * into a from app.assignments where group_id = p_group and giver_id = p_user;
  elsif p_with = 'santa' then
    select * into a from app.assignments where group_id = p_group and receiver_id = p_user;
  else
    perform app.fail('bad_request', 'Unknown conversation.');
  end if;
  if a.group_id is null then
    perform app.fail('not_found', case when p_with = 'giftee'
      then 'You aren’t gifting anyone in this group.'
      else 'Nobody is gifting you in this group.' end);
  end if;
  return a;
end $$;

create or replace function public.chat_get(p_session text, p_group uuid, p_with text) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u   app.users := app.caller(p_session);
  g   app.groups;
  a   app.assignments;
  me_giver boolean := p_with = 'giftee';
  other app.users;
begin
  perform app.membership(p_group, u.id);
  select * into g from app.groups where id = p_group;
  if g.status not in ('drawn', 'completed') then
    perform app.fail('wrong_stage', 'Messages open once names are drawn.');
  end if;
  if g.needs_redraw then
    perform app.fail('wrong_stage', 'Messages are paused while the draw is redone.');
  end if;
  a := app.chat_pair(p_group, u.id, p_with);
  if me_giver then
    update app.assignments set giver_read_at = now() where group_id = p_group and giver_id = u.id;
    select * into other from app.users where id = a.receiver_id;
  else
    update app.assignments set receiver_read_at = now() where group_id = p_group and receiver_id = u.id;
    select * into other from app.users where id = a.giver_id;
  end if;
  return jsonb_build_object(
    'with', p_with,
    'can_send', g.status = 'drawn',
    'group', jsonb_build_object('id', g.id, 'name', g.name, 'emoji', g.emoji, 'status', g.status),
    -- The Santa stays anonymous until the pairings are visible to me.
    'other', case when me_giver or app.pairs_visible(g, u.id) then app.person_json(other) end,
    'messages', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', x.id, 'mine', x.from_giver = me_giver, 'body', x.body, 'at', x.created_at)
               order by x.created_at), '[]'::jsonb)
        from app.messages x
       where x.group_id = p_group and x.giver_id = a.giver_id and x.receiver_id = a.receiver_id
         and x.hidden_at is null));
end $$;

create or replace function public.chat_send(p_session text, p_group uuid, p_with text, p_body text) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u   app.users := app.caller(p_session);
  g   app.groups;
  a   app.assignments;
  me_giver boolean := p_with = 'giftee';
  body text := trim(coalesce(p_body, ''));
  other_read timestamptz;
  waiting boolean;
begin
  perform app.membership(p_group, u.id);
  g := app.lock_group(p_group, array['drawn']);
  if g.needs_redraw then
    perform app.fail('wrong_stage', 'Messages are paused while the draw is redone.');
  end if;
  if body = '' then
    perform app.fail('bad_request', 'Write something first.');
  end if;
  if char_length(body) > 1000 then
    perform app.fail('bad_request', 'Keep it under 1,000 characters.');
  end if;
  if not app.rate_hit('chat:' || u.id, 60, interval '1 hour') then
    perform app.fail('rate_limited', 'You’ve sent a lot of messages. Please wait a while.');
  end if;
  a := app.chat_pair(p_group, u.id, p_with);
  other_read := case when me_giver then a.receiver_read_at else a.giver_read_at end;
  -- Only tell them once per batch: skip if they already have unread
  -- messages from me.
  waiting := exists (select 1 from app.messages x
                      where x.group_id = p_group and x.giver_id = a.giver_id and x.receiver_id = a.receiver_id
                        and x.from_giver = me_giver and x.hidden_at is null
                        and x.created_at > coalesce(other_read, '-infinity'::timestamptz));
  insert into app.messages(group_id, giver_id, receiver_id, from_giver, body)
  values (p_group, a.giver_id, a.receiver_id, me_giver, body);
  if not waiting then
    if me_giver then
      perform app.notify(a.receiver_id, 'chat', p_group,
        '🤫 Your Secret Santa in "' || g.name || '" sent you a message.');
    else
      perform app.notify(a.giver_id, 'chat', p_group,
        '💬 ' || u.display_name || ' (who you’re gifting in "' || g.name || '") sent you a message.');
    end if;
  end if;
  perform app.track(u.id, 'chat_message_sent', jsonb_build_object('to', p_with));
  return public.chat_get(p_session, p_group, p_with);
end $$;

-- Hide a message you received. Recorded in the audit log without its text.
create or replace function public.chat_report(p_session text, p_group uuid, p_message uuid) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u app.users := app.caller(p_session);
  x app.messages;
begin
  perform app.membership(p_group, u.id);
  select * into x from app.messages where id = p_message and group_id = p_group;
  if not found or not ((x.from_giver and x.receiver_id = u.id) or (not x.from_giver and x.giver_id = u.id)) then
    perform app.fail('not_found', 'That message is not one sent to you.');
  end if;
  update app.messages set hidden_at = now() where id = x.id;
  perform app.audit('message_reported', 'user', p_group);
  perform app.track(u.id, 'chat_message_reported');
  return jsonb_build_object('ok', true);
end $$;

-- Unread messages for the caller in one group.
create or replace function app.chat_unread(p_group uuid, p_user uuid) returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'giftee', (select count(*) from app.assignments a join app.messages x
                 on x.group_id = a.group_id and x.giver_id = a.giver_id and x.receiver_id = a.receiver_id
                where a.group_id = p_group and a.giver_id = p_user and not x.from_giver and x.hidden_at is null
                  and x.created_at > coalesce(a.giver_read_at, '-infinity'::timestamptz)),
    'santa', (select count(*) from app.assignments a join app.messages x
                on x.group_id = a.group_id and x.giver_id = a.giver_id and x.receiver_id = a.receiver_id
               where a.group_id = p_group and a.receiver_id = p_user and x.from_giver and x.hidden_at is null
                 and x.created_at > coalesce(a.receiver_read_at, '-infinity'::timestamptz)))
$$;

create or replace function app.run_draw(p_group uuid, p_actor text) returns jsonb
language plpgsql volatile
set search_path = ''
as $$
declare
  g        app.groups;
  members  uuid[];
  ex_g     uuid[];
  ex_r     uuid[];
  pf_g     uuid[];
  pf_r     uuid[];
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

  -- Preferred Santas: santa_id is the giver someone (user_id) would like.
  select coalesce(array_agg(santa_id), '{}'), coalesce(array_agg(user_id), '{}')
    into pf_g, pf_r
    from app.santa_wishes where group_id = p_group;

  delete from app.assignments where group_id = p_group;

  for r in select * from app.match(members, ex_g, ex_r, pf_g, pf_r) loop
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
    result := result || jsonb_build_object('chat', jsonb_build_object(
      'open', g.status = 'drawn' and not g.needs_redraw,
      'unread', app.chat_unread(p_group, u.id)));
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

  -- My own Santa wishes (never anyone else's), while they can still change.
  if m.participating and (g.status = 'open' or (g.status = 'drawn' and g.needs_redraw)) then
    result := result || jsonb_build_object('santa_wishes', jsonb_build_object(
      'max', app.wish_limit(p_group),
      'mine', (select coalesce(jsonb_agg(w.santa_id), '[]'::jsonb)
                 from app.santa_wishes w
                 join app.memberships ms on ms.group_id = w.group_id and ms.user_id = w.santa_id and ms.participating
                where w.group_id = p_group and w.user_id = u.id)));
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
             'unread_messages', case when g.status = 'drawn' then
                                  (select (x->>'giftee')::int + (x->>'santa')::int
                                     from app.chat_unread(g.id, u.id) x) else 0 end,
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
    'gift_note_set', 'guess_set', 'santa_wishes_set'];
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
    'santa_wishes', (select coalesce(jsonb_agg(jsonb_build_object(
                       'group', g.name, 'would_like_as_santa', s.display_name)), '[]'::jsonb)
                       from app.santa_wishes w join app.groups g on g.id = w.group_id
                       join app.users s on s.id = w.santa_id
                      where w.user_id = u.id),
    -- Your conversations. Your Santa is never named here.
    'messages', (select coalesce(jsonb_agg(jsonb_build_object(
                   'group', g.name,
                   'conversation', case when x.giver_id = u.id then 'with the person you gift' else 'with your Secret Santa' end,
                   'from', case when x.from_giver = (x.giver_id = u.id) then 'you' else 'them' end,
                   'text', x.body, 'at', x.created_at) order by x.created_at), '[]'::jsonb)
                   from app.messages x join app.groups g on g.id = x.group_id
                  where x.giver_id = u.id or x.receiver_id = u.id),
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

  -- Conversations are kept for 30 days after a group closes.
  delete from app.messages x using app.groups grp
   where grp.id = x.group_id and grp.status = 'completed' and grp.completed_at < now() - interval '30 days';

  delete from app.auth_codes where expires_at < now() - interval '1 day';
  delete from app.rate_events where created_at < now() - interval '1 day';
  delete from app.sessions where expires_at < now();

  return jsonb_build_object('drawn', drawn, 'closed', closed, 'draw_failed', failed, 'expired', expired);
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

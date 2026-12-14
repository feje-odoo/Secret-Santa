-- Organisers can edit a group after the draw.
--
-- Before the draw nothing changes. After it (status 'drawn', including while a
-- re-draw is pending) the organiser can still change the name, description,
-- icon, team, country, budget, currency and exchange date. What decides who
-- is in the draw or what people can see stays fixed: who can see and join,
-- the reveal setting, the automatic draw date, the sign-up deadline and the
-- size limit. Sending those unchanged (the edit form sends every field) is
-- fine; changing them is refused. A new exchange date or budget is announced
-- to the other members in one update. Completed and cancelled groups stay
-- locked.

create or replace function public.group_update(p_session text, p_group uuid, p_data jsonb) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  u   app.users := app.caller(p_session);
  g   app.groups;
  old app.groups;
  p   jsonb := coalesce(p_data, '{}'::jsonb);
  changes text[] := '{}';
  body text;
  m record;
begin
  perform app.require_organiser(p_group, u.id);
  g := app.lock_group(p_group, array['open', 'drawn']);

  if g.status = 'open' then
    g := app.apply_group_fields(g, p);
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
  end if;

  -- After the draw.
  old := g;
  begin
    if (p ? 'private' and coalesce((p->>'private')::boolean, false) is distinct from g.private)
       or (p ? 'open_to_all' and not g.private and coalesce((p->>'open_to_all')::boolean, false) is distinct from g.open_to_all)
       or (p ? 'reveal_mode' and p->>'reveal_mode' is distinct from g.reveal_mode)
       or (p ? 'draw_date' and nullif(p->>'draw_date', '')::date is distinct from g.draw_date)
       or (p ? 'signup_deadline' and nullif(p->>'signup_deadline', '')::date is distinct from g.signup_deadline)
       or (p ? 'max_participants' and nullif(p->>'max_participants', '')::int is distinct from g.max_participants) then
      perform app.fail('wrong_stage', 'Names have been drawn, so who can join, the reveal setting, the draw date, the sign-up deadline and the size limit are fixed.');
    end if;

    if p ? 'name' then g.name := left(trim(p->>'name'), 80); end if;
    if p ? 'description' then g.description := left(coalesce(p->>'description', ''), 500); end if;
    if p ? 'emoji' then g.emoji := left(coalesce(nullif(p->>'emoji', ''), '🎁'), 16); end if;
    if p ? 'department' then g.department := nullif(left(trim(coalesce(p->>'department', '')), 60), ''); end if;
    if p ? 'country' then g.country := app.clean_country(p->>'country'); end if;
    if p ? 'budget_min' then g.budget_min := nullif(p->>'budget_min', '')::numeric; end if;
    if p ? 'budget_max' then g.budget_max := nullif(p->>'budget_max', '')::numeric; end if;
    if p ? 'currency' then g.currency := upper(coalesce(nullif(p->>'currency', ''), 'GBP')); end if;
    if p ? 'exchange_date' then g.exchange_date := (p->>'exchange_date')::date; end if;
  exception
    when invalid_datetime_format or invalid_text_representation or datetime_field_overflow then
      perform app.fail('bad_request', 'Please check the dates and numbers.');
  end;

  if g.name is null or char_length(g.name) = 0 then
    perform app.fail('bad_request', 'Please give the group a name.');
  end if;
  if g.exchange_date is null then
    perform app.fail('bad_request', 'Please choose an exchange date.');
  end if;
  -- An exchange day that has already passed can stay as it is; a new one can't be in the past.
  if g.exchange_date is distinct from old.exchange_date and g.exchange_date < current_date then
    perform app.fail('bad_request', 'The exchange date cannot be in the past.');
  end if;
  if g.budget_min is not null and g.budget_max is not null and g.budget_max < g.budget_min then
    perform app.fail('bad_request', 'The maximum budget must be at least the minimum.');
  end if;

  update app.groups set
    name = g.name, description = g.description, emoji = g.emoji, department = g.department,
    country = g.country, budget_min = g.budget_min, budget_max = g.budget_max, currency = g.currency,
    exchange_date = g.exchange_date
  where id = p_group;

  -- Tell everyone else when the plan changes: the day, or what to spend.
  if g.exchange_date is distinct from old.exchange_date then
    changes := changes || ('the exchange is now on ' || to_char(g.exchange_date, 'FMDay FMDD FMMonth'));
  end if;
  if (g.budget_min, g.budget_max, g.currency) is distinct from (old.budget_min, old.budget_max, old.currency) then
    changes := changes || ('the budget is now ' || case
      when g.budget_min is null and g.budget_max is null then 'up to you'
      when g.budget_min is null then 'up to ' || trim(to_char(g.budget_max, 'FM999999990.99'), '.') || ' ' || g.currency
      when g.budget_max is null then 'from ' || trim(to_char(g.budget_min, 'FM999999990.99'), '.') || ' ' || g.currency
      else trim(to_char(g.budget_min, 'FM999999990.99'), '.') || '–' || trim(to_char(g.budget_max, 'FM999999990.99'), '.') || ' ' || g.currency
    end);
  end if;
  if cardinality(changes) > 0 then
    body := '"' || g.name || '" changed: ' || array_to_string(changes, ' and ') || '.';
    for m in select user_id from app.memberships where group_id = p_group and user_id <> u.id loop
      perform app.notify(m.user_id, 'group_updated', p_group, body);
    end loop;
  end if;
  perform app.audit('group_updated_after_draw', 'organiser', p_group,
    jsonb_build_object('date', g.exchange_date is distinct from old.exchange_date,
                       'budget', (g.budget_min, g.budget_max, g.currency) is distinct from (old.budget_min, old.budget_max, old.currency)));
  return jsonb_build_object('ok', true);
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

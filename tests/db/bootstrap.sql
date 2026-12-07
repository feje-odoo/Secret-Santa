-- Mimics the parts of a Supabase database the migrations rely on, so the
-- schema can be tested against plain Postgres (locally and in CI).
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    -- Roles are shared by every database on the server, and test files set
    -- up their databases in parallel: another one may create the role
    -- between our check and our create, so "already exists" is fine.
    if not exists (select 1 from pg_roles where rolname = r) then
      begin
        execute format('create role %I nologin', r);
      exception when duplicate_object or unique_violation then
        null;
      end;
    end if;
  end loop;
end $$;
create schema if not exists extensions;
grant usage on schema extensions to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;

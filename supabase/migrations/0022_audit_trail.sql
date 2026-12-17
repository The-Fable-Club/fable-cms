-- 0022: audit trail. Every change to every CMS table is written to audit_log by the database
-- itself, with the GitHub username of whoever made it. Additive; safe to run more than once.
--
-- What changes:
--   * a trigger on every public table (except audit_log) records inserts, updates and deletes
--       update -> only the fields that changed, as {field: {from, to}}
--       delete -> the row as it was (so a deletion can be traced and undone by hand)
--       insert -> the new row; a PUBLIC form submission (application, registration, question)
--                 is logged by id only, because the row itself already holds the data
--     long values are clipped to 300 characters, so a release snapshot does not bloat the log
--   * the actor is decided by the database, never by the app: the signed-in GitHub username,
--     "public" for the public forms, "server (service key)" for the service key, or
--     "database (<role>)" for a direct Postgres session (scripts, migrations, Claude's tooling)
--   * rows the app inserts into audit_log itself get their actor stamped the same way, so an
--     entry cannot be written in someone else's name
--   * audit_log is append-only for the app: no one signed in can update, delete or truncate it
--
-- Nothing before this migration was recorded, so history starts from when it is applied.
-- A new table needs the trigger too: tests/live/audit.live.test.ts fails until it has one.

-- Who is acting, in the words the audit log uses.
create or replace function public.audit_actor() returns text
language sql stable security definer set search_path = public, auth as $$
  select coalesce(
    (select lower(i.identity_data ->> 'user_name') from auth.identities i
      where i.user_id = auth.uid() and i.provider = 'github'
      order by i.created_at limit 1),
    case
      when auth.uid() is not null then 'user:' || auth.uid()::text
      when coalesce(auth.role(), '') = 'anon' then 'public'
      when coalesce(auth.role(), '') = 'service_role' then 'server (service key)'
      else 'database (' || session_user || ')'
    end)
$$;
revoke all on function public.audit_actor() from public, anon, authenticated;

-- Keep long values short: a long string is cut, a big object or list is replaced by its size.
create or replace function public.audit_clip(v jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select case
    when v is null then null
    when jsonb_typeof(v) = 'string' and char_length(v #>> '{}') > 300 then to_jsonb(left(v #>> '{}', 300) || '…')
    when jsonb_typeof(v) in ('object', 'array') and char_length(v::text) > 300 then to_jsonb('[' || char_length(v::text) || ' characters]')
    else v
  end
$$;

create or replace function public.audit_clip_row(r jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select coalesce(jsonb_object_agg(key, public.audit_clip(value)), '{}'::jsonb) from jsonb_each(r)
$$;
revoke all on function public.audit_clip(jsonb) from public, anon, authenticated;
revoke all on function public.audit_clip_row(jsonb) from public, anon, authenticated;

create or replace function public.audit_row_change() returns trigger
language plpgsql security definer set search_path = public, auth as $$
declare
  old_row jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  new_row jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  row_    jsonb := coalesce(new_row, old_row);
  who     text  := public.audit_actor();
  changes jsonb := '{}'::jsonb;
  k       text;
begin
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(new_row) loop
      if new_row -> k is distinct from old_row -> k then
        changes := changes || jsonb_build_object(k, jsonb_build_object('from', public.audit_clip(old_row -> k), 'to', public.audit_clip(new_row -> k)));
      end if;
    end loop;
    if changes = '{}'::jsonb then return null; end if; -- saved without changing anything
  elsif tg_op = 'DELETE' then
    changes := public.audit_clip_row(old_row);
  elsif who <> 'public' then
    changes := public.audit_clip_row(new_row);
  end if;

  insert into public.audit_log (actor, entity, entity_id, action, detail)
  values (who, tg_table_name, coalesce(row_ ->> 'id', row_ ->> 'github_username'), lower(tg_op), nullif(changes, '{}'::jsonb));
  return null;
end $$;
revoke all on function public.audit_row_change() from public, anon, authenticated;

-- The actor of an entry the app writes itself is stamped by the database too.
create or replace function public.audit_stamp_actor() returns trigger
language plpgsql security definer set search_path = public, auth as $$
begin
  if auth.uid() is not null or coalesce(auth.role(), '') in ('anon', 'service_role') then
    new.actor := public.audit_actor();
  end if;
  new.at := now();
  return new;
end $$;
revoke all on function public.audit_stamp_actor() from public, anon, authenticated;

drop trigger if exists t_audit_stamp on public.audit_log;
create trigger t_audit_stamp before insert on public.audit_log for each row execute function public.audit_stamp_actor();

-- A trigger on every table but the log itself.
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename <> 'audit_log' loop
    execute format('drop trigger if exists t_audit on public.%I', t);
    execute format('create trigger t_audit after insert or update or delete on public.%I for each row execute function public.audit_row_change()', t);
  end loop;
end $$;

-- Append-only for everyone who signs in (row level security already has no update/delete policy).
revoke update, delete, truncate on public.audit_log from anon, authenticated;

create index if not exists audit_log_at_idx on public.audit_log (at desc);
create index if not exists audit_log_entity_idx on public.audit_log (entity, entity_id);
create index if not exists audit_log_actor_idx on public.audit_log (actor);

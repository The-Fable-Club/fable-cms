-- 0023: Task Manager (club operations), task profiles (CMS role + department),
-- event coordinators, department triage ("show interest" vs "open to claim"),
-- immutable completed tasks, and reopening cancelled tasks.
-- Safe to run more than once.
--
-- Leaves existing CMS roles (`member < creator < admin < owner`) and `role_rank()` unchanged;
-- scoping non-admin permissions outside Tasks is out of scope for this rollout.

-- ============================================================ 1. task_profiles
-- Combines CMS role (synced from admins.role) with club department ('Board' or one of the 6 departments).
-- Effective Task role is derived automatically:
--   (admin | owner) + dept = 'Board' -> board
--   (admin | owner) + club dept      -> lead (for that department)
--   everyone else                    -> member
create table if not exists public.task_profiles (
  github_username text primary key references public.admins(github_username) on delete cascade check (github_username = lower(github_username)),
  display_name    text not null default '' check (char_length(display_name) <= 80),
  cms_role        text not null default 'member' check (cms_role in ('member', 'creator', 'admin', 'owner')),
  department      text check (department is null or department in (
    'Board',
    'Web Development',
    'Agentic AI',
    'Cloud DevOps & Security',
    'Operations',
    'Finance',
    'Creative & Communications'
  )),
  updated_by      text,
  updated_at      timestamptz not null default now()
);

create or replace function public.task_profiles_stamp() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_real_role text;
begin
  new.github_username := lower(btrim(new.github_username));
  new.display_name := btrim(coalesce(new.display_name, ''));
  new.department := nullif(btrim(coalesce(new.department, '')), '');

  select a.role into v_real_role from public.admins a where a.github_username = new.github_username;
  new.cms_role := coalesce(v_real_role, new.cms_role, 'member');

  if new.department = 'Board' and new.cms_role not in ('admin', 'owner') then
    raise exception 'Only CMS admins and owners can hold the Board department.' using errcode = '23514';
  end if;

  -- CMS admins (non-owners) cannot assign/remove Board or modify owner profiles.
  if auth.uid() is not null and public.role_rank() < 4 then
    if tg_op = 'INSERT' then
      if new.department = 'Board' or new.cms_role = 'owner' then
        raise exception 'Only CMS owners can assign Board or manage owner profiles.' using errcode = '42501';
      end if;
    elsif tg_op = 'UPDATE' then
      if old.cms_role = 'owner' or old.department = 'Board' or new.department = 'Board' then
        raise exception 'Only CMS owners can assign Board or modify owner/Board profiles.' using errcode = '42501';
      end if;
    end if;
  end if;

  if auth.uid() is not null then
    new.updated_by := public.current_github_username();
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.task_profiles_stamp() from public, anon, authenticated;

drop trigger if exists t_task_profiles_stamp on public.task_profiles;
create trigger t_task_profiles_stamp
  before insert or update on public.task_profiles
  for each row execute function public.task_profiles_stamp();

create or replace function public.sync_admin_to_task_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.task_profiles (github_username, cms_role, updated_by)
  values (lower(new.github_username), new.role, coalesce(new.added_by, 'system'))
  on conflict (github_username) do update
    set cms_role = excluded.cms_role,
        department = case
          when excluded.cms_role not in ('admin', 'owner') and public.task_profiles.department = 'Board' then null
          else public.task_profiles.department
        end;
  return new;
end $$;
revoke all on function public.sync_admin_to_task_profile() from public, anon, authenticated;

drop trigger if exists t_admins_sync_task_profile on public.admins;
create trigger t_admins_sync_task_profile
  after insert or update of role on public.admins
  for each row execute function public.sync_admin_to_task_profile();

-- If schema 0023 already ran earlier with `task_role`, migrate cleanly in place (idempotent).
alter table public.task_profiles drop column if exists task_role;
alter table public.task_profiles add column if not exists cms_role text not null default 'member';
alter table public.task_profiles drop constraint if exists task_profiles_cms_role_check;
alter table public.task_profiles add constraint task_profiles_cms_role_check
  check (cms_role in ('member', 'creator', 'admin', 'owner'));
alter table public.task_profiles drop constraint if exists task_profiles_lead_needs_dept;
alter table public.task_profiles drop constraint if exists task_profiles_department_check;
alter table public.task_profiles add constraint task_profiles_department_check
  check (department is null or department in (
    'Board',
    'Web Development',
    'Agentic AI',
    'Cloud DevOps & Security',
    'Operations',
    'Finance',
    'Creative & Communications'
  ));

-- BACKFILL_START
-- Backfill existing admins with real names, synced CMS role, and departments (cross-checked against members).
insert into public.task_profiles (github_username, display_name, cms_role, department, updated_by)
select
  a.github_username,
  coalesce(v.display_name, ''),
  a.role,
  -- Board needs a CMS admin or owner; anyone else is left unassigned instead of failing the migration
  case when v.department = 'Board' and a.role not in ('admin', 'owner') then null else v.department end,
  'migration-0023'
from public.admins a
left join (
  values
    ('babi-13',           'Bavana A',              'Creative & Communications'),
    ('dhritivaz',         'Dhriti Vaz',            'Board'),
    ('haise-727',         'Harsha Vardhan',        'Web Development'),
    ('harasameeraj',      'Hara Sameeraj Kuppili', 'Cloud DevOps & Security'),
    ('indhracha-05',      'Indhra Gopi Kannan',    'Creative & Communications'),
    ('ragavhariharan',    'Ragav Hariharan',       'Agentic AI'),
    ('rakshithshakkthi',  'Rakshith S',            'Operations'),
    ('samyuktha-21',      'S Samyuktha',           'Operations'),
    ('sanjani-subramani', 'Sanjani Subramani',     'Cloud DevOps & Security'),
    ('sharann-del',       'Sharann M',             'Board'),
    ('sharvesh08',        'S Sharvesh',            'Finance'),
    ('silversouls226',    'Skandan Suresh',        'Web Development'),
    ('yuvaraj-r-ai',      'Yuvaraj R',             'Finance')
) as v(github_username, display_name, department)
  on v.github_username = a.github_username
on conflict (github_username) do update
  set cms_role = excluded.cms_role,
      display_name = case when public.task_profiles.display_name = '' then excluded.display_name else public.task_profiles.display_name end,
      department = coalesce(public.task_profiles.department, excluded.department);
-- BACKFILL_END

-- ============================================================ 2. event_coordinators
create table if not exists public.event_coordinators (
  id              bigint generated always as identity primary key,
  event_id        bigint not null references public.events(id) on delete cascade,
  github_username text not null references public.admins(github_username) on delete cascade check (github_username = lower(github_username)),
  assigned_by     text not null,
  assigned_at     timestamptz not null default now(),
  unique (event_id, github_username)
);

create or replace function public.guard_event_coordinators() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('event_coordinators:' || new.event_id::text));
  new.github_username := lower(new.github_username);
  if auth.uid() is not null and public.role_rank() < 3 and new.github_username = public.current_github_username() then
    raise exception 'Only CMS admins and owners can add themselves as an event coordinator.' using errcode = '42501';
  end if;
  if (select count(*) from public.event_coordinators where event_id = new.event_id) >= 2 then
    raise exception 'An event can have at most 2 coordinators.' using errcode = '23514';
  end if;
  if auth.uid() is not null then
    new.assigned_by := coalesce(public.current_github_username(), 'unknown');
  end if;
  new.assigned_at := now();
  return new;
end $$;
revoke all on function public.guard_event_coordinators() from public, anon, authenticated;

drop trigger if exists t_event_coordinators_max_2 on public.event_coordinators;
create trigger t_event_coordinators_max_2
  before insert on public.event_coordinators
  for each row execute function public.guard_event_coordinators();

-- Atomic new-event creation with 0-2 initial coordinators.
-- Allows CMS creator (new drafts only) and admin/owner. Existing drafts remain locked to admin/owner via RLS.
create or replace function public.create_event_with_coordinators(
  p_row          jsonb,
  p_coordinators text[] default '{}'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_rank   int := public.role_rank();
  v_me     text := coalesce(public.current_github_username(), 'unknown');
  v_draft  boolean := coalesce((p_row ->> 'draft')::boolean, true);
  v_coords text[];
  v_u      text;
  v_ev     public.events%rowtype;
begin
  if v_rank < 2 then
    return jsonb_build_object('ok', false, 'code', '42501', 'message', 'You don''t have permission to create events.');
  end if;
  if v_rank = 2 and not v_draft then
    return jsonb_build_object('ok', false, 'code', '42501', 'message', 'Only admins can take an event live. Keep it as a draft.');
  end if;

  select coalesce(array_agg(distinct lower(btrim(x))), '{}')
    into v_coords
    from unnest(coalesce(p_coordinators, '{}')) as x
   where btrim(x) <> '';

  if v_rank < 3 and v_me = any(v_coords) then
    return jsonb_build_object('ok', false, 'code', '42501', 'message', 'Only CMS admins and owners can add themselves as an event coordinator.');
  end if;

  if coalesce(array_length(v_coords, 1), 0) > 2 then
    return jsonb_build_object('ok', false, 'code', '23514', 'message', 'An event can have at most 2 coordinators.');
  end if;

  foreach v_u in array v_coords loop
    if not exists (select 1 from public.task_profiles where github_username = v_u) then
      return jsonb_build_object('ok', false, 'code', '23503', 'message', 'Coordinator @' || v_u || ' is not in the CMS list.');
    end if;
  end loop;

  insert into public.events (
    slug, title, kind, phase, status_override, date_mode, start_date, end_date, date_month, date_text,
    time_mode, time_text, venue_mode, venue, seats_mode, seats, apply_mode, apply_url, summary,
    description, highlights, art, photo_path, media_ids, hub, archived, draft, eventhub_url, od_slots
  ) values (
    p_row ->> 'slug',
    p_row ->> 'title',
    coalesce(p_row ->> 'kind', 'Event'),
    coalesce((p_row ->> 'phase')::smallint, 1),
    p_row ->> 'status_override',
    coalesce(p_row ->> 'date_mode', 'exact'),
    nullif(p_row ->> 'start_date', '')::date,
    nullif(p_row ->> 'end_date', '')::date,
    p_row ->> 'date_month',
    p_row ->> 'date_text',
    coalesce(p_row ->> 'time_mode', 'text'),
    coalesce(p_row ->> 'time_text', ''),
    coalesce(p_row ->> 'venue_mode', 'text'),
    coalesce(p_row ->> 'venue', ''),
    coalesce(p_row ->> 'seats_mode', 'open'),
    p_row ->> 'seats',
    coalesce(p_row ->> 'apply_mode', 'none'),
    p_row ->> 'apply_url',
    coalesce(p_row ->> 'summary', ''),
    coalesce(p_row ->> 'description', ''),
    coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(p_row -> 'highlights', '[]'::jsonb)) as x), '{}'),
    coalesce(p_row ->> 'art', 'sprouts'),
    p_row ->> 'photo_path',
    coalesce((select array_agg(x::bigint) from jsonb_array_elements_text(coalesce(p_row -> 'media_ids', '[]'::jsonb)) as x), '{}'),
    coalesce(p_row -> 'hub', '[]'::jsonb),
    coalesce((p_row ->> 'archived')::boolean, false),
    v_draft,
    p_row ->> 'eventhub_url',
    coalesce(p_row -> 'od_slots', '[]'::jsonb)
  )
  returning * into v_ev;

  foreach v_u in array v_coords loop
    insert into public.event_coordinators (event_id, github_username, assigned_by)
    values (v_ev.id, v_u, v_me);
  end loop;

  return jsonb_build_object('ok', true, 'id', v_ev.id);
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'code', '23505', 'message', sqlerrm);
  when check_violation then
    return jsonb_build_object('ok', false, 'code', '23514', 'message', sqlerrm);
end $$;
revoke all on function public.create_event_with_coordinators(jsonb, text[]) from public, anon;
grant execute on function public.create_event_with_coordinators(jsonb, text[]) to authenticated;

-- Replace an existing event's coordinators in one transaction. Runs with the caller's rights, so RLS applies.
create or replace function public.set_event_coordinators(p_event_id bigint, p_coordinators text[]) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.event_coordinators
   where event_id = p_event_id and not (github_username = any(coalesce(p_coordinators, '{}')));
  insert into public.event_coordinators (event_id, github_username, assigned_by)
  select p_event_id, x, coalesce(public.current_github_username(), 'unknown')
    from unnest(coalesce(p_coordinators, '{}')) as x
   where not exists (
     select 1 from public.event_coordinators c where c.event_id = p_event_id and c.github_username = x
   );
end $$;
revoke all on function public.set_event_coordinators(bigint, text[]) from public, anon;
grant execute on function public.set_event_coordinators(bigint, text[]) to authenticated;

-- ============================================================ 3. tasks
create table if not exists public.tasks (
  id                  bigint generated always as identity primary key,
  title               text not null check (char_length(btrim(title)) between 3 and 160),
  description         text not null default '' check (char_length(description) <= 4000),
  department          text check (department is null or department in (
    'Web Development',
    'Agentic AI',
    'Cloud DevOps & Security',
    'Operations',
    'Finance',
    'Creative & Communications'
  )),
  -- Plain lowercase text (no FK to admins) so removing an admin never breaks history or triggers done immutability.
  assignee            text check (assignee is null or assignee = lower(assignee)),
  suggested_assignee  text check (suggested_assignee is null or suggested_assignee = lower(suggested_assignee)),
  buddy               text check (buddy is null or buddy = lower(buddy)),
  ever_assignees      text[] not null default '{}',
  is_claimable        boolean not null default true,
  event_id            bigint references public.events(id) on delete restrict,
  status              text not null default 'open' check (status in ('open', 'in_progress', 'in_review', 'done', 'cancelled')),
  priority            text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  due_date            date,
  review_note         text check (review_note is null or char_length(review_note) <= 1000),
  review_url          text check (review_url is null or (char_length(review_url) <= 500 and review_url ~* '^https?://[^\s]+$')),
  created_by          text not null check (created_by = lower(created_by)),
  claimed_at          timestamptz,
  review_submitted_at timestamptz,
  completed_at        timestamptz,
  completed_by        text check (completed_by is null or completed_by = lower(completed_by)),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint tasks_status_assignee_match check (
    (status = 'open' and assignee is null)
    or (status in ('in_progress', 'in_review', 'done') and assignee is not null and is_claimable = false)
    or (status = 'cancelled' and is_claimable = false)
  )
);

alter table public.tasks add column if not exists suggested_assignee text;
alter table public.tasks drop constraint if exists tasks_suggested_assignee_check;
alter table public.tasks add constraint tasks_suggested_assignee_check
  check (suggested_assignee is null or suggested_assignee = lower(suggested_assignee));

create index if not exists tasks_status_dept_idx on public.tasks (status, department);
create index if not exists tasks_assignee_status_idx on public.tasks (assignee, status);
create index if not exists tasks_buddy_status_idx on public.tasks (buddy, status);
create index if not exists tasks_event_status_idx on public.tasks (event_id, status);
create index if not exists tasks_active_due_idx on public.tasks (due_date) where status in ('open', 'in_progress', 'in_review');
create index if not exists tasks_ever_assignees_gin_idx on public.tasks using gin (ever_assignees);

create or replace function public.guard_tasks_mutation() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_merged text[];
begin
  if tg_op = 'DELETE' then
    if old.status in ('done', 'cancelled') then
      raise exception 'Completed or cancelled tasks cannot be deleted.' using errcode = '23514';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if new.assignee is not null then
      new.assignee := lower(btrim(new.assignee));
      new.ever_assignees := array[new.assignee];
      new.is_claimable := false;
      new.suggested_assignee := null;
    else
      new.ever_assignees := '{}';
      if new.suggested_assignee is not null then
        new.suggested_assignee := lower(btrim(new.suggested_assignee));
      end if;
      if new.is_claimable or new.status <> 'open' then
        new.suggested_assignee := null;
      end if;
    end if;
    if new.buddy is not null then
      new.buddy := lower(btrim(new.buddy));
    end if;
    new.created_by := lower(btrim(new.created_by));
    return new;
  end if;

  -- UPDATE
  if old.status = 'done' then
    raise exception 'Completed tasks are immutable and cannot be modified.' using errcode = '23514';
  end if;
  -- Cancelled tasks can ONLY transition back to 'open' (never edited in-place or moved to anything else).
  if old.status = 'cancelled' and new.status <> 'open' then
    raise exception 'Cancelled tasks can only be reopened back to open.' using errcode = '23514';
  end if;

  new.created_by := old.created_by;
  new.created_at := old.created_at;
  if new.assignee is not null then
    new.assignee := lower(btrim(new.assignee));
    new.is_claimable := false;
    new.suggested_assignee := null;
  elsif new.is_claimable or new.status <> 'open' then
    new.suggested_assignee := null;
  elsif new.suggested_assignee is not null then
    new.suggested_assignee := lower(btrim(new.suggested_assignee));
  end if;
  if new.buddy is not null then
    new.buddy := lower(btrim(new.buddy));
  end if;

  v_merged := coalesce(old.ever_assignees, '{}');
  if new.assignee is not null and not (new.assignee = any(v_merged)) then
    v_merged := array_append(v_merged, new.assignee);
  end if;
  new.ever_assignees := v_merged;
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.guard_tasks_mutation() from public, anon, authenticated;

drop trigger if exists t_tasks_guard on public.tasks;
create trigger t_tasks_guard
  before insert or update or delete on public.tasks
  for each row execute function public.guard_tasks_mutation();

-- ============================================================ 4. task_interests & task_updates
create table if not exists public.task_interests (
  id              bigint generated always as identity primary key,
  task_id         bigint not null references public.tasks(id) on delete cascade,
  github_username text not null check (github_username = lower(github_username)),
  kind            text not null default 'assignee' check (kind in ('assignee', 'buddy')),
  created_at      timestamptz not null default now(),
  constraint task_interests_task_user_kind_uniq unique (task_id, github_username, kind)
);
alter table public.task_interests add column if not exists kind text not null default 'assignee';
alter table public.task_interests drop constraint if exists task_interests_kind_check;
alter table public.task_interests add constraint task_interests_kind_check check (kind in ('assignee', 'buddy'));
alter table public.task_interests drop constraint if exists task_interests_task_id_github_username_key;
alter table public.task_interests drop constraint if exists task_interests_task_user_kind_uniq;
alter table public.task_interests add constraint task_interests_task_user_kind_uniq unique (task_id, github_username, kind);
drop index if exists public.task_interests_task_idx;
create index task_interests_task_idx on public.task_interests (task_id, kind, created_at);

create table if not exists public.task_updates (
  id         bigint generated always as identity primary key,
  task_id    bigint not null references public.tasks(id) on delete cascade,
  author     text not null check (author = lower(author)),
  kind       text not null check (kind in (
    'note',
    'followup',
    'submit_review',
    'changes_requested',
    'unassigned',
    'released',
    'claimed',
    'assigned',
    'opened_to_claim',
    'closed',
    'cancelled',
    'reopened'
  )),
  body       text not null default '' check (char_length(body) <= 1000),
  link       text check (link is null or (char_length(link) <= 500 and link ~* '^https?://[^\s]+$')),
  created_at timestamptz not null default now()
);
create index if not exists task_updates_task_idx on public.task_updates (task_id, id);

create or replace function public.guard_task_updates_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
begin
  select status into v_status from public.tasks where id = new.task_id;
  if v_status is null then
    raise exception 'Task not found.' using errcode = '23503';
  end if;
  if v_status = 'done' then
    raise exception 'Completed tasks are immutable; no new updates allowed.' using errcode = '23514';
  end if;
  if v_status = 'cancelled' and new.kind <> 'reopened' then
    raise exception 'Cancelled tasks cannot receive notes unless reopened.' using errcode = '23514';
  end if;
  if auth.uid() is not null then
    new.author := coalesce(public.current_github_username(), new.author);
  end if;
  new.author := lower(btrim(new.author));
  return new;
end $$;
revoke all on function public.guard_task_updates_insert() from public, anon, authenticated;

drop trigger if exists t_task_updates_guard on public.task_updates;
create trigger t_task_updates_guard
  before insert on public.task_updates
  for each row execute function public.guard_task_updates_insert();

-- ============================================================ 5. helper functions
create or replace function public.task_role_for(p_cms_role text, p_dept text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_cms_role in ('admin', 'owner') and p_dept = 'Board' then 'board'
    when p_cms_role in ('admin', 'owner') and p_dept is not null then 'lead'
    else 'member'
  end
$$;
revoke all on function public.task_role_for(text, text) from public, anon;
grant execute on function public.task_role_for(text, text) to authenticated;

create or replace function public.my_task_role() returns text
language sql stable security definer set search_path = '' as $$
  select case
    when public.role_rank() < 1 then null
    else coalesce(
      (
        select public.task_role_for(a.role, tp.department)
        from public.admins a
        left join public.task_profiles tp on tp.github_username = a.github_username
        where a.github_username = public.current_github_username()
      ),
      'member'
    )
  end
$$;
revoke all on function public.my_task_role() from public, anon;
grant execute on function public.my_task_role() to authenticated;

create or replace function public.my_task_department() returns text
language sql stable security definer set search_path = '' as $$
  select case
    when public.role_rank() < 1 then null
    else (
      select case when tp.department = 'Board' then null else tp.department end
      from public.task_profiles tp
      where tp.github_username = public.current_github_username()
    )
  end
$$;
revoke all on function public.my_task_department() from public, anon;
grant execute on function public.my_task_department() to authenticated;

create or replace function public.is_event_coordinator(p_event_id bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    public.role_rank() >= 1
    and p_event_id is not null
    and exists (
      select 1 from public.event_coordinators ec
      where ec.event_id = p_event_id
        and ec.github_username = public.current_github_username()
    )
  ), false)
$$;
revoke all on function public.is_event_coordinator(bigint) from public, anon;
grant execute on function public.is_event_coordinator(bigint) to authenticated;

create or replace function public.can_manage_task_row(p_task public.tasks) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    public.role_rank() >= 1
    and p_task.status in ('open', 'in_progress', 'in_review')
    and (
      public.my_task_role() = 'board'
      or (p_task.event_id is not null and public.is_event_coordinator(p_task.event_id))
      or (
        public.my_task_role() = 'lead'
        -- A dept lead cannot manage/close a task assigned to THEM by someone else.
        and (
          p_task.assignee is distinct from public.current_github_username()
          or p_task.created_by = public.current_github_username()
        )
        and (
          p_task.created_by = public.current_github_username()
          or (
            public.my_task_department() is not null
            and p_task.assignee is null
            and p_task.department = public.my_task_department()
          )
          or (
            public.my_task_department() is not null
            and p_task.assignee is not null
            and exists (
              select 1 from public.task_profiles tp
              where tp.github_username = p_task.assignee
                and tp.department = public.my_task_department()
            )
          )
        )
      )
    )
  ), false)
$$;
revoke all on function public.can_manage_task_row(public.tasks) from public, anon;
grant execute on function public.can_manage_task_row(public.tasks) to authenticated;

create or replace function public.can_reopen_task_row(p_task public.tasks) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    public.role_rank() >= 1
    and p_task.status = 'cancelled'
    and (
      public.my_task_role() = 'board'
      or (p_task.event_id is not null and public.is_event_coordinator(p_task.event_id))
      or p_task.created_by = public.current_github_username()
      or p_task.completed_by = public.current_github_username()
      or (
        public.my_task_role() = 'lead'
        and public.my_task_department() is not null
        and (
          p_task.department = public.my_task_department()
          or (
            p_task.assignee is not null
            and exists (
              select 1 from public.task_profiles tp
              where tp.github_username = p_task.assignee
                and tp.department = public.my_task_department()
            )
          )
        )
      )
    )
  ), false)
$$;
revoke all on function public.can_reopen_task_row(public.tasks) from public, anon;
grant execute on function public.can_reopen_task_row(public.tasks) to authenticated;

create or replace function public.event_task_count(p_event_id bigint) returns int
language sql stable security definer set search_path = '' as $$
  select case
    when public.role_rank() < 2 then 0
    else (select count(*)::int from public.tasks where event_id = p_event_id)
  end
$$;
revoke all on function public.event_task_count(bigint) from public, anon;
grant execute on function public.event_task_count(bigint) to authenticated;

create or replace function public.can_view_task_row(p_task public.tasks) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    public.role_rank() >= 1
    and (
      public.my_task_role() in ('board', 'lead')
      or (p_task.event_id is not null and public.is_event_coordinator(p_task.event_id))
      or p_task.buddy = public.current_github_username()
      or (
        p_task.status in ('done', 'cancelled')
        and (
          p_task.assignee = public.current_github_username()
          or public.current_github_username() = any(p_task.ever_assignees)
        )
      )
      or (
        p_task.status in ('open', 'in_progress', 'in_review')
        and (
          p_task.assignee = public.current_github_username()
          or (
            p_task.assignee is null
            and (
              p_task.department is null
              or (public.my_task_department() is not null and p_task.department = public.my_task_department())
            )
          )
        )
      )
    )
  ), false)
$$;
revoke all on function public.can_view_task_row(public.tasks) from public, anon;
grant execute on function public.can_view_task_row(public.tasks) to authenticated;

-- Narrow event summary (non-archived live + draft events) for /tasks event filters & task creation.
drop function if exists public.list_task_events();
create or replace function public.list_task_events()
returns table (
  id              bigint,
  slug            text,
  title           text,
  draft           boolean,
  status_override text,
  date_mode       text,
  start_date      date,
  end_date        date,
  date_month      text,
  date_text       text
)
language sql stable security definer set search_path = '' as $$
  select e.id, e.slug, e.title, e.draft, e.status_override, e.date_mode, e.start_date, e.end_date, e.date_month, e.date_text
  from public.events e
  where public.role_rank() >= 1
    and e.archived = false
  order by e.start_date asc nulls last, e.id desc
$$;
revoke all on function public.list_task_events() from public, anon;
grant execute on function public.list_task_events() to authenticated;

-- ============================================================ 6. atomic task RPCs
create or replace function public.create_task(
  p_title        text,
  p_description  text default '',
  p_department   text default null,
  p_assignee     text default null,
  p_buddy        text default null,
  p_event_id     bigint default null,
  p_priority     text default 'normal',
  p_due_date     date default null,
  p_is_claimable boolean default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me          text := public.current_github_username();
  v_role        text := public.my_task_role();
  v_dept        text := public.my_task_department();
  v_is_coord    boolean := p_event_id is not null and public.is_event_coordinator(p_event_id);
  v_assignee          text := nullif(lower(btrim(coalesce(p_assignee, ''))), '');
  v_buddy             text := nullif(lower(btrim(coalesce(p_buddy, ''))), '');
  v_department        text := nullif(btrim(coalesce(p_department, '')), '');
  v_title             text := btrim(coalesce(p_title, ''));
  v_target_dept       text;
  v_actual_assignee   text;
  v_suggested         text := null;
  v_claimable         boolean;
  v_task              public.tasks%rowtype;
begin
  if public.role_rank() < 1 or v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in required.');
  end if;

  if char_length(v_title) < 3 or char_length(v_title) > 160 then
    return jsonb_build_object('ok', false, 'message', 'Title must be between 3 and 160 characters.');
  end if;

  if p_event_id is not null and not exists (select 1 from public.events where id = p_event_id) then
    return jsonb_build_object('ok', false, 'message', 'Selected event does not exist.');
  end if;

  if v_assignee is not null and not exists (select 1 from public.task_profiles where github_username = v_assignee) then
    return jsonb_build_object('ok', false, 'message', 'Selected assignee is not in the CMS roster.');
  end if;

  if v_buddy is not null and not exists (select 1 from public.task_profiles where github_username = v_buddy) then
    return jsonb_build_object('ok', false, 'message', 'Selected task buddy is not in the CMS roster.');
  end if;

  if v_role = 'board' or v_is_coord or v_role = 'lead' then
    if v_assignee is not null then
      select department into v_target_dept from public.task_profiles where github_username = v_assignee;
      if v_department is not null then
        if v_target_dept is distinct from v_department then
          return jsonb_build_object('ok', false, 'message', 'When a department is selected, the assignee must belong to that department.');
        end if;
      elsif v_role = 'lead' and v_assignee <> v_me and (v_dept is null or v_target_dept is distinct from v_dept) then
        return jsonb_build_object('ok', false, 'message', 'Dept leads can only assign club-wide tasks directly to themselves or members of their own department. Pick a target department or leave it open.');
      end if;
    end if;
  else
    return jsonb_build_object('ok', false, 'message', 'Only Board, Dept Leads, and Event Coordinators (for their event) can create tasks.');
  end if;

  v_actual_assignee := v_assignee;
  if v_assignee is not null and v_role = 'lead' and not v_is_coord and v_department is not null and v_department is distinct from v_dept then
    -- Cross-department creation by another Dept Lead: stays in triage with suggested_assignee for target Dept Lead approval.
    v_suggested := v_assignee;
    v_actual_assignee := null;
  end if;

  if v_actual_assignee is not null then
    v_claimable := false;
  elsif v_department is null then
    v_claimable := true; -- club-wide open task
  elsif v_role = 'lead' and v_dept = v_department then
    v_claimable := coalesce(p_is_claimable, true);
  else
    -- Board, other-dept Lead, or Event Coordinator tagging a specific dept without directly assigning:
    -- starts in Dept Lead triage ("Show interest" until target Dept Lead approves/assigns or opens to claim).
    v_claimable := false;
  end if;

  insert into public.tasks (
    title, description, department, assignee, suggested_assignee, buddy, is_claimable, event_id, status, priority, due_date, created_by, claimed_at
  ) values (
    v_title,
    coalesce(btrim(p_description), ''),
    v_department,
    v_actual_assignee,
    v_suggested,
    v_buddy,
    v_claimable,
    p_event_id,
    case when v_actual_assignee is null then 'open' else 'in_progress' end,
    coalesce(p_priority, 'normal'),
    p_due_date,
    v_me,
    case when v_actual_assignee is null then null else now() end
  )
  returning * into v_task;

  if v_actual_assignee is not null then
    insert into public.task_updates (task_id, author, kind, body)
    values (v_task.id, v_me, 'assigned', 'Assigned to @' || v_actual_assignee);
  elsif v_suggested is not null then
    insert into public.task_updates (task_id, author, kind, body)
    values (v_task.id, v_me, 'note', 'Suggested @' || v_suggested || ' for department lead triage approval.');
  end if;

  return jsonb_build_object('ok', true, 'message', 'Task created.', 'task', to_jsonb(v_task));
exception when check_violation then
  return jsonb_build_object('ok', false, 'message', sqlerrm);
end $$;
revoke all on function public.create_task(text, text, text, text, text, bigint, text, date, boolean) from public, anon;
grant execute on function public.create_task(text, text, text, text, text, bigint, text, date, boolean) to authenticated;

create or replace function public.update_task_details(
  p_task_id     bigint,
  p_title       text,
  p_description text default '',
  p_department  text default null,
  p_assignee    text default null,
  p_buddy       text default null,
  p_event_id    bigint default null,
  p_priority    text default 'normal',
  p_due_date    date default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me            text := public.current_github_username();
  v_role          text := public.my_task_role();
  v_dept          text := public.my_task_department();
  v_task          public.tasks%rowtype;
  v_prev_assignee   text;
  v_prev_buddy      text;
  v_prev_department text;
  v_assignee        text := nullif(lower(btrim(coalesce(p_assignee, ''))), '');
  v_buddy           text := nullif(lower(btrim(coalesce(p_buddy, ''))), '');
  v_department      text := nullif(btrim(coalesce(p_department, '')), '');
  v_title           text := btrim(coalesce(p_title, ''));
  v_target_dept     text;
  v_actual_assignee text;
  v_next_suggested  text;
  v_next_status     text;
  v_next_claimed    timestamptz;
  v_next_claimable  boolean;
  v_clear_review    boolean := false;
  v_is_coord        boolean;
begin
  if public.role_rank() < 1 or v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in required.');
  end if;

  select * into v_task from public.tasks where id = p_task_id for update;
  if v_task.id is null then
    return jsonb_build_object('ok', false, 'message', 'Task not found.');
  end if;
  if v_task.status in ('done', 'cancelled') then
    return jsonb_build_object('ok', false, 'message', 'Completed or cancelled tasks cannot be modified.');
  end if;
  if not public.can_manage_task_row(v_task) then
    return jsonb_build_object('ok', false, 'message', 'You don''t have permission to edit this task.');
  end if;

  v_is_coord := v_task.event_id is not null and public.is_event_coordinator(v_task.event_id);

  if char_length(v_title) < 3 or char_length(v_title) > 160 then
    return jsonb_build_object('ok', false, 'message', 'Title must be between 3 and 160 characters.');
  end if;

  if p_event_id is distinct from v_task.event_id and v_role <> 'board' then
    if v_role <> 'lead' and (p_event_id is null or not public.is_event_coordinator(p_event_id)) then
      return jsonb_build_object('ok', false, 'message', 'You cannot move this task to that event.');
    end if;
  end if;
  if p_event_id is not null and not exists (select 1 from public.events where id = p_event_id) then
    return jsonb_build_object('ok', false, 'message', 'Selected event does not exist.');
  end if;

  if v_assignee is not null and v_assignee is distinct from v_task.assignee and not exists (select 1 from public.task_profiles where github_username = v_assignee) then
    return jsonb_build_object('ok', false, 'message', 'Selected assignee is not in the CMS roster.');
  end if;
  if v_buddy is not null and v_buddy is distinct from v_task.buddy and not exists (select 1 from public.task_profiles where github_username = v_buddy) then
    return jsonb_build_object('ok', false, 'message', 'Selected task buddy is not in the CMS roster.');
  end if;

  -- Assignee assigned by someone else cannot change their own buddy (unless event coordinator for that event).
  if not v_is_coord and v_task.assignee = v_me and v_task.created_by <> v_me and v_buddy is distinct from v_task.buddy then
    return jsonb_build_object('ok', false, 'message', 'You cannot choose or change the task buddy on a task assigned to you by someone else.');
  end if;

  if v_assignee is not null and (v_assignee is distinct from v_task.assignee or v_department is distinct from v_task.department) then
    select department into v_target_dept from public.task_profiles where github_username = v_assignee;
    if v_department is not null then
      if v_target_dept is distinct from v_department then
        return jsonb_build_object('ok', false, 'message', 'When a department is selected, the assignee must belong to that department.');
      end if;
    elsif v_role <> 'board' and not v_is_coord and v_assignee <> v_me then
      if v_dept is null or v_target_dept is distinct from v_dept then
        return jsonb_build_object('ok', false, 'message', 'Dept leads can only assign club-wide tasks directly to themselves or members of their own department.');
      end if;
    end if;
  end if;

  v_prev_assignee := v_task.assignee;
  v_prev_buddy := v_task.buddy;
  v_prev_department := v_task.department;

  v_actual_assignee := v_assignee;
  v_next_suggested := null;
  if v_assignee is not null and v_role = 'lead' and not v_is_coord and v_department is not null and v_department is distinct from v_dept then
    if v_prev_assignee is null then
      -- Creator/non-target Dept Lead cannot approve/convert a triage task into an assignment; updates suggestion only.
      v_next_suggested := v_assignee;
      v_actual_assignee := null;
    elsif v_assignee is distinct from v_prev_assignee or v_department is distinct from v_task.department then
      return jsonb_build_object('ok', false, 'message', 'Only that department''s lead, the event coordinator, or Board can assign within that department.');
    end if;
  end if;

  if v_actual_assignee is null then
    v_next_status := 'open';
    v_next_claimed := null;
    v_next_claimable := case
      when v_prev_assignee is not null then (v_department is null)
      when v_department is distinct from v_task.department then (v_department is null)
      else v_task.is_claimable
    end;
    if v_next_suggested is null and v_prev_assignee is null and v_department is not distinct from v_task.department and not v_next_claimable then
      -- Preserve pending suggestion when Board / Target Lead / Coordinator edits metadata without choosing an assignee.
      if not (v_role = 'lead' and not v_is_coord and v_department is not null and v_department is distinct from v_dept) then
        v_next_suggested := v_task.suggested_assignee;
      end if;
    end if;
    if v_next_claimable then
      v_next_suggested := null;
    end if;
    v_clear_review := v_prev_assignee is not null;
  elsif v_prev_assignee is null or v_actual_assignee is distinct from v_prev_assignee then
    v_next_status := 'in_progress';
    v_next_claimed := now();
    v_next_claimable := false;
    v_clear_review := v_actual_assignee is distinct from v_prev_assignee;
  else
    v_next_status := v_task.status;
    v_next_claimed := v_task.claimed_at;
    v_next_claimable := false;
  end if;

  update public.tasks
  set title = v_title,
      description = coalesce(btrim(p_description), ''),
      department = v_department,
      assignee = v_actual_assignee,
      suggested_assignee = v_next_suggested,
      buddy = v_buddy,
      event_id = p_event_id,
      priority = coalesce(p_priority, 'normal'),
      due_date = p_due_date,
      status = v_next_status,
      is_claimable = v_next_claimable,
      claimed_at = v_next_claimed,
      review_note = case when v_clear_review then null else review_note end,
      review_url = case when v_clear_review then null else review_url end,
      review_submitted_at = case when v_clear_review then null else review_submitted_at end
  where id = p_task_id
  returning * into v_task;

  if v_department is distinct from v_prev_department then
    delete from public.task_interests where task_id = p_task_id and kind = 'assignee';
  end if;

  if v_buddy is not null and v_buddy is distinct from v_prev_buddy then
    delete from public.task_interests where task_id = p_task_id and kind = 'buddy';
  end if;

  if v_actual_assignee is null and v_prev_assignee is not null then
    insert into public.task_updates (task_id, author, kind, body)
    values (v_task.id, v_me, 'unassigned', 'Un-assigned @' || v_prev_assignee || ' and returned to open.');
  elsif v_actual_assignee is not null and v_actual_assignee is distinct from v_prev_assignee then
    insert into public.task_updates (task_id, author, kind, body)
    values (v_task.id, v_me, 'assigned', 'Assigned to @' || v_actual_assignee);
  end if;

  return jsonb_build_object('ok', true, 'message', 'Task updated.', 'task', to_jsonb(v_task));
exception when check_violation then
  return jsonb_build_object('ok', false, 'message', sqlerrm);
end $$;
revoke all on function public.update_task_details(bigint, text, text, text, text, text, bigint, text, date) from public, anon;
grant execute on function public.update_task_details(bigint, text, text, text, text, text, bigint, text, date) to authenticated;

create or replace function public.assign_task_buddy(
  p_task_id bigint,
  p_buddy   text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me         text := public.current_github_username();
  v_task       public.tasks%rowtype;
  v_buddy      text := nullif(lower(btrim(coalesce(p_buddy, ''))), '');
  v_is_coord   boolean;
  v_prev_buddy text;
begin
  if public.role_rank() < 1 or v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in required.');
  end if;

  select * into v_task from public.tasks where id = p_task_id for update;
  if v_task.id is null then
    return jsonb_build_object('ok', false, 'message', 'Task not found.');
  end if;
  if v_task.status in ('done', 'cancelled') then
    return jsonb_build_object('ok', false, 'message', 'Completed or cancelled tasks cannot be modified.');
  end if;
  if not public.can_manage_task_row(v_task) then
    return jsonb_build_object('ok', false, 'message', 'You don''t have permission to manage this task.');
  end if;

  v_is_coord := v_task.event_id is not null and public.is_event_coordinator(v_task.event_id);
  if not v_is_coord and v_task.assignee = v_me and v_task.created_by <> v_me and v_buddy is distinct from v_task.buddy then
    return jsonb_build_object('ok', false, 'message', 'You cannot choose or change the task buddy on a task assigned to you by someone else.');
  end if;

  if v_buddy is not null and v_buddy is distinct from v_task.buddy and not exists (select 1 from public.task_profiles where github_username = v_buddy) then
    return jsonb_build_object('ok', false, 'message', 'Selected task buddy is not in the CMS roster.');
  end if;

  v_prev_buddy := v_task.buddy;
  update public.tasks
  set buddy = v_buddy
  where id = p_task_id
  returning * into v_task;

  if v_buddy is not null and v_buddy is distinct from v_prev_buddy then
    delete from public.task_interests where task_id = p_task_id and kind = 'buddy';
  end if;

  return jsonb_build_object('ok', true, 'message', case when v_buddy is null then 'Buddy cleared.' else 'Assigned @' || v_buddy || ' as buddy.' end, 'task', to_jsonb(v_task));
end $$;
revoke all on function public.assign_task_buddy(bigint, text) from public, anon;
grant execute on function public.assign_task_buddy(bigint, text) to authenticated;

create or replace function public.toggle_task_interest(p_task_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me       text := public.current_github_username();
  v_role     text := public.my_task_role();
  v_dept     text := public.my_task_department();
  v_task     public.tasks%rowtype;
  v_deleted  int;
begin
  if public.role_rank() < 1 or v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in required.');
  end if;

  select * into v_task from public.tasks where id = p_task_id;
  if v_task.id is null then
    return jsonb_build_object('ok', false, 'message', 'Task not found.');
  end if;
  if v_task.status <> 'open' or v_task.assignee is not null or v_task.is_claimable or v_task.department is null then
    return jsonb_build_object('ok', false, 'message', 'Interest can only be toggled on open department tasks awaiting triage.');
  end if;
  if v_role <> 'member' or v_dept is null or v_task.department is distinct from v_dept then
    return jsonb_build_object('ok', false, 'message', 'Only members of that department can show interest while awaiting triage.');
  end if;

  delete from public.task_interests where task_id = p_task_id and github_username = v_me and kind = 'assignee';
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    return jsonb_build_object('ok', true, 'interested', false, 'message', 'Interest withdrawn.');
  end if;

  insert into public.task_interests (task_id, github_username, kind) values (p_task_id, v_me, 'assignee');
  return jsonb_build_object('ok', true, 'interested', true, 'message', 'Marked as interested.');
end $$;
revoke all on function public.toggle_task_interest(bigint) from public, anon;
grant execute on function public.toggle_task_interest(bigint) to authenticated;

create or replace function public.toggle_buddy_interest(p_task_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me       text := public.current_github_username();
  v_task     public.tasks%rowtype;
  v_deleted  int;
begin
  if public.role_rank() < 1 or v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in required.');
  end if;

  select * into v_task from public.tasks where id = p_task_id;
  if v_task.id is null or not public.can_view_task_row(v_task) then
    return jsonb_build_object('ok', false, 'message', 'Task not found.');
  end if;
  if v_task.status not in ('open', 'in_progress', 'in_review') then
    return jsonb_build_object('ok', false, 'message', 'Buddy interest is only available on active tasks.');
  end if;
  if v_task.buddy is not null then
    return jsonb_build_object('ok', false, 'message', 'This task already has a buddy assigned.');
  end if;
  if v_task.assignee = v_me then
    return jsonb_build_object('ok', false, 'message', 'You cannot volunteer as buddy on a task assigned to you.');
  end if;

  delete from public.task_interests where task_id = p_task_id and github_username = v_me and kind = 'buddy';
  get diagnostics v_deleted = row_count;
  if v_deleted > 0 then
    return jsonb_build_object('ok', true, 'interested', false, 'message', 'Buddy interest withdrawn.');
  end if;

  insert into public.task_interests (task_id, github_username, kind) values (p_task_id, v_me, 'buddy');
  return jsonb_build_object('ok', true, 'interested', true, 'message', 'Volunteered as buddy.');
end $$;
revoke all on function public.toggle_buddy_interest(bigint) from public, anon;
grant execute on function public.toggle_buddy_interest(bigint) to authenticated;

create or replace function public.open_task_for_claiming(p_task_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me   text := public.current_github_username();
  v_role text := public.my_task_role();
  v_dept text := public.my_task_department();
  v_task public.tasks%rowtype;
begin
  if public.role_rank() < 1 or v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in required.');
  end if;

  select * into v_task from public.tasks where id = p_task_id for update;
  if v_task.id is null then
    return jsonb_build_object('ok', false, 'message', 'Task not found.');
  end if;
  if v_task.status <> 'open' or v_task.assignee is not null then
    return jsonb_build_object('ok', false, 'message', 'Only unassigned open tasks can be opened to claim.');
  end if;
  if v_task.is_claimable then
    return jsonb_build_object('ok', true, 'message', 'Already open for claiming.', 'task', to_jsonb(v_task));
  end if;

  if not coalesce(
    (v_task.event_id is not null and public.is_event_coordinator(v_task.event_id))
    or (v_role = 'lead' and v_dept is not null and v_task.department = v_dept),
    false
  ) then
    return jsonb_build_object('ok', false, 'message', 'Only that department''s lead or the event coordinator can open this task to claim.');
  end if;

  update public.tasks set is_claimable = true where id = p_task_id returning * into v_task;
  insert into public.task_updates (task_id, author, kind, body)
  values (v_task.id, v_me, 'opened_to_claim', 'Opened for department members to claim.');

  return jsonb_build_object('ok', true, 'message', 'Task is now open for claiming.', 'task', to_jsonb(v_task));
end $$;
revoke all on function public.open_task_for_claiming(bigint) from public, anon;
grant execute on function public.open_task_for_claiming(bigint) to authenticated;

create or replace function public.claim_task(p_task_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me   text := public.current_github_username();
  v_role text := public.my_task_role();
  v_dept text := public.my_task_department();
  v_task public.tasks%rowtype;
begin
  if public.role_rank() < 1 or v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in required.');
  end if;

  update public.tasks
  set assignee = v_me,
      status = 'in_progress',
      is_claimable = false,
      claimed_at = now()
  where id = p_task_id
    and status = 'open'
    and assignee is null
    and is_claimable = true
    and (
      department is null
      or (v_dept is not null and department = v_dept)
      or (event_id is not null and public.is_event_coordinator(event_id))
    )
  returning * into v_task;

  if v_task.id is null then
    return jsonb_build_object('ok', false, 'message', 'This task could not be claimed (already claimed, awaiting lead triage, or not open to your department).');
  end if;

  insert into public.task_updates (task_id, author, kind, body)
  values (v_task.id, v_me, 'claimed', 'Claimed by @' || v_me);

  return jsonb_build_object('ok', true, 'message', 'Task claimed.', 'task', to_jsonb(v_task));
end $$;
revoke all on function public.claim_task(bigint) from public, anon;
grant execute on function public.claim_task(bigint) to authenticated;

create or replace function public.release_task(p_task_id bigint, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me   text := public.current_github_username();
  v_note text := btrim(coalesce(p_note, ''));
  v_task public.tasks%rowtype;
begin
  if public.role_rank() < 1 or v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in required.');
  end if;
  if char_length(v_note) < 3 or char_length(v_note) > 500 then
    return jsonb_build_object('ok', false, 'message', 'Add a short reason (3-500 characters) to release the task.');
  end if;

  update public.tasks
  set assignee = null,
      status = 'open',
      is_claimable = (department is null),
      claimed_at = null,
      review_note = null,
      review_url = null,
      review_submitted_at = null
  where id = p_task_id
    and status = 'in_progress'
    and assignee = v_me
  returning * into v_task;

  if v_task.id is null then
    return jsonb_build_object('ok', false, 'message', 'Only the current assignee can self-release an in-progress task.');
  end if;

  insert into public.task_updates (task_id, author, kind, body)
  values (v_task.id, v_me, 'released', v_note);

  return jsonb_build_object('ok', true, 'message', 'Task released back to open.', 'task', to_jsonb(v_task));
end $$;
revoke all on function public.release_task(bigint, text) from public, anon;
grant execute on function public.release_task(bigint, text) to authenticated;

create or replace function public.submit_task_for_review(
  p_task_id bigint,
  p_note    text,
  p_url     text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me   text := public.current_github_username();
  v_note text := btrim(coalesce(p_note, ''));
  v_url  text := nullif(btrim(coalesce(p_url, '')), '');
  v_task public.tasks%rowtype;
begin
  if public.role_rank() < 1 or v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in required.');
  end if;
  if char_length(v_note) < 3 or char_length(v_note) > 1000 then
    return jsonb_build_object('ok', false, 'message', 'Add a short summary of what you completed (3-1000 characters).');
  end if;
  if v_url is not null and (char_length(v_url) > 500 or v_url !~* '^https?://[^\s]+$') then
    return jsonb_build_object('ok', false, 'message', 'Link must start with https:// or http://.');
  end if;

  update public.tasks
  set status = 'in_review',
      review_note = v_note,
      review_url = v_url,
      review_submitted_at = now()
  where id = p_task_id
    and status = 'in_progress'
    and assignee = v_me
  returning * into v_task;

  if v_task.id is null then
    return jsonb_build_object('ok', false, 'message', 'Only the current assignee can submit an in-progress task for review.');
  end if;

  insert into public.task_updates (task_id, author, kind, body, link)
  values (v_task.id, v_me, 'submit_review', v_note, v_url);

  return jsonb_build_object('ok', true, 'message', 'Submitted for review.', 'task', to_jsonb(v_task));
end $$;
revoke all on function public.submit_task_for_review(bigint, text, text) from public, anon;
grant execute on function public.submit_task_for_review(bigint, text, text) to authenticated;

create or replace function public.review_task(
  p_task_id  bigint,
  p_decision text,
  p_note     text default ''
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me   text := public.current_github_username();
  v_note text := btrim(coalesce(p_note, ''));
  v_prev text;
  v_task public.tasks%rowtype;
begin
  if public.role_rank() < 1 or v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in required.');
  end if;

  select * into v_task from public.tasks where id = p_task_id for update;
  if v_task.id is null then
    return jsonb_build_object('ok', false, 'message', 'Task not found.');
  end if;
  if v_task.status = 'done' then
    return jsonb_build_object('ok', false, 'message', 'Completed tasks are immutable.');
  end if;
  if char_length(v_note) > 500 then
    return jsonb_build_object('ok', false, 'message', 'Keep the note under 500 characters.');
  end if;

  if p_decision = 'reopen' then
    if v_task.status <> 'cancelled' then
      return jsonb_build_object('ok', false, 'message', 'Only cancelled tasks can be reopened.');
    end if;
    if not public.can_reopen_task_row(v_task) then
      return jsonb_build_object('ok', false, 'message', 'You don''t have permission to reopen this cancelled task.');
    end if;
    insert into public.task_updates (task_id, author, kind, body)
    values (v_task.id, v_me, 'reopened', case when v_note <> '' then v_note else 'Task reopened.' end);
    update public.tasks
    set status = 'open',
        assignee = null,
        is_claimable = (department is null),
        claimed_at = null,
        completed_at = null,
        completed_by = null,
        review_note = null,
        review_url = null,
        review_submitted_at = null
    where id = p_task_id
    returning * into v_task;
    return jsonb_build_object('ok', true, 'message', 'Task reopened.', 'task', to_jsonb(v_task));
  end if;

  if v_task.status = 'cancelled' then
    return jsonb_build_object('ok', false, 'message', 'Cancelled tasks cannot be changed unless reopened.');
  end if;
  if not public.can_manage_task_row(v_task) then
    return jsonb_build_object('ok', false, 'message', 'You don''t have permission to review or change this task.');
  end if;

  v_prev := v_task.assignee;

  if p_decision = 'approve' then
    if v_task.status not in ('in_review', 'in_progress') then
      return jsonb_build_object('ok', false, 'message', 'Only an assigned or in-review task can be approved and closed.');
    end if;
    insert into public.task_updates (task_id, author, kind, body)
    values (v_task.id, v_me, 'closed', case when v_note <> '' then v_note else 'Approved and closed.' end);
    update public.tasks
    set status = 'done', completed_at = now(), completed_by = v_me
    where id = p_task_id
    returning * into v_task;
    return jsonb_build_object('ok', true, 'message', 'Task approved and closed.', 'task', to_jsonb(v_task));

  elsif p_decision = 'request_changes' then
    if v_task.status <> 'in_review' then
      return jsonb_build_object('ok', false, 'message', 'Only a task in review can be sent back for changes.');
    end if;
    if char_length(v_note) < 3 then
      return jsonb_build_object('ok', false, 'message', 'Add a short note explaining what needs changing.');
    end if;
    update public.tasks
    set status = 'in_progress'
    where id = p_task_id
    returning * into v_task;
    insert into public.task_updates (task_id, author, kind, body)
    values (v_task.id, v_me, 'changes_requested', v_note);
    return jsonb_build_object('ok', true, 'message', 'Sent back for changes.', 'task', to_jsonb(v_task));

  elsif p_decision = 'unassign' then
    if v_task.status not in ('in_progress', 'in_review') then
      return jsonb_build_object('ok', false, 'message', 'Only an assigned or in-review task can be un-assigned.');
    end if;
    update public.tasks
    set status = 'open',
        assignee = null,
        is_claimable = (department is null),
        claimed_at = null,
        review_note = null,
        review_url = null,
        review_submitted_at = null
    where id = p_task_id
    returning * into v_task;
    insert into public.task_updates (task_id, author, kind, body)
    values (
      v_task.id, v_me, 'unassigned',
      case when v_note <> '' then 'Un-assigned @' || coalesce(v_prev, 'unknown') || ': ' || v_note
           else 'Un-assigned @' || coalesce(v_prev, 'unknown') || ' and returned to open.' end
    );
    return jsonb_build_object('ok', true, 'message', 'Task un-assigned and returned to open.', 'task', to_jsonb(v_task));

  elsif p_decision = 'cancel' then
    insert into public.task_updates (task_id, author, kind, body)
    values (v_task.id, v_me, 'cancelled', case when v_note <> '' then v_note else 'Task cancelled.' end);
    update public.tasks
    set status = 'cancelled', is_claimable = false, completed_at = now(), completed_by = v_me
    where id = p_task_id
    returning * into v_task;
    return jsonb_build_object('ok', true, 'message', 'Task cancelled.', 'task', to_jsonb(v_task));

  else
    return jsonb_build_object('ok', false, 'message', 'Unknown review action.');
  end if;
end $$;
revoke all on function public.review_task(bigint, text, text) from public, anon;
grant execute on function public.review_task(bigint, text, text) to authenticated;

create or replace function public.add_task_note(
  p_task_id bigint,
  p_body    text,
  p_link    text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me   text := public.current_github_username();
  v_body text := btrim(coalesce(p_body, ''));
  v_link text := nullif(btrim(coalesce(p_link, '')), '');
  v_task public.tasks%rowtype;
  v_kind text;
  v_upd  public.task_updates%rowtype;
begin
  if public.role_rank() < 1 or v_me is null then
    return jsonb_build_object('ok', false, 'message', 'Sign in required.');
  end if;
  if char_length(v_body) < 1 or char_length(v_body) > 500 then
    return jsonb_build_object('ok', false, 'message', 'Keep notes short (1-500 characters).');
  end if;
  if v_link is not null and (char_length(v_link) > 500 or v_link !~* '^https?://[^\s]+$') then
    return jsonb_build_object('ok', false, 'message', 'Link must start with https:// or http://.');
  end if;

  select * into v_task from public.tasks where id = p_task_id;
  if v_task.id is null then
    return jsonb_build_object('ok', false, 'message', 'Task not found.');
  end if;
  if v_task.status in ('done', 'cancelled') then
    return jsonb_build_object('ok', false, 'message', 'Completed or cancelled tasks cannot receive notes.');
  end if;
  if not coalesce(
    v_task.assignee = v_me
    or v_task.buddy = v_me
    or public.can_manage_task_row(v_task),
    false
  ) then
    return jsonb_build_object('ok', false, 'message', 'You cannot comment on this task.');
  end if;

  v_kind := case when v_task.buddy = v_me and v_task.assignee is distinct from v_me then 'followup' else 'note' end;
  insert into public.task_updates (task_id, author, kind, body, link)
  values (p_task_id, v_me, v_kind, v_body, v_link)
  returning * into v_upd;

  return jsonb_build_object('ok', true, 'message', 'Added.', 'update', to_jsonb(v_upd));
end $$;
revoke all on function public.add_task_note(bigint, text, text) from public, anon;
grant execute on function public.add_task_note(bigint, text, text) to authenticated;

-- ============================================================ 7. RLS & privileges
alter table public.task_profiles      enable row level security;
alter table public.event_coordinators enable row level security;
alter table public.tasks              enable row level security;
alter table public.task_interests     enable row level security;
alter table public.task_updates       enable row level security;

revoke all on public.task_profiles      from public, anon;
revoke all on public.event_coordinators from public, anon;
revoke all on public.tasks              from public, anon;
revoke all on public.task_interests     from public, anon;
revoke all on public.task_updates       from public, anon;

revoke truncate, references, trigger on public.task_profiles      from anon, authenticated;
revoke update, truncate, references, trigger on public.event_coordinators from anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.tasks          from anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.task_interests from anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.task_updates   from anon, authenticated;

grant select, insert, update, delete on public.task_profiles      to authenticated;
grant select, insert, delete         on public.event_coordinators to authenticated;
grant select                         on public.tasks              to authenticated;
grant select                         on public.task_interests     to authenticated;
grant select                         on public.task_updates       to authenticated;

-- task_profiles policies (read by all CMS users; managed ONLY by CMS admin/owner)
drop policy if exists task_profiles_read   on public.task_profiles;
drop policy if exists task_profiles_insert on public.task_profiles;
drop policy if exists task_profiles_update on public.task_profiles;
drop policy if exists task_profiles_delete on public.task_profiles;
create policy task_profiles_read   on public.task_profiles for select to authenticated using (public.role_rank() >= 1);
create policy task_profiles_insert on public.task_profiles for insert to authenticated with check (public.role_rank() >= 3);
create policy task_profiles_update on public.task_profiles for update to authenticated using (public.role_rank() >= 3) with check (public.role_rank() >= 3);
create policy task_profiles_delete on public.task_profiles for delete to authenticated using (public.role_rank() >= 4);

-- event_coordinators policies (read by all CMS users; existing events edited ONLY by CMS admin/owner;
-- new event creation for creator uses create_event_with_coordinators RPC)
drop policy if exists event_coordinators_read   on public.event_coordinators;
drop policy if exists event_coordinators_insert on public.event_coordinators;
drop policy if exists event_coordinators_delete on public.event_coordinators;
create policy event_coordinators_read   on public.event_coordinators for select to authenticated using (public.role_rank() >= 1);
create policy event_coordinators_insert on public.event_coordinators for insert to authenticated with check (public.role_rank() >= 3);
create policy event_coordinators_delete on public.event_coordinators for delete to authenticated using (public.role_rank() >= 3);

-- tasks policies (read via RLS; all writes go through validated atomic RPCs)
drop policy if exists tasks_read on public.tasks;
create policy tasks_read on public.tasks
  for select to authenticated
  using (
    public.role_rank() >= 1
    and (
      public.my_task_role() in ('board', 'lead')
      or (event_id is not null and public.is_event_coordinator(event_id))
      or buddy = public.current_github_username()
      or (
        status in ('done', 'cancelled')
        and (
          assignee = public.current_github_username()
          or public.current_github_username() = any(ever_assignees)
        )
      )
      or (
        status in ('open', 'in_progress', 'in_review')
        and (
          assignee = public.current_github_username()
          or (
            assignee is null
            and (
              department is null
              or (public.my_task_department() is not null and department = public.my_task_department())
            )
          )
        )
      )
    )
  );

-- task_interests policies (members see own interest; board, leads, and coordinators see all interested names)
drop policy if exists task_interests_read on public.task_interests;
create policy task_interests_read on public.task_interests
  for select to authenticated
  using (
    public.role_rank() >= 1
    and exists (select 1 from public.tasks t where t.id = task_id)
    and (
      github_username = public.current_github_username()
      or public.my_task_role() in ('board', 'lead')
      or exists (
        select 1 from public.tasks t2
        where t2.id = task_id
          and t2.event_id is not null
          and public.is_event_coordinator(t2.event_id)
      )
    )
  );

-- task_updates policies (one-way lookup into tasks; strictly acyclic)
drop policy if exists task_updates_read on public.task_updates;
create policy task_updates_read on public.task_updates
  for select to authenticated
  using (
    public.role_rank() >= 1
    and exists (select 1 from public.tasks t where t.id = task_id)
  );

-- ============================================================ 8. audit triggers (migration 0022 invariant)
drop trigger if exists t_audit on public.task_profiles;
create trigger t_audit after insert or update or delete on public.task_profiles
  for each row execute function public.audit_row_change();

drop trigger if exists t_audit on public.event_coordinators;
create trigger t_audit after insert or update or delete on public.event_coordinators
  for each row execute function public.audit_row_change();

drop trigger if exists t_audit on public.tasks;
create trigger t_audit after insert or update or delete on public.tasks
  for each row execute function public.audit_row_change();

drop trigger if exists t_audit on public.task_interests;
create trigger t_audit after insert or update or delete on public.task_interests
  for each row execute function public.audit_row_change();

drop trigger if exists t_audit on public.task_updates;
create trigger t_audit after insert or update or delete on public.task_updates
  for each row execute function public.audit_row_change();

-- Notify PostgREST (local Docker or hosted Supabase) to pick up new/updated RPC signatures immediately.
notify pgrst, 'reload schema';

-- 0023: Task Manager (club operations), task roster, and event coordinators.
-- Strictly separates club roles (task_profiles: board / lead / member + department, used ONLY inside /tasks)
-- from CMS roles (admins.role: member / creator / admin / owner, used everywhere else including /tasks/team
-- and assigning event coordinators on /events/[id]).
-- Additive; safe to run more than once.

-- ============================================================ 1. task_profiles
create table if not exists public.task_profiles (
  github_username text primary key references public.admins(github_username) on delete cascade check (github_username = lower(github_username)),
  display_name    text not null default '' check (char_length(display_name) <= 80),
  task_role       text not null default 'member' check (task_role in ('member', 'lead', 'board')),
  department      text check (department is null or department in (
    'Web Development',
    'Agentic AI',
    'Cloud DevOps & Security',
    'Operations',
    'Finance',
    'Creative & Communications'
  )),
  updated_by      text,
  updated_at      timestamptz not null default now(),
  constraint task_profiles_lead_needs_dept check (task_role <> 'lead' or department is not null)
);

-- Keep updated_at and updated_by stamped by the database.
create or replace function public.task_profiles_stamp() returns trigger
language plpgsql security definer set search_path = public, auth as $$
begin
  if auth.uid() is not null then
    new.updated_by := public.current_github_username();
  end if;
  new.updated_at := now();
  new.github_username := lower(new.github_username);
  new.display_name := btrim(coalesce(new.display_name, ''));
  if new.task_role = 'board' then
    new.department := null;
  end if;
  return new;
end $$;
revoke all on function public.task_profiles_stamp() from public, anon, authenticated;

drop trigger if exists t_task_profiles_stamp on public.task_profiles;
create trigger t_task_profiles_stamp
  before insert or update on public.task_profiles
  for each row execute function public.task_profiles_stamp();

-- Automatically create a default task_profile whenever a new CMS user is added to admins
-- (keeps /admins and 0021 completely untouched).
create or replace function public.sync_admin_to_task_profile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.task_profiles (github_username, task_role, updated_by)
  values (lower(new.github_username), 'member', 'system')
  on conflict (github_username) do nothing;
  return new;
end $$;
revoke all on function public.sync_admin_to_task_profile() from public, anon, authenticated;

drop trigger if exists t_admins_sync_task_profile on public.admins;
create trigger t_admins_sync_task_profile
  after insert on public.admins
  for each row execute function public.sync_admin_to_task_profile();

-- Backfill existing admins; seed known board users as 'board' (role-based after seed, never hardcoded in logic).
insert into public.task_profiles (github_username, task_role, updated_by)
select
  a.github_username,
  case when a.github_username in ('sharann-del', 'dhritivaz', 'haise-727') then 'board' else 'member' end,
  'migration-0023'
from public.admins a
on conflict (github_username) do nothing;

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
language plpgsql security definer set search_path = public, auth as $$
begin
  perform pg_advisory_xact_lock(hashtext('event_coordinators:' || new.event_id::text));
  if (select count(*) from public.event_coordinators where event_id = new.event_id) >= 2 then
    raise exception 'An event can have at most 2 coordinators.' using errcode = '23514';
  end if;
  new.github_username := lower(new.github_username);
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
  buddy               text check (buddy is null or buddy = lower(buddy)),
  ever_assignees      text[] not null default '{}',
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
    or (status in ('in_progress', 'in_review', 'done') and assignee is not null)
    or status = 'cancelled'
  )
);

create index if not exists tasks_status_dept_idx on public.tasks (status, department);
create index if not exists tasks_assignee_status_idx on public.tasks (assignee, status);
create index if not exists tasks_buddy_status_idx on public.tasks (buddy, status);
create index if not exists tasks_event_status_idx on public.tasks (event_id, status);
create index if not exists tasks_active_due_idx on public.tasks (due_date) where status in ('open', 'in_progress', 'in_review');
create index if not exists tasks_ever_assignees_gin_idx on public.tasks using gin (ever_assignees);

-- Immutability + append-only ever_assignees + immutable created_by.
create or replace function public.guard_tasks_mutation() returns trigger
language plpgsql security definer set search_path = public as $$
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
    else
      new.ever_assignees := '{}';
    end if;
    if new.buddy is not null then
      new.buddy := lower(btrim(new.buddy));
    end if;
    new.created_by := lower(btrim(new.created_by));
    return new;
  end if;

  -- UPDATE
  if old.status in ('done', 'cancelled') then
    raise exception 'Completed or cancelled tasks are immutable and cannot be modified.' using errcode = '23514';
  end if;

  new.created_by := old.created_by;
  new.created_at := old.created_at;
  if new.assignee is not null then
    new.assignee := lower(btrim(new.assignee));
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

-- ============================================================ 4. task_updates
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
    'closed',
    'cancelled'
  )),
  body       text not null default '' check (char_length(body) <= 1000),
  link       text check (link is null or (char_length(link) <= 500 and link ~* '^https?://[^\s]+$')),
  created_at timestamptz not null default now()
);

create index if not exists task_updates_task_idx on public.task_updates (task_id, id);

create or replace function public.guard_task_updates_insert() returns trigger
language plpgsql security definer set search_path = public, auth as $$
declare
  v_status text;
begin
  select status into v_status from public.tasks where id = new.task_id;
  if v_status is null then
    raise exception 'Task not found.' using errcode = '23503';
  end if;
  if v_status in ('done', 'cancelled') then
    raise exception 'Completed or cancelled tasks are immutable; no new updates allowed.' using errcode = '23514';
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
create or replace function public.my_task_role() returns text
language sql stable security definer set search_path = public, auth as $$
  select case
    when public.role_rank() < 1 then null
    else coalesce(
      (select tp.task_role from public.task_profiles tp where tp.github_username = public.current_github_username()),
      'member'
    )
  end
$$;
revoke all on function public.my_task_role() from public, anon;
grant execute on function public.my_task_role() to authenticated;

create or replace function public.my_task_department() returns text
language sql stable security definer set search_path = public, auth as $$
  select case
    when public.role_rank() < 1 then null
    else (select tp.department from public.task_profiles tp where tp.github_username = public.current_github_username())
  end
$$;
revoke all on function public.my_task_department() from public, anon;
grant execute on function public.my_task_department() to authenticated;

create or replace function public.is_event_coordinator(p_event_id bigint) returns boolean
language sql stable security definer set search_path = public, auth as $$
  select public.role_rank() >= 1
    and p_event_id is not null
    and exists (
      select 1 from public.event_coordinators ec
      where ec.event_id = p_event_id
        and ec.github_username = public.current_github_username()
    )
$$;
revoke all on function public.is_event_coordinator(bigint) from public, anon;
grant execute on function public.is_event_coordinator(bigint) to authenticated;

create or replace function public.can_manage_task_row(p_task public.tasks) returns boolean
language sql stable security definer set search_path = public, auth as $$
  select public.role_rank() >= 1
    and p_task.status in ('open', 'in_progress', 'in_review')
    -- Nobody can review, close, un-assign, cancel, or edit a task assigned to them by someone else
    -- (prevents coordinators, dept leads, or board members from self-approving their own assigned work).
    and (
      p_task.assignee is distinct from public.current_github_username()
      or p_task.created_by = public.current_github_username()
    )
    and (
      public.my_task_role() = 'board'
      or (p_task.event_id is not null and public.is_event_coordinator(p_task.event_id))
      or (
        public.my_task_role() = 'lead'
        and (
          p_task.created_by = public.current_github_username()
          or (public.my_task_department() is not null and p_task.department = public.my_task_department())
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
$$;
revoke all on function public.can_manage_task_row(public.tasks) from public, anon;
grant execute on function public.can_manage_task_row(public.tasks) to authenticated;

create or replace function public.event_task_count(p_event_id bigint) returns int
language sql stable security definer set search_path = public, auth as $$
  select case
    when public.role_rank() < 2 then 0
    else (select count(*)::int from public.tasks where event_id = p_event_id)
  end
$$;
revoke all on function public.event_task_count(bigint) from public, anon;
grant execute on function public.event_task_count(bigint) to authenticated;

-- ============================================================ 6. atomic RPCs
create or replace function public.create_task(
  p_title       text,
  p_description text default '',
  p_department  text default null,
  p_assignee    text default null,
  p_buddy       text default null,
  p_event_id    bigint default null,
  p_priority    text default 'normal',
  p_due_date    date default null
) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare
  v_me          text := public.current_github_username();
  v_role        text := public.my_task_role();
  v_dept        text := public.my_task_department();
  v_is_coord    boolean := p_event_id is not null and public.is_event_coordinator(p_event_id);
  v_assignee    text := nullif(lower(btrim(coalesce(p_assignee, ''))), '');
  v_buddy       text := nullif(lower(btrim(coalesce(p_buddy, ''))), '');
  v_department  text := nullif(btrim(coalesce(p_department, '')), '');
  v_title       text := btrim(coalesce(p_title, ''));
  v_target_dept text;
  v_task        public.tasks%rowtype;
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

  if v_role = 'board' or v_is_coord then
    null;
  elsif v_role = 'lead' then
    if v_assignee is not null and v_assignee <> v_me then
      select department into v_target_dept from public.task_profiles where github_username = v_assignee;
      if v_dept is null or v_target_dept is distinct from v_dept then
        return jsonb_build_object('ok', false, 'message', 'Dept leads can only assign tasks directly to themselves or members of their own department. Leave it open for another department to claim.');
      end if;
    end if;
  else
    return jsonb_build_object('ok', false, 'message', 'Only Board, Dept Leads, and Event Coordinators (for their event) can create tasks.');
  end if;

  insert into public.tasks (
    title, description, department, assignee, buddy, event_id, status, priority, due_date, created_by, claimed_at
  ) values (
    v_title,
    coalesce(btrim(p_description), ''),
    v_department,
    v_assignee,
    v_buddy,
    p_event_id,
    case when v_assignee is null then 'open' else 'in_progress' end,
    coalesce(p_priority, 'normal'),
    p_due_date,
    v_me,
    case when v_assignee is null then null else now() end
  )
  returning * into v_task;

  if v_assignee is not null then
    insert into public.task_updates (task_id, author, kind, body)
    values (v_task.id, v_me, 'assigned', 'Assigned to @' || v_assignee);
  end if;

  return jsonb_build_object('ok', true, 'message', 'Task created.', 'task', to_jsonb(v_task));
exception when check_violation then
  return jsonb_build_object('ok', false, 'message', sqlerrm);
end $$;
revoke all on function public.create_task(text, text, text, text, text, bigint, text, date) from public, anon;
grant execute on function public.create_task(text, text, text, text, text, bigint, text, date) to authenticated;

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
language plpgsql security definer set search_path = public, auth as $$
declare
  v_me            text := public.current_github_username();
  v_role          text := public.my_task_role();
  v_dept          text := public.my_task_department();
  v_task          public.tasks%rowtype;
  v_prev_assignee text;
  v_assignee      text := nullif(lower(btrim(coalesce(p_assignee, ''))), '');
  v_buddy         text := nullif(lower(btrim(coalesce(p_buddy, ''))), '');
  v_department    text := nullif(btrim(coalesce(p_department, '')), '');
  v_title         text := btrim(coalesce(p_title, ''));
  v_target_dept   text;
  v_next_status   text;
  v_next_claimed  timestamptz;
  v_clear_review  boolean := false;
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

  if char_length(v_title) < 3 or char_length(v_title) > 160 then
    return jsonb_build_object('ok', false, 'message', 'Title must be between 3 and 160 characters.');
  end if;

  -- Prevent a non-board coordinator/member from moving a task to an event they don't coordinate.
  if p_event_id is distinct from v_task.event_id and v_role <> 'board' then
    if v_role = 'member' or (p_event_id is not null and not public.is_event_coordinator(p_event_id)) then
      return jsonb_build_object('ok', false, 'message', 'You cannot move this task to that event.');
    end if;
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

  -- Anyone assigned a task by someone else cannot pick or change their own task buddy.
  if v_task.assignee = v_me and v_task.created_by <> v_me and v_buddy is distinct from v_task.buddy then
    return jsonb_build_object('ok', false, 'message', 'You cannot choose or change the task buddy on a task assigned to you by someone else.');
  end if;

  if v_assignee is not null and v_assignee is distinct from v_task.assignee then
    if v_role <> 'board' and not (v_task.event_id is not null and public.is_event_coordinator(v_task.event_id)) then
      if v_assignee <> v_me then
        select department into v_target_dept from public.task_profiles where github_username = v_assignee;
        if v_dept is null or v_target_dept is distinct from v_dept then
          return jsonb_build_object('ok', false, 'message', 'Dept leads can only assign tasks directly to themselves or members of their own department.');
        end if;
      end if;
    end if;
  end if;

  v_prev_assignee := v_task.assignee;
  if v_assignee is null then
    v_next_status := 'open';
    v_next_claimed := null;
    v_clear_review := v_prev_assignee is not null;
  elsif v_prev_assignee is null or v_assignee is distinct from v_prev_assignee then
    v_next_status := 'in_progress';
    v_next_claimed := now();
    v_clear_review := v_assignee is distinct from v_prev_assignee;
  else
    v_next_status := v_task.status;
    v_next_claimed := v_task.claimed_at;
  end if;

  update public.tasks
  set title = v_title,
      description = coalesce(btrim(p_description), ''),
      department = v_department,
      assignee = v_assignee,
      buddy = v_buddy,
      event_id = p_event_id,
      priority = coalesce(p_priority, 'normal'),
      due_date = p_due_date,
      status = v_next_status,
      claimed_at = v_next_claimed,
      review_note = case when v_clear_review then null else review_note end,
      review_url = case when v_clear_review then null else review_url end,
      review_submitted_at = case when v_clear_review then null else review_submitted_at end
  where id = p_task_id
  returning * into v_task;

  if v_assignee is null and v_prev_assignee is not null then
    insert into public.task_updates (task_id, author, kind, body)
    values (v_task.id, v_me, 'unassigned', 'Un-assigned @' || v_prev_assignee || ' and returned to open.');
  elsif v_assignee is not null and v_assignee is distinct from v_prev_assignee then
    insert into public.task_updates (task_id, author, kind, body)
    values (v_task.id, v_me, 'assigned', 'Assigned to @' || v_assignee);
  end if;

  return jsonb_build_object('ok', true, 'message', 'Task updated.', 'task', to_jsonb(v_task));
exception when check_violation then
  return jsonb_build_object('ok', false, 'message', sqlerrm);
end $$;
revoke all on function public.update_task_details(bigint, text, text, text, text, text, bigint, text, date) from public, anon;
grant execute on function public.update_task_details(bigint, text, text, text, text, text, bigint, text, date) to authenticated;

create or replace function public.claim_task(p_task_id bigint) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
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
      claimed_at = now()
  where id = p_task_id
    and status = 'open'
    and assignee is null
    and (
      v_role in ('board', 'lead')
      or department is null
      or (v_dept is not null and department = v_dept)
      or (event_id is not null and public.is_event_coordinator(event_id))
    )
  returning * into v_task;

  if v_task.id is null then
    return jsonb_build_object('ok', false, 'message', 'This task could not be claimed (already claimed or not open to your department).');
  end if;

  insert into public.task_updates (task_id, author, kind, body)
  values (v_task.id, v_me, 'claimed', 'Claimed by @' || v_me);

  return jsonb_build_object('ok', true, 'message', 'Task claimed.', 'task', to_jsonb(v_task));
end $$;
revoke all on function public.claim_task(bigint) from public, anon;
grant execute on function public.claim_task(bigint) to authenticated;

create or replace function public.release_task(p_task_id bigint, p_note text) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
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
language plpgsql security definer set search_path = public, auth as $$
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
language plpgsql security definer set search_path = public, auth as $$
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
  if v_task.status in ('done', 'cancelled') then
    return jsonb_build_object('ok', false, 'message', 'Completed or cancelled tasks are immutable.');
  end if;
  if not public.can_manage_task_row(v_task) then
    return jsonb_build_object('ok', false, 'message', 'You don''t have permission to review or change this task.');
  end if;
  if char_length(v_note) > 500 then
    return jsonb_build_object('ok', false, 'message', 'Keep the note under 500 characters.');
  end if;

  v_prev := v_task.assignee;

  if p_decision = 'approve' then
    if v_task.status not in ('in_review', 'in_progress') then
      return jsonb_build_object('ok', false, 'message', 'Only an assigned or in-review task can be approved and closed.');
    end if;
    -- Insert the closing entry BEFORE flipping status to 'done', so the immutability trigger remains strict.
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
    set status = 'open', assignee = null, claimed_at = null, review_note = null, review_url = null, review_submitted_at = null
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
    -- Insert the cancellation entry BEFORE flipping status to 'cancelled', so the immutability trigger remains strict.
    insert into public.task_updates (task_id, author, kind, body)
    values (v_task.id, v_me, 'cancelled', case when v_note <> '' then v_note else 'Task cancelled.' end);
    update public.tasks
    set status = 'cancelled', completed_at = now(), completed_by = v_me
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
language plpgsql security definer set search_path = public, auth as $$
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
    return jsonb_build_object('ok', false, 'message', 'Completed or cancelled tasks are immutable.');
  end if;
  if not (
    v_task.assignee = v_me
    or v_task.buddy = v_me
    or public.can_manage_task_row(v_task)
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
alter table public.task_updates       enable row level security;

revoke all on public.task_profiles      from public, anon;
revoke all on public.event_coordinators from public, anon;
revoke all on public.tasks              from public, anon;
revoke all on public.task_updates       from public, anon;

revoke truncate, references, trigger on public.task_profiles      from anon, authenticated;
revoke truncate, references, trigger on public.event_coordinators from anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.tasks        from anon, authenticated;
revoke insert, update, delete, truncate, references, trigger on public.task_updates from anon, authenticated;

grant select, insert, update, delete on public.task_profiles      to authenticated;
grant select, insert, delete         on public.event_coordinators to authenticated;
grant select                         on public.tasks              to authenticated;
grant select                         on public.task_updates       to authenticated;

-- task_profiles policies (read by all CMS users for pickers; managed ONLY by CMS admin/owner)
drop policy if exists task_profiles_read   on public.task_profiles;
drop policy if exists task_profiles_insert on public.task_profiles;
drop policy if exists task_profiles_update on public.task_profiles;
drop policy if exists task_profiles_delete on public.task_profiles;
create policy task_profiles_read   on public.task_profiles for select to authenticated using (public.role_rank() >= 1);
create policy task_profiles_insert on public.task_profiles for insert to authenticated with check (public.role_rank() >= 3);
create policy task_profiles_update on public.task_profiles for update to authenticated using (public.role_rank() >= 3) with check (public.role_rank() >= 3);
create policy task_profiles_delete on public.task_profiles for delete to authenticated using (public.role_rank() >= 4);

-- event_coordinators policies (read by all CMS users; managed ONLY by CMS admin/owner)
drop policy if exists event_coordinators_read   on public.event_coordinators;
drop policy if exists event_coordinators_insert on public.event_coordinators;
drop policy if exists event_coordinators_delete on public.event_coordinators;
create policy event_coordinators_read   on public.event_coordinators for select to authenticated using (public.role_rank() >= 1);
create policy event_coordinators_insert on public.event_coordinators for insert to authenticated with check (public.role_rank() >= 3);
create policy event_coordinators_delete on public.event_coordinators for delete to authenticated using (public.role_rank() >= 3);

-- tasks policies (read via RLS; all writes go through validated atomic RPCs above)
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

drop trigger if exists t_audit on public.task_updates;
create trigger t_audit after insert or update or delete on public.task_updates
  for each row execute function public.audit_row_change();

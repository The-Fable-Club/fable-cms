-- 0024: Mass Task Import (`import_tasks_batch`), duplicate-conflict lock on cancelled task reopening,
-- and parity fix for Event Coordinator Dept Leads creating club-wide tasks.
-- Safe to run more than once (idempotent).

-- ============================================================ 1. Title normalization & active-title index
create or replace function public.normalize_task_title(p_title text) returns text
language sql immutable set search_path = '' as $$
  select pg_catalog.btrim(
    pg_catalog.regexp_replace(
      pg_catalog.replace(coalesce(p_title, ''), pg_catalog.chr(160), ' '),
      '\s+',
      ' ',
      'g'
    )
  )
$$;
revoke all on function public.normalize_task_title(text) from public, anon;
grant execute on function public.normalize_task_title(text) to authenticated;

create index if not exists tasks_active_norm_title_idx
  on public.tasks (pg_catalog.lower(public.normalize_task_title(title)))
  where status <> 'cancelled';

-- ============================================================ 2. Reopen permission & conflict guards
create or replace function public.has_reopen_permission(p_task public.tasks) returns boolean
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
revoke all on function public.has_reopen_permission(public.tasks) from public, anon, authenticated;

-- Internal only: never grant to authenticated so fabricated rows cannot probe hidden tasks.
create or replace function public.reopen_conflict_task_id(p_task public.tasks) returns bigint
language sql stable security definer set search_path = '' as $$
  select t2.id
  from public.tasks t2
  where t2.id <> p_task.id
    and t2.status <> 'cancelled'
    and pg_catalog.lower(public.normalize_task_title(t2.title)) = pg_catalog.lower(public.normalize_task_title(p_task.title))
    and t2.due_date is not distinct from p_task.due_date
    and t2.department is not distinct from p_task.department
    and t2.event_id is not distinct from p_task.event_id
    and (
      p_task.assignee is null
      or coalesce(t2.assignee, t2.suggested_assignee) is null
      or coalesce(t2.assignee, t2.suggested_assignee) is not distinct from p_task.assignee
      or p_task.assignee = any(t2.ever_assignees)
    )
  order by t2.id asc
  limit 1
$$;
revoke all on function public.reopen_conflict_task_id(public.tasks) from public, anon, authenticated;

create or replace function public.can_reopen_task_row(p_task public.tasks) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    public.has_reopen_permission(p_task)
    and public.reopen_conflict_task_id(p_task) is null,
    false
  )
$$;
revoke all on function public.can_reopen_task_row(public.tasks) from public, anon;
grant execute on function public.can_reopen_task_row(public.tasks) to authenticated;

create or replace function public.get_reopen_conflict_task_id(p_task_id bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_task          public.tasks%rowtype;
  v_conflict_id   bigint;
  v_conflict_task public.tasks%rowtype;
begin
  if public.role_rank() < 1 or public.current_github_username() is null then
    return pg_catalog.jsonb_build_object('conflict', false, 'visible_id', null);
  end if;

  select * into v_task from public.tasks where id = p_task_id;
  if v_task.id is null or not public.can_view_task_row(v_task) or v_task.status <> 'cancelled' then
    return pg_catalog.jsonb_build_object('conflict', false, 'visible_id', null);
  end if;

  if not public.has_reopen_permission(v_task) then
    return pg_catalog.jsonb_build_object('conflict', false, 'visible_id', null);
  end if;

  v_conflict_id := public.reopen_conflict_task_id(v_task);
  if v_conflict_id is null then
    return pg_catalog.jsonb_build_object('conflict', false, 'visible_id', null);
  end if;

  select * into v_conflict_task from public.tasks where id = v_conflict_id;
  return pg_catalog.jsonb_build_object(
    'conflict', true,
    'visible_id', case when v_conflict_task.id is not null and public.can_view_task_row(v_conflict_task) then v_conflict_id else null end
  );
end $$;
revoke all on function public.get_reopen_conflict_task_id(bigint) from public, anon;
grant execute on function public.get_reopen_conflict_task_id(bigint) to authenticated;

-- ============================================================ 3. Updated create_task & review_task
-- Fixes `not v_is_coord` parity for Dept Leads who are also Event Coordinators, rejects 'Board',
-- and serializes with the shared tasks_dedupe_lock advisory lock.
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
  v_me                text := public.current_github_username();
  v_role              text := public.my_task_role();
  v_dept              text := public.my_task_department();
  v_is_coord          boolean := p_event_id is not null and public.is_event_coordinator(p_event_id);
  v_assignee          text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_assignee, ''))), '');
  v_buddy             text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_buddy, ''))), '');
  v_department        text := nullif(pg_catalog.btrim(coalesce(p_department, '')), '');
  v_title             text := public.normalize_task_title(p_title);
  v_priority          text := coalesce(nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_priority, ''))), ''), 'normal');
  v_target_dept       text;
  v_actual_assignee   text;
  v_suggested         text := null;
  v_claimable         boolean;
  v_task              public.tasks%rowtype;
begin
  if public.role_rank() < 1 or v_me is null then
    return pg_catalog.jsonb_build_object('ok', false, 'message', 'Sign in required.');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('tasks_dedupe_lock'));

  if pg_catalog.char_length(v_title) < 3 or pg_catalog.char_length(v_title) > 160 then
    return pg_catalog.jsonb_build_object('ok', false, 'message', 'Title must be between 3 and 160 characters.');
  end if;

  if v_department = 'Board' then
    return pg_catalog.jsonb_build_object('ok', false, 'message', 'Board is a CMS division, not a task department. Pick one of the 6 departments or Club-wide.');
  end if;

  if v_priority not in ('low', 'normal', 'high', 'urgent') then
    return pg_catalog.jsonb_build_object('ok', false, 'message', 'Priority must be low, normal, high, or urgent.');
  end if;

  if p_event_id is not null and not exists (select 1 from public.events where id = p_event_id) then
    return pg_catalog.jsonb_build_object('ok', false, 'message', 'Selected event does not exist.');
  end if;

  if v_assignee is not null and not exists (select 1 from public.task_profiles where github_username = v_assignee) then
    return pg_catalog.jsonb_build_object('ok', false, 'message', 'Selected assignee is not in the CMS roster.');
  end if;

  if v_buddy is not null and not exists (select 1 from public.task_profiles where github_username = v_buddy) then
    return pg_catalog.jsonb_build_object('ok', false, 'message', 'Selected task buddy is not in the CMS roster.');
  end if;

  if v_role = 'board' or v_is_coord or v_role = 'lead' then
    if v_assignee is not null then
      select department into v_target_dept from public.task_profiles where github_username = v_assignee;
      if v_department is not null then
        if v_target_dept is distinct from v_department then
          return pg_catalog.jsonb_build_object('ok', false, 'message', 'When a department is selected, the assignee must belong to that department.');
        end if;
      elsif v_role = 'lead' and not v_is_coord and v_assignee <> v_me and (v_dept is null or v_target_dept is distinct from v_dept) then
        return pg_catalog.jsonb_build_object('ok', false, 'message', 'Dept leads can only assign club-wide tasks directly to themselves or members of their own department. Pick a target department or leave it open.');
      end if;
    end if;
  else
    return pg_catalog.jsonb_build_object('ok', false, 'message', 'Only Board, Dept Leads, and Event Coordinators (for their event) can create tasks.');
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
    coalesce(pg_catalog.btrim(p_description), ''),
    v_department,
    v_actual_assignee,
    v_suggested,
    v_buddy,
    v_claimable,
    p_event_id,
    case when v_actual_assignee is null then 'open' else 'in_progress' end,
    v_priority,
    p_due_date,
    v_me,
    case when v_actual_assignee is null then null else pg_catalog.now() end
  )
  returning * into v_task;

  if v_actual_assignee is not null then
    insert into public.task_updates (task_id, author, kind, body)
    values (v_task.id, v_me, 'assigned', 'Assigned to @' || v_actual_assignee);
  elsif v_suggested is not null then
    insert into public.task_updates (task_id, author, kind, body)
    values (v_task.id, v_me, 'note', 'Suggested @' || v_suggested || ' for department lead triage approval.');
  end if;

  return pg_catalog.jsonb_build_object('ok', true, 'message', 'Task created.', 'task', pg_catalog.to_jsonb(v_task));
exception when check_violation then
  return pg_catalog.jsonb_build_object('ok', false, 'message', sqlerrm);
end $$;
revoke all on function public.create_task(text, text, text, text, text, bigint, text, date, boolean) from public, anon;
grant execute on function public.create_task(text, text, text, text, text, bigint, text, date, boolean) to authenticated;

create or replace function public.review_task(
  p_task_id  bigint,
  p_decision text,
  p_note     text default ''
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me            text := public.current_github_username();
  v_note          text := pg_catalog.btrim(coalesce(p_note, ''));
  v_prev          text;
  v_task          public.tasks%rowtype;
  v_conflict_id   bigint;
  v_conflict_task public.tasks%rowtype;
begin
  if public.role_rank() < 1 or v_me is null then
    return pg_catalog.jsonb_build_object('ok', false, 'message', 'Sign in required.');
  end if;

  if p_decision = 'reopen' then
    -- Acquire advisory lock BEFORE row FOR UPDATE lock to prevent deadlocks and import-vs-reopen races.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('tasks_dedupe_lock'));
  end if;

  select * into v_task from public.tasks where id = p_task_id for update;
  if v_task.id is null then
    return pg_catalog.jsonb_build_object('ok', false, 'message', 'Task not found.');
  end if;
  if v_task.status = 'done' then
    return pg_catalog.jsonb_build_object('ok', false, 'message', 'Completed tasks are immutable.');
  end if;
  if pg_catalog.char_length(v_note) > 500 then
    return pg_catalog.jsonb_build_object('ok', false, 'message', 'Keep the note under 500 characters.');
  end if;

  if p_decision = 'reopen' then
    if v_task.status <> 'cancelled' then
      return pg_catalog.jsonb_build_object('ok', false, 'message', 'Only cancelled tasks can be reopened.');
    end if;
    if not public.has_reopen_permission(v_task) then
      return pg_catalog.jsonb_build_object('ok', false, 'message', 'You don''t have permission to reopen this cancelled task.');
    end if;
    v_conflict_id := public.reopen_conflict_task_id(v_task);
    if v_conflict_id is not null then
      select * into v_conflict_task from public.tasks where id = v_conflict_id;
      return pg_catalog.jsonb_build_object(
        'ok', false,
        'message', 'Cannot reopen: a matching non-cancelled task'
          || case when v_conflict_task.id is not null and public.can_view_task_row(v_conflict_task) then ' (#' || v_conflict_id::text || ')' else '' end
          || ' already exists.'
      );
    end if;

    insert into public.task_updates (task_id, author, kind, body)
    values (v_task.id, v_me, 'reopened', case when v_note <> '' then v_note else 'Task reopened.' end);
    update public.tasks
    set status = 'open',
        assignee = null,
        suggested_assignee = null,
        is_claimable = (department is null),
        claimed_at = null,
        completed_at = null,
        completed_by = null,
        review_note = null,
        review_url = null,
        review_submitted_at = null
    where id = p_task_id
    returning * into v_task;
    return pg_catalog.jsonb_build_object('ok', true, 'message', 'Task reopened.', 'task', pg_catalog.to_jsonb(v_task));
  end if;

  if v_task.status = 'cancelled' then
    return pg_catalog.jsonb_build_object('ok', false, 'message', 'Cancelled tasks cannot be changed unless reopened.');
  end if;
  if not public.can_manage_task_row(v_task) then
    return pg_catalog.jsonb_build_object('ok', false, 'message', 'You don''t have permission to review or change this task.');
  end if;

  v_prev := v_task.assignee;

  if p_decision = 'approve' then
    if v_task.status not in ('in_review', 'in_progress') then
      return pg_catalog.jsonb_build_object('ok', false, 'message', 'Only an assigned or in-review task can be approved and closed.');
    end if;
    insert into public.task_updates (task_id, author, kind, body)
    values (v_task.id, v_me, 'closed', case when v_note <> '' then v_note else 'Approved and closed.' end);
    update public.tasks
    set status = 'done', completed_at = pg_catalog.now(), completed_by = v_me
    where id = p_task_id
    returning * into v_task;
    return pg_catalog.jsonb_build_object('ok', true, 'message', 'Task approved and closed.', 'task', pg_catalog.to_jsonb(v_task));

  elsif p_decision = 'request_changes' then
    if v_task.status <> 'in_review' then
      return pg_catalog.jsonb_build_object('ok', false, 'message', 'Only a task in review can be sent back for changes.');
    end if;
    if pg_catalog.char_length(v_note) < 3 then
      return pg_catalog.jsonb_build_object('ok', false, 'message', 'Add a short note explaining what needs changing.');
    end if;
    update public.tasks
    set status = 'in_progress'
    where id = p_task_id
    returning * into v_task;
    insert into public.task_updates (task_id, author, kind, body)
    values (v_task.id, v_me, 'changes_requested', v_note);
    return pg_catalog.jsonb_build_object('ok', true, 'message', 'Sent back for changes.', 'task', pg_catalog.to_jsonb(v_task));

  elsif p_decision = 'unassign' then
    if v_task.status not in ('in_progress', 'in_review') then
      return pg_catalog.jsonb_build_object('ok', false, 'message', 'Only an assigned or in-review task can be un-assigned.');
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
    return pg_catalog.jsonb_build_object('ok', true, 'message', 'Task un-assigned and returned to open.', 'task', pg_catalog.to_jsonb(v_task));

  elsif p_decision = 'cancel' then
    insert into public.task_updates (task_id, author, kind, body)
    values (v_task.id, v_me, 'cancelled', case when v_note <> '' then v_note else 'Task cancelled.' end);
    update public.tasks
    set status = 'cancelled', is_claimable = false, completed_at = pg_catalog.now(), completed_by = v_me
    where id = p_task_id
    returning * into v_task;
    return pg_catalog.jsonb_build_object('ok', true, 'message', 'Task cancelled.', 'task', pg_catalog.to_jsonb(v_task));

  else
    return pg_catalog.jsonb_build_object('ok', false, 'message', 'Unknown review action.');
  end if;
end $$;
revoke all on function public.review_task(bigint, text, text) from public, anon;
grant execute on function public.review_task(bigint, text, text) to authenticated;

-- ============================================================ 4. Batch Task Import RPC
create or replace function public.import_tasks_batch(p_tasks jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me            text := public.current_github_username();
  v_role          text := public.my_task_role();
  v_item          jsonb;
  v_row_num       int;
  v_title         text;
  v_desc          text;
  v_department    text;
  v_assignee      text;
  v_buddy         text;
  v_event_raw     text;
  v_event_id      bigint;
  v_priority      text;
  v_due_raw       text;
  v_due_date      date;
  v_claim_json    jsonb;
  v_is_claimable  boolean;
  v_res           jsonb;
  v_new_id        bigint;
  v_new_assignee  text;
  v_new_suggested text;
  v_dup_id        bigint;
  v_dup_task      public.tasks%rowtype;
  v_err           text;
  v_created       jsonb := '[]'::jsonb;
  v_skipped       jsonb := '[]'::jsonb;
begin
  if public.role_rank() < 1 or v_me is null then
    return pg_catalog.jsonb_build_object('ok', false, 'message', 'Sign in required.');
  end if;

  if v_role <> 'board' then
    return pg_catalog.jsonb_build_object('ok', false, 'message', 'Only Board members can mass-import tasks right now.');
  end if;

  if p_tasks is null or pg_catalog.jsonb_typeof(p_tasks) <> 'array' then
    return pg_catalog.jsonb_build_object('ok', false, 'message', 'Invalid batch payload.');
  end if;

  if pg_catalog.jsonb_array_length(p_tasks) > 250 then
    return pg_catalog.jsonb_build_object('ok', false, 'message', 'At most 250 tasks can be imported at once.');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('tasks_dedupe_lock'));

  for v_item in select value from pg_catalog.jsonb_array_elements(p_tasks) loop
    v_row_num := 0;
    v_title := '';

    begin
      if pg_catalog.jsonb_typeof(v_item) <> 'object' then
        v_skipped := v_skipped || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'row_number', 0,
          'title', '',
          'stage', 'validation',
          'reason', 'Malformed task item.'
        ));
        continue;
      end if;

      v_row_num := coalesce(nullif(pg_catalog.btrim(coalesce(v_item ->> 'row_number', '')), '')::int, 0);
      v_title := public.normalize_task_title(v_item ->> 'title');
      v_desc := pg_catalog.btrim(coalesce(v_item ->> 'description', ''));
      v_department := nullif(pg_catalog.btrim(coalesce(v_item ->> 'department', '')), '');
      if v_department = 'Board' then
        raise exception using errcode = 'P0001', message = '__VAL__Board is a CMS division, not a task department. Pick one of the 6 departments or Club-wide.';
      elsif v_department is not null and v_department not in (
        'Web Development',
        'Agentic AI',
        'Cloud DevOps & Security',
        'Operations',
        'Finance',
        'Creative & Communications'
      ) then
        raise exception using errcode = 'P0001', message = '__VAL__Unknown department "' || v_department || '".';
      end if;
      v_assignee := nullif(pg_catalog.btrim(coalesce(v_item ->> 'assignee', '')), '');
      v_buddy := nullif(pg_catalog.btrim(coalesce(v_item ->> 'buddy', '')), '');

      v_event_raw := nullif(pg_catalog.btrim(coalesce(v_item ->> 'event_id', '')), '');
      if v_event_raw is null then
        v_event_id := null;
      elsif v_event_raw ~ '^\d+$' then
        v_event_id := v_event_raw::bigint;
      else
        raise exception using errcode = 'P0001', message = '__VAL__Invalid event ID.';
      end if;

      v_priority := coalesce(nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(v_item ->> 'priority', ''))), ''), 'normal');
      if v_priority not in ('low', 'normal', 'high', 'urgent') then
        raise exception using errcode = 'P0001', message = '__VAL__Priority must be low, normal, high, or urgent.';
      end if;

      v_due_raw := nullif(pg_catalog.btrim(coalesce(v_item ->> 'due_date', '')), '');
      if v_due_raw is null then
        v_due_date := null;
      elsif v_due_raw ~ '^\d{4}-\d{2}-\d{2}$' then
        v_due_date := v_due_raw::date;
        if pg_catalog.to_char(v_due_date, 'YYYY-MM-DD') <> v_due_raw then
          raise exception using errcode = 'P0001', message = '__VAL__Invalid calendar date.';
        end if;
      else
        raise exception using errcode = 'P0001', message = '__VAL__Due date must be YYYY-MM-DD.';
      end if;

      v_claim_json := v_item -> 'is_claimable';
      if v_claim_json is null or pg_catalog.jsonb_typeof(v_claim_json) = 'null' then
        v_is_claimable := null;
      elsif pg_catalog.jsonb_typeof(v_claim_json) = 'boolean' then
        v_is_claimable := (v_item ->> 'is_claimable')::boolean;
      else
        raise exception using errcode = 'P0001', message = '__VAL__Invalid claimable flag.';
      end if;

      -- Call create_task FIRST so permission & domain checks run before any duplicate lookup (no hidden-task oracle).
      v_res := public.create_task(
        v_title,
        v_desc,
        v_department,
        v_assignee,
        v_buddy,
        v_event_id,
        v_priority,
        v_due_date,
        v_is_claimable
      );

      if not coalesce((v_res ->> 'ok')::boolean, false) then
        v_skipped := v_skipped || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'row_number', v_row_num,
          'title', v_title,
          'stage', 'permission_or_validation',
          'reason', coalesce(v_res ->> 'message', 'Could not create task.')
        ));
      else
        v_new_id := (v_res -> 'task' ->> 'id')::bigint;
        v_new_assignee := nullif(v_res -> 'task' ->> 'assignee', '');
        v_new_suggested := nullif(v_res -> 'task' ->> 'suggested_assignee', '');

        select t.id into v_dup_id
        from public.tasks t
        where t.id <> v_new_id
          and t.status <> 'cancelled'
          and pg_catalog.lower(public.normalize_task_title(t.title)) = pg_catalog.lower(v_title)
          and t.due_date is not distinct from v_due_date
          and t.department is not distinct from v_department
          and t.event_id is not distinct from v_event_id
          and coalesce(t.assignee, t.suggested_assignee) is not distinct from coalesce(v_new_assignee, v_new_suggested)
        order by t.id asc
        limit 1;

        if v_dup_id is not null then
          raise exception using errcode = 'P0001', message = '__DUP__' || v_dup_id::text;
        end if;

        v_created := v_created || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'row_number', v_row_num,
          'task', v_res -> 'task'
        ));
      end if;

    exception when others then
      v_err := sqlerrm;
      if v_err like '__DUP__%' then
        v_dup_id := pg_catalog.substr(v_err, 8)::bigint;
        select * into v_dup_task from public.tasks where id = v_dup_id;
        v_skipped := v_skipped || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'row_number', v_row_num,
          'title', v_title,
          'stage', 'duplicate',
          'reason', 'Duplicate task'
            || case when v_dup_task.id is not null and public.can_view_task_row(v_dup_task) then ' (matches #' || v_dup_id::text || ')' else '' end
            || ': identical event, title, deadline, department, and assignee already exist.'
        ));
      elsif v_err like '__VAL__%' then
        v_skipped := v_skipped || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'row_number', v_row_num,
          'title', v_title,
          'stage', 'validation',
          'reason', pg_catalog.substr(v_err, 8)
        ));
      elsif sqlstate in ('22007', '22008') then
        v_skipped := v_skipped || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'row_number', v_row_num,
          'title', v_title,
          'stage', 'validation',
          'reason', 'Invalid calendar date.'
        ));
      else
        v_skipped := v_skipped || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'row_number', v_row_num,
          'title', v_title,
          'stage', 'database',
          'reason', v_err
        ));
      end if;
    end;
  end loop;

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'created', v_created,
    'skipped', v_skipped
  );
end $$;
revoke all on function public.import_tasks_batch(jsonb) from public, anon;
grant execute on function public.import_tasks_batch(jsonb) to authenticated;

notify pgrst, 'reload schema';

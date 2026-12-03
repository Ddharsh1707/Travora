-- =============================================================================
-- Site managers: team assignments and demobilization requests
--
-- What this does:
--  * public.site_managers: the people the Travel Desk or the Director have made
--    a site manager. A site manager keeps their normal Employee login; this only
--    adds the "My site team" screens.
--  * public.site_manager_assignments: which employees belong to which site
--    manager. An employee has at most one site manager at a time.
--  * public.demobilization_requests: a site manager asks for an employee to be
--    demobilized, with a reason, and sends it either to the Admin Desk (Travel
--    Desk) or to the MD/Director. It is a request for review only: nobody is
--    removed or switched off by it. Statuses: pending, more_info, approved,
--    rejected, withdrawn.
--  * public.site_manager_activity: an append-only history of every assignment
--    change, submission, reply, decision and withdrawal.
--
-- Who can do what:
--  * Travel Desk and Director: see everything here for their company; make or
--    remove site managers; assign, move and remove employees; decide requests
--    sent to the Admin Desk. Only the Director decides requests sent to the
--    MD/Director (the Travel Desk can see them, not decide them).
--  * Site manager: sees only their own team (name, code, department,
--    designation, project, location) and their own requests and history;
--    submits, answers "more information" and withdraws their own requests.
--    They cannot read the rest of an employee's record.
--  * Everyone else: nothing.
--  All writes go through the functions below; the tables have read rules only.
--  The "same company only" rule and the company stamp apply to every table, and
--  the functions run as trapple_definer (see 20261116120000).
--
-- Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
create table if not exists public.site_managers (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default private.default_company_id() references public.companies (id) on delete restrict,
  profile_id  uuid not null unique references public.profiles (id) on delete cascade,
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists site_managers_company_idx on public.site_managers (company_id);

create table if not exists public.site_manager_assignments (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null default private.default_company_id() references public.companies (id) on delete restrict,
  site_manager_id  uuid not null references public.profiles (id) on delete cascade,
  employee_id      uuid not null unique references public.profiles (id) on delete cascade,
  assigned_by      uuid references public.profiles (id) on delete set null,
  assigned_at      timestamptz not null default now(),
  constraint site_manager_assignments_not_self check (site_manager_id <> employee_id)
);
create index if not exists site_manager_assignments_manager_idx on public.site_manager_assignments (site_manager_id);
create index if not exists site_manager_assignments_company_idx on public.site_manager_assignments (company_id);

create table if not exists public.demobilization_requests (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null default private.default_company_id() references public.companies (id) on delete restrict,
  employee_id        uuid references public.profiles (id) on delete set null,
  employee_name      text not null check (char_length(employee_name) between 1 and 200),
  employee_code      text,
  site_manager_id    uuid references public.profiles (id) on delete set null,
  site_manager_name  text not null check (char_length(site_manager_name) between 1 and 200),
  route              text not null check (route in ('admin_desk', 'director')),
  reason             text not null check (char_length(btrim(reason)) between 5 and 2000),
  status             text not null default 'pending'
                     check (status in ('pending', 'more_info', 'approved', 'rejected', 'withdrawn')),
  submitted_by       uuid references public.profiles (id) on delete set null,
  submitted_by_name  text not null,
  submitted_at       timestamptz not null default now(),
  info_request       text check (info_request is null or char_length(info_request) <= 2000),
  info_reply         text check (info_reply is null or char_length(info_reply) <= 2000),
  decided_by         uuid references public.profiles (id) on delete set null,
  decided_by_name    text,
  decided_by_role    text,
  decided_at         timestamptz,
  decision_note      text check (decision_note is null or char_length(decision_note) <= 2000),
  updated_at         timestamptz not null default now()
);
create index if not exists demobilization_requests_company_idx on public.demobilization_requests (company_id);
create index if not exists demobilization_requests_manager_idx on public.demobilization_requests (site_manager_id);
create index if not exists demobilization_requests_status_idx on public.demobilization_requests (status, route);
-- One open request per employee at a time.
create unique index if not exists demobilization_requests_one_open
  on public.demobilization_requests (employee_id) where status in ('pending', 'more_info');

create table if not exists public.site_manager_activity (
  id                 bigint generated always as identity primary key,
  company_id         uuid not null default private.default_company_id() references public.companies (id) on delete restrict,
  action             text not null check (action in (
                       'site_manager_added', 'site_manager_removed', 'assigned', 'moved', 'unassigned',
                       'request_submitted', 'request_approved', 'request_rejected', 'request_more_info',
                       'request_replied', 'request_withdrawn')),
  actor_id           uuid references public.profiles (id) on delete set null,
  actor_name         text,
  site_manager_id    uuid references public.profiles (id) on delete set null,
  site_manager_name  text,
  employee_id        uuid references public.profiles (id) on delete set null,
  employee_name      text,
  request_id         uuid references public.demobilization_requests (id) on delete set null,
  route              text check (route is null or route in ('admin_desk', 'director')),
  note               text check (note is null or char_length(note) <= 2000),
  created_at         timestamptz not null default now()
);
create index if not exists site_manager_activity_company_idx on public.site_manager_activity (company_id, created_at desc);
create index if not exists site_manager_activity_manager_idx on public.site_manager_activity (site_manager_id);

-- ---------------------------------------------------------------------------
-- 2. Read rules (no write rules: every change goes through a function)
-- ---------------------------------------------------------------------------
alter table public.site_managers            enable row level security;
alter table public.site_manager_assignments enable row level security;
alter table public.demobilization_requests  enable row level security;
alter table public.site_manager_activity    enable row level security;

revoke insert, update, delete, truncate on public.site_managers, public.site_manager_assignments,
  public.demobilization_requests, public.site_manager_activity from anon, authenticated;
revoke select on public.site_managers, public.site_manager_assignments,
  public.demobilization_requests, public.site_manager_activity from anon;
grant select on public.site_managers, public.site_manager_assignments,
  public.demobilization_requests, public.site_manager_activity to authenticated;
grant select, insert, update, delete on public.site_managers, public.site_manager_assignments,
  public.demobilization_requests, public.site_manager_activity to trapple_definer;

drop policy if exists site_managers_select on public.site_managers;
create policy site_managers_select on public.site_managers
  for select to authenticated
  using (private.is_manager() or profile_id = (select private.current_profile_id()));

drop policy if exists site_manager_assignments_select on public.site_manager_assignments;
create policy site_manager_assignments_select on public.site_manager_assignments
  for select to authenticated
  using (private.is_manager() or site_manager_id = (select private.current_profile_id()));

drop policy if exists demobilization_requests_select on public.demobilization_requests;
create policy demobilization_requests_select on public.demobilization_requests
  for select to authenticated
  using (private.is_manager() or site_manager_id = (select private.current_profile_id()));

drop policy if exists site_manager_activity_select on public.site_manager_activity;
create policy site_manager_activity_select on public.site_manager_activity
  for select to authenticated
  using (private.is_manager() or site_manager_id = (select private.current_profile_id()));

-- The restricted function role, and "same company only" on top of every rule.
do $$
declare t text;
begin
  foreach t in array array['site_managers', 'site_manager_assignments', 'demobilization_requests', 'site_manager_activity'] loop
    execute format('drop policy if exists definer_access on public.%I', t);
    execute format(
      'create policy definer_access on public.%I for all to trapple_definer using (true) with check (true)', t);
    execute format('drop policy if exists tenant_isolation on public.%I', t);
    execute format(
      'create policy tenant_isolation on public.%I as restrictive for all to authenticated
         using (company_id = (select private.current_company_id())
                or ((select auth.uid()) is null and current_user = ''trapple_definer''))
         with check (company_id = (select private.current_company_id())
                or ((select auth.uid()) is null and current_user = ''trapple_definer''))', t);
    execute format('drop trigger if exists tenant_stamp on public.%I', t);
    execute format(
      'create trigger tenant_stamp before insert or update on public.%I for each row execute function private.tenant_stamp()', t);
  end loop;
end;
$$;

-- The history cannot be changed or removed, even by the functions. The only
-- exception is the database itself clearing a link when a person is deleted
-- (that runs inside the foreign key's own trigger, so the depth is above 1).
create or replace function private.block_site_activity_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if pg_trigger_depth() > 1 then
    return case tg_op when 'DELETE' then old else new end;
  end if;
  raise exception 'The site manager history cannot be changed' using errcode = '42501';
end;
$$;
drop trigger if exists site_manager_activity_append_only on public.site_manager_activity;
create trigger site_manager_activity_append_only
  before update or delete on public.site_manager_activity
  for each row execute function private.block_site_activity_change();

-- ---------------------------------------------------------------------------
-- 3. Helpers
-- ---------------------------------------------------------------------------
create or replace function private.sm_name(p_profile uuid)
returns text
language sql stable security definer
set search_path = ''
as $$
  select p.full_name from public.profiles p where p.id = p_profile
$$;

create or replace function private.sm_log(
  p_action text, p_site_manager uuid, p_employee uuid, p_request uuid, p_route text, p_note text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me uuid := private.current_profile_id();
begin
  insert into public.site_manager_activity
    (company_id, action, actor_id, actor_name, site_manager_id, site_manager_name,
     employee_id, employee_name, request_id, route, note)
  values
    (private.current_company_id(), p_action, v_me, private.sm_name(v_me), p_site_manager, private.sm_name(p_site_manager),
     p_employee, private.sm_name(p_employee), p_request, p_route, left(nullif(btrim(p_note), ''), 2000));
  perform private.write_audit('site_' || p_action, 'site_manager_activity', coalesce(p_request, p_employee, p_site_manager)::text,
    jsonb_build_object('site_manager', p_site_manager, 'employee', p_employee, 'route', p_route));
end;
$$;

-- Someone in the caller's company who can be on a site team or run one:
-- active, not merged into another record, and not Travel Desk or Director.
create or replace function private.sm_eligible(p_profile uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
     where p.id = p_profile
       and p.company_id = private.current_company_id()
       and p.active
       and p.merged_into is null
       and not private.is_leadership_role(p.role))
$$;

create or replace function private.sm_require_staff()
returns uuid
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if private.current_profile_id() is null or not private.is_manager() then
    raise exception 'Only the Travel Desk or the Director can do this' using errcode = '42501';
  end if;
  return private.current_profile_id();
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Travel Desk and Director: site managers and assignments
-- ---------------------------------------------------------------------------

-- Everyone who can be on a site team, with their current site manager.
create or replace function public.site_manager_people()
returns table (
  id uuid, employee_code text, full_name text, department text, designation text,
  has_login boolean, is_site_manager boolean, site_manager_id uuid, site_manager_name text,
  assigned_at timestamptz, team_size integer, open_request_status text)
language plpgsql stable security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.sm_require_staff();
  return query
    select p.id, p.employee_id, p.full_name, p.department, p.designation,
           p.user_id is not null,
           exists (select 1 from public.site_managers s where s.profile_id = p.id),
           a.site_manager_id, m.full_name, a.assigned_at,
           (select count(*)::integer from public.site_manager_assignments x where x.site_manager_id = p.id),
           (select r.status from public.demobilization_requests r
             where r.employee_id = p.id and r.status in ('pending', 'more_info') limit 1)
      from public.profiles p
      left join public.site_manager_assignments a on a.employee_id = p.id
      left join public.profiles m on m.id = a.site_manager_id
     where p.company_id = private.current_company_id()
       and p.active and p.merged_into is null
       and not private.is_leadership_role(p.role)
     order by lower(p.full_name);
end;
$$;

create or replace function public.site_manager_set(p_profile uuid, p_on boolean)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me uuid := private.sm_require_staff();
  r record;
begin
  if p_on then
    if not private.sm_eligible(p_profile) then
      raise exception 'This person cannot be a site manager' using errcode = '22023';
    end if;
    if not exists (select 1 from public.site_managers where profile_id = p_profile) then
      insert into public.site_managers (company_id, profile_id, created_by)
      values (private.current_company_id(), p_profile, v_me);
      perform private.sm_log('site_manager_added', p_profile, null, null, null, null);
    end if;
  else
    if not exists (select 1 from public.site_managers s where s.profile_id = p_profile
                     and s.company_id = private.current_company_id()) then
      return;
    end if;
    for r in delete from public.site_manager_assignments where site_manager_id = p_profile returning employee_id loop
      perform private.sm_log('unassigned', p_profile, r.employee_id, null, null, 'Site manager removed');
    end loop;
    delete from public.site_managers where profile_id = p_profile;
    perform private.sm_log('site_manager_removed', p_profile, null, null, null, null);
  end if;
end;
$$;

-- Put employees on a site manager's team (moving them if they had another one).
create or replace function public.site_manager_assign(p_site_manager uuid, p_employees uuid[])
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me uuid := private.sm_require_staff();
  v_emp uuid;
  v_old uuid;
  v_count integer := 0;
begin
  if p_employees is null or cardinality(p_employees) = 0 then
    raise exception 'Choose at least one employee' using errcode = '22023';
  end if;
  if cardinality(p_employees) > 500 then
    raise exception 'Assign at most 500 employees at a time' using errcode = '22023';
  end if;
  if not private.sm_eligible(p_site_manager) then
    raise exception 'This person cannot be a site manager' using errcode = '22023';
  end if;
  -- Choosing someone as the site manager makes them one.
  perform public.site_manager_set(p_site_manager, true);

  foreach v_emp in array (select array_agg(distinct e) from unnest(p_employees) e) loop
    if v_emp = p_site_manager then
      raise exception 'A site manager cannot be on their own team' using errcode = '22023';
    end if;
    if not private.sm_eligible(v_emp) then
      raise exception 'One of the chosen people cannot be added to a site team' using errcode = '22023';
    end if;
    select site_manager_id into v_old from public.site_manager_assignments where employee_id = v_emp;
    if v_old = p_site_manager then
      continue;
    end if;
    insert into public.site_manager_assignments (company_id, site_manager_id, employee_id, assigned_by)
    values (private.current_company_id(), p_site_manager, v_emp, v_me)
    on conflict (employee_id) do update
      set site_manager_id = excluded.site_manager_id, assigned_by = excluded.assigned_by, assigned_at = now();
    perform private.sm_log(case when v_old is null then 'assigned' else 'moved' end, p_site_manager, v_emp, null, null,
                           case when v_old is null then null else 'From ' || coalesce(private.sm_name(v_old), 'another site manager') end);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

create or replace function public.site_manager_unassign(p_employees uuid[])
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  r record;
  v_count integer := 0;
begin
  perform private.sm_require_staff();
  for r in delete from public.site_manager_assignments
            where employee_id = any (coalesce(p_employees, '{}'))
              and company_id = private.current_company_id()
        returning site_manager_id, employee_id loop
    perform private.sm_log('unassigned', r.site_manager_id, r.employee_id, null, null, null);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- Decide a request. Admin Desk requests: Travel Desk or Director.
-- MD/Director requests: the Director only.
create or replace function public.demobilization_decide(p_request uuid, p_decision text, p_note text default null)
returns public.demobilization_requests
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me   uuid := private.sm_require_staff();
  v_role text := private.current_app_role()::text;
  v_note text := nullif(btrim(p_note), '');
  v_req  public.demobilization_requests;
begin
  if p_decision not in ('approved', 'rejected', 'more_info') then
    raise exception 'Choose approve, reject or ask for more information' using errcode = '22023';
  end if;
  select * into v_req from public.demobilization_requests
   where id = p_request and company_id = private.current_company_id() for update;
  if not found then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;
  if v_req.route = 'director' and v_role <> 'admin' then
    raise exception 'This request was sent to the MD/Director' using errcode = '42501';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'This request is not waiting for a decision' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 2000 then
    raise exception 'Note too long' using errcode = '22001';
  end if;
  if p_decision in ('rejected', 'more_info') and v_note is null then
    raise exception '%', case p_decision when 'rejected' then 'Please give a reason for rejecting'
                              else 'Please say what information you need' end using errcode = '22023';
  end if;

  if p_decision = 'more_info' then
    update public.demobilization_requests
       set status = 'more_info', info_request = v_note, info_reply = null, updated_at = now()
     where id = p_request returning * into v_req;
  else
    update public.demobilization_requests
       set status = p_decision, decided_by = v_me, decided_by_name = left(private.sm_name(v_me), 200),
           decided_by_role = case v_role when 'admin' then 'MD/Director' else 'Admin Desk' end,
           decided_at = now(), decision_note = v_note, updated_at = now()
     where id = p_request returning * into v_req;
  end if;
  perform private.sm_log('request_' || p_decision, v_req.site_manager_id, v_req.employee_id, v_req.id, v_req.route, v_note);
  return v_req;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Site managers: their team and their requests
-- ---------------------------------------------------------------------------
create or replace function public.site_manager_me()
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'is_site_manager', exists (select 1 from public.site_managers s
                                where s.profile_id = private.current_profile_id()),
    'team_size', (select count(*) from public.site_manager_assignments a
                   where a.site_manager_id = private.current_profile_id()))
$$;

-- Only the fields a site manager needs about their own team.
create or replace function public.site_team()
returns table (
  id uuid, employee_code text, full_name text, department text, designation text,
  project_name text, work_location text, active boolean, assigned_at timestamptz,
  open_request_id uuid, open_request_status text, last_decision text)
language plpgsql stable security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_me uuid := private.current_profile_id();
begin
  if v_me is null or not exists (select 1 from public.site_managers s where s.profile_id = v_me) then
    raise exception 'You are not a site manager' using errcode = '42501';
  end if;
  return query
    select p.id, p.employee_id, p.full_name, p.department, p.designation,
           pr.name, p.work_location, p.active, a.assigned_at,
           o.id, o.status,
           (select r.status from public.demobilization_requests r
             where r.employee_id = p.id and r.status in ('approved', 'rejected', 'withdrawn')
             order by r.updated_at desc limit 1)
      from public.site_manager_assignments a
      join public.profiles p on p.id = a.employee_id
      left join public.projects pr on pr.id = p.primary_project_id
      left join lateral (select r.id, r.status from public.demobilization_requests r
                          where r.employee_id = p.id and r.status in ('pending', 'more_info') limit 1) o on true
     where a.site_manager_id = v_me
     order by lower(p.full_name);
end;
$$;

-- p_items: [{"employee_id": "...", "reason": "..."}, …]; one request per employee.
create or replace function public.demobilization_submit(p_route text, p_items jsonb)
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me     uuid := private.current_profile_id();
  v_item   jsonb;
  v_emp    uuid;
  v_reason text;
  v_prof   public.profiles;
  v_id     uuid;
  v_count  integer := 0;
begin
  if v_me is null or not exists (select 1 from public.site_managers s where s.profile_id = v_me) then
    raise exception 'Only a site manager can send demobilization requests' using errcode = '42501';
  end if;
  if p_route not in ('admin_desk', 'director') then
    raise exception 'Choose where to send the request' using errcode = '22023';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Choose at least one employee' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 200 then
    raise exception 'Send at most 200 requests at a time' using errcode = '22023';
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_emp := private.try_uuid(v_item ->> 'employee_id');
    v_reason := nullif(btrim(v_item ->> 'reason'), '');
    if v_emp is null or not exists (select 1 from public.site_manager_assignments a
                                     where a.employee_id = v_emp and a.site_manager_id = v_me) then
      raise exception 'You can only send requests for employees on your team' using errcode = '42501';
    end if;
    if v_reason is null or char_length(v_reason) < 5 then
      raise exception 'Please give a reason for each employee' using errcode = '22023';
    end if;
    if char_length(v_reason) > 2000 then
      raise exception 'Reason too long' using errcode = '22001';
    end if;
    if exists (select 1 from public.demobilization_requests r
                where r.employee_id = v_emp and r.status in ('pending', 'more_info')) then
      raise exception 'There is already an open request for %', private.sm_name(v_emp) using errcode = '22023';
    end if;
    select * into v_prof from public.profiles where id = v_emp;
    insert into public.demobilization_requests
      (company_id, employee_id, employee_name, employee_code, site_manager_id, site_manager_name,
       route, reason, submitted_by, submitted_by_name)
    values
      (private.current_company_id(), v_emp, left(v_prof.full_name, 200), v_prof.employee_id, v_me,
       left(private.sm_name(v_me), 200), p_route, v_reason, v_me, left(private.sm_name(v_me), 200))
    returning id into v_id;
    perform private.sm_log('request_submitted', v_me, v_emp, v_id, p_route, v_reason);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- Answer a "more information" question; the request goes back to the queue.
create or replace function public.demobilization_reply(p_request uuid, p_reply text)
returns public.demobilization_requests
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me    uuid := private.current_profile_id();
  v_reply text := nullif(btrim(p_reply), '');
  v_req   public.demobilization_requests;
begin
  if v_me is null or not exists (select 1 from public.site_managers s where s.profile_id = v_me) then
    raise exception 'Only a site manager can do this' using errcode = '42501';
  end if;
  select * into v_req from public.demobilization_requests
   where id = p_request and site_manager_id = v_me and v_me is not null for update;
  if not found then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;
  if v_req.status <> 'more_info' then
    raise exception 'This request is not waiting for more information' using errcode = '22023';
  end if;
  if v_reply is null then
    raise exception 'Please write your answer' using errcode = '22023';
  end if;
  if char_length(v_reply) > 2000 then
    raise exception 'Answer too long' using errcode = '22001';
  end if;
  update public.demobilization_requests
     set status = 'pending', info_reply = v_reply, updated_at = now()
   where id = p_request returning * into v_req;
  perform private.sm_log('request_replied', v_me, v_req.employee_id, v_req.id, v_req.route, v_reply);
  return v_req;
end;
$$;

create or replace function public.demobilization_withdraw(p_request uuid)
returns public.demobilization_requests
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me  uuid := private.current_profile_id();
  v_req public.demobilization_requests;
begin
  if v_me is null or not exists (select 1 from public.site_managers s where s.profile_id = v_me) then
    raise exception 'Only a site manager can do this' using errcode = '42501';
  end if;
  select * into v_req from public.demobilization_requests
   where id = p_request and site_manager_id = v_me and v_me is not null for update;
  if not found then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;
  if v_req.status not in ('pending', 'more_info') then
    raise exception 'Only open requests can be withdrawn' using errcode = '22023';
  end if;
  update public.demobilization_requests
     set status = 'withdrawn', updated_at = now()
   where id = p_request returning * into v_req;
  perform private.sm_log('request_withdrawn', v_me, v_req.employee_id, v_req.id, v_req.route, null);
  return v_req;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Rights, and hand the functions to the restricted role
-- ---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'private.block_site_activity_change()',
    'private.sm_name(uuid)', 'private.sm_log(text, uuid, uuid, uuid, text, text)',
    'private.sm_eligible(uuid)', 'private.sm_require_staff()'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'public.site_manager_people()', 'public.site_manager_set(uuid, boolean)',
    'public.site_manager_assign(uuid, uuid[])', 'public.site_manager_unassign(uuid[])',
    'public.demobilization_decide(uuid, text, text)', 'public.site_manager_me()', 'public.site_team()',
    'public.demobilization_submit(text, jsonb)', 'public.demobilization_reply(uuid, text)',
    'public.demobilization_withdraw(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array[
    'private.sm_name(uuid)', 'private.sm_log(text, uuid, uuid, uuid, text, text)',
    'private.sm_eligible(uuid)', 'private.sm_require_staff()'
  ] loop
    execute format('grant execute on function %s to trapple_definer', f);
  end loop;

  grant create on schema public, private to trapple_definer;
  foreach f in array array[
    'private.sm_name(uuid)', 'private.sm_log(text, uuid, uuid, uuid, text, text)',
    'private.sm_eligible(uuid)', 'private.sm_require_staff()',
    'public.site_manager_people()', 'public.site_manager_set(uuid, boolean)',
    'public.site_manager_assign(uuid, uuid[])', 'public.site_manager_unassign(uuid[])',
    'public.demobilization_decide(uuid, text, text)', 'public.site_manager_me()', 'public.site_team()',
    'public.demobilization_submit(text, jsonb)', 'public.demobilization_reply(uuid, text)',
    'public.demobilization_withdraw(uuid)'
  ] loop
    execute format('alter function %s owner to trapple_definer', f);
  end loop;
  revoke create on schema public, private from trapple_definer;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Live updates for the review queues (Realtime still applies the rules)
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['demobilization_requests', 'site_manager_assignments', 'site_manager_activity'] loop
      if not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end;
$$;

notify pgrst, 'reload schema';

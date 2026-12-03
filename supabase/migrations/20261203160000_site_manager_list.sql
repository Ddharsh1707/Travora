-- =============================================================================
-- Site managers are a permanent list, separate from team assignments
--
-- What this does:
--  * Assigning employees only works for someone already on the Site managers
--    list. Choosing a person in the assign box no longer makes them a site
--    manager on the side: the Travel Desk or the Director adds them to the
--    list first (Site managers page → Site managers list, or the Site manager
--    role in Employees → Roles).
--  * Changing or removing an employee's assignment never touches the list.
--    Only "Remove from list" (or taking away the Site manager role) takes
--    someone off it; their team is then left without a site manager.
--  * Site managers are permanent manager accounts, so adding someone to the
--    list also marks them as a permanent employee (and verifies an imported
--    record). That is what lets "Create login" work for them: only permanent
--    employees can have a login (20261115100000), and that rule is unchanged
--    for everyone else.
--  * public.site_manager_list(): the list itself, for the Site managers page.
--
-- Who can do what:
--  * Travel Desk and Director: add to and remove from the list, assign.
--  * Everyone else: nothing new (the list function refuses them).
--
-- Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Adding someone to the list makes them a permanent employee
-- ---------------------------------------------------------------------------
create or replace function private.sm_make_permanent(p_profile uuid)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_changed integer;
begin
  update public.profiles
     set workforce_type = 'permanent_employee',
         verification_status = case when verification_status = 'imported_unverified' then 'verified'
                                    else verification_status end
   where id = p_profile
     and merged_into is null
     and workforce_type is distinct from 'permanent_employee';
  get diagnostics v_changed = row_count;
  return v_changed > 0;
end;
$$;

-- Same as 20261203140100, plus: joining the list marks the person permanent.
create or replace function private.sm_sync_role()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me     uuid := private.current_profile_id();
  r        record;
  v_is_row boolean;
begin
  if tg_op = 'UPDATE' and new.role is not distinct from old.role then
    return null;
  end if;
  select exists (select 1 from public.site_managers s where s.profile_id = new.id) into v_is_row;

  if new.role::text = 'site_manager' then
    if not v_is_row then
      insert into public.site_managers (company_id, profile_id, created_by)
      values (new.company_id, new.id, v_me);
      if v_me is not null then
        perform private.sm_log('site_manager_added', new.id, null, null, null, 'Given the Site manager role');
      end if;
    end if;
    if private.sm_make_permanent(new.id) and v_me is not null then
      perform private.sm_log('site_manager_added', new.id, null, null, null, 'Marked as a permanent employee so they can have a login');
    end if;
  elsif v_is_row and (tg_op = 'UPDATE' and old.role::text = 'site_manager' or private.is_leadership_role(new.role)) then
    for r in delete from public.site_manager_assignments where site_manager_id = new.id returning employee_id loop
      if v_me is not null then
        perform private.sm_log('unassigned', new.id, r.employee_id, null, null, 'Site manager role removed');
      end if;
    end loop;
    delete from public.site_managers where profile_id = new.id;
    if v_me is not null then
      perform private.sm_log('site_manager_removed', new.id, null, null, null, 'Site manager role removed');
    end if;
  end if;

  if private.is_leadership_role(new.role) then
    for r in delete from public.site_manager_assignments where employee_id = new.id returning site_manager_id loop
      if v_me is not null then
        perform private.sm_log('unassigned', r.site_manager_id, new.id, null, null, 'Now Travel Desk or Director');
      end if;
    end loop;
  end if;
  return null;
end;
$$;

-- Add to / remove from the list. Adding also gives the Site manager role and
-- marks the person permanent (through the role trigger above).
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
    update public.profiles set role = 'site_manager'
     where id = p_profile and role::text in ('employee', 'approver', 'travel_desk');
    -- Someone who already had the role: still make sure they can have a login.
    if private.sm_make_permanent(p_profile) then
      perform private.sm_log('site_manager_added', p_profile, null, null, null, 'Marked as a permanent employee so they can have a login');
    end if;
  else
    if not exists (select 1 from public.site_managers s where s.profile_id = p_profile
                     and s.company_id = private.current_company_id()) then
      return;
    end if;
    for r in delete from public.site_manager_assignments where site_manager_id = p_profile returning employee_id loop
      perform private.sm_log('unassigned', p_profile, r.employee_id, null, null, 'Site manager removed from the list');
    end loop;
    delete from public.site_managers where profile_id = p_profile;
    perform private.sm_log('site_manager_removed', p_profile, null, null, null, null);
    update public.profiles set role = 'employee' where id = p_profile and role::text = 'site_manager';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Assigning: only to someone on the list
-- ---------------------------------------------------------------------------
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
  if not exists (select 1 from public.site_managers s
                  where s.profile_id = p_site_manager and s.company_id = private.current_company_id())
     or not private.sm_eligible(p_site_manager) then
    raise exception 'Choose someone from the Site managers list. Add them to the list first.' using errcode = '22023';
  end if;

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

-- ---------------------------------------------------------------------------
-- 3. The list
-- ---------------------------------------------------------------------------
create or replace function public.site_manager_list()
returns table (
  id uuid, employee_code text, full_name text, email text, department text, designation text,
  has_login boolean, active boolean, team_size integer, open_requests integer,
  added_at timestamptz, added_by_name text)
language plpgsql stable security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.sm_require_staff();
  return query
    select p.id, p.employee_id, p.full_name, p.email::text, p.department, p.designation,
           p.user_id is not null, p.active,
           (select count(*)::integer from public.site_manager_assignments a where a.site_manager_id = p.id),
           (select count(*)::integer from public.demobilization_requests r
             where r.site_manager_id = p.id and r.status in ('pending', 'more_info')),
           s.created_at, c.full_name
      from public.site_managers s
      join public.profiles p on p.id = s.profile_id
      left join public.profiles c on c.id = s.created_by
     where s.company_id = private.current_company_id()
     order by lower(p.full_name);
end;
$$;

-- Existing site managers: make sure each can have a login.
update public.profiles p
   set workforce_type = 'permanent_employee',
       verification_status = case when p.verification_status = 'imported_unverified' then 'verified'
                                  else p.verification_status end
  from public.site_managers s
 where s.profile_id = p.id
   and p.merged_into is null
   and p.workforce_type is distinct from 'permanent_employee';

-- ---------------------------------------------------------------------------
-- 4. Rights, and hand the functions to the restricted role
-- ---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  execute 'revoke all on function private.sm_make_permanent(uuid) from public, anon, authenticated';
  execute 'revoke all on function private.sm_sync_role() from public, anon, authenticated';
  execute 'grant execute on function private.sm_make_permanent(uuid) to trapple_definer';
  foreach f in array array[
    'public.site_manager_set(uuid, boolean)', 'public.site_manager_assign(uuid, uuid[])', 'public.site_manager_list()'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;

  if not exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    return;
  end if;
  grant create on schema public, private to trapple_definer;
  foreach f in array array[
    'private.sm_make_permanent(uuid)', 'private.sm_sync_role()',
    'public.site_manager_set(uuid, boolean)', 'public.site_manager_assign(uuid, uuid[])', 'public.site_manager_list()'
  ] loop
    execute format('alter function %s owner to trapple_definer', f);
  end loop;
  revoke create on schema public, private from trapple_definer;
end;
$$;

notify pgrst, 'reload schema';

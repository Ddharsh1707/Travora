-- =============================================================================
-- Site manager role and portal; requests go to the Travel Desk AND the Director
--
-- What this does:
--  * The "Site manager" role (added in 20261203140000) is now kept in step
--    with public.site_managers:
--      - giving someone the Site manager role in Employees → Roles makes them
--        a site manager (they then see the site manager portal when they sign
--        in with the login created for them);
--      - choosing someone as a site manager on the Site managers page gives
--        them the role;
--      - taking the role away (or removing them as a site manager) clears
--        their site team, as before;
--      - Travel Desk and Director can never run a site team or be on one.
--    Existing site managers get the role (only if they were plain employees).
--  * Requests now have a type: "demobilization" or "other" (with a short
--    description of what is being asked). New requests are sent to BOTH the
--    Travel Desk and the MD/Director (route 'both'); either one can approve,
--    reject or ask for more information. Older requests keep the route they
--    were sent with and the rules that came with it.
--  * Notifications (the inbox from 20261203120000): the Travel Desk and the
--    Director are told about new requests and answers; the site manager is
--    told when a reviewer decides or asks for more information. A failure to
--    write a notification never blocks the request itself.
--
-- Who can do what:
--  * Travel Desk and Director: give or remove the Site manager role (as with
--    any role), assign employees, decide every new request.
--  * Site manager: sees and requests only for the employees assigned to them.
--    For everything else (their own trips, expenses, tickets) they are an
--    employee.
--  * Everyone else: nothing new.
--
-- Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Request type, and the "both" route
-- ---------------------------------------------------------------------------
alter table public.demobilization_requests
  add column if not exists request_type text not null default 'demobilization',
  add column if not exists request_label text;

alter table public.demobilization_requests drop constraint if exists demobilization_requests_request_type_check;
alter table public.demobilization_requests add constraint demobilization_requests_request_type_check
  check (request_type in ('demobilization', 'other'));
alter table public.demobilization_requests drop constraint if exists demobilization_requests_request_label_check;
alter table public.demobilization_requests add constraint demobilization_requests_request_label_check
  check (request_label is null or char_length(btrim(request_label)) between 2 and 120);
alter table public.demobilization_requests drop constraint if exists demobilization_requests_route_check;
alter table public.demobilization_requests add constraint demobilization_requests_route_check
  check (route in ('admin_desk', 'director', 'both'));

alter table public.site_manager_activity drop constraint if exists site_manager_activity_route_check;
alter table public.site_manager_activity add constraint site_manager_activity_route_check
  check (route is null or route in ('admin_desk', 'director', 'both'));

-- ---------------------------------------------------------------------------
-- 2. Keep the role and the site manager list in step
-- ---------------------------------------------------------------------------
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
  elsif v_is_row and (tg_op = 'UPDATE' and old.role::text = 'site_manager' or private.is_leadership_role(new.role)) then
    -- No longer a site manager: their team is cleared, as on the Site managers page.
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

  -- Travel Desk and Director are never on a site team.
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

drop trigger if exists profiles_site_manager_role on public.profiles;
create trigger profiles_site_manager_role
  after insert or update of role on public.profiles
  for each row execute function private.sm_sync_role();

-- Making someone a site manager on the Site managers page also gives the role;
-- removing them takes it back to Employee.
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
    update public.profiles set role = 'employee' where id = p_profile and role::text = 'site_manager';
  end if;
end;
$$;

-- Existing site managers get the role (only plain employees; nobody is demoted).
update public.profiles p
   set role = 'site_manager'
  from public.site_managers s
 where s.profile_id = p.id
   and p.role::text in ('employee', 'approver', 'travel_desk');

-- Anyone who already has the role is on the list.
insert into public.site_managers (company_id, profile_id)
select p.company_id, p.id from public.profiles p
 where p.role::text = 'site_manager'
   and not exists (select 1 from public.site_managers s where s.profile_id = p.id);

create or replace function public.site_manager_me()
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'is_site_manager', exists (select 1 from public.site_managers s
                                where s.profile_id = private.current_profile_id())
                       or coalesce(private.current_app_role()::text = 'site_manager', false),
    'team_size', (select count(*) from public.site_manager_assignments a
                   where a.site_manager_id = private.current_profile_id()))
$$;

-- ---------------------------------------------------------------------------
-- 3. Notifications for site requests
-- ---------------------------------------------------------------------------
create or replace function private.sm_notify(
  p_recipients uuid[], p_kind text, p_title text, p_body text, p_link text, p_request uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform private.notify_people(p_recipients, p_kind, p_title, p_body, p_link, 'site_request', p_request::text);
exception when others then
  raise warning 'site request notification not written: %', sqlerrm;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Site manager: send a request to the Travel Desk and the MD/Director
-- ---------------------------------------------------------------------------
-- p_type: 'demobilization' or 'other'. p_label: what is being asked, for 'other'.
-- p_items: [{"employee_id": "...", "reason": "..."}, …]; one request per employee.
create or replace function public.site_request_submit(p_type text, p_label text, p_items jsonb)
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me     uuid := private.current_profile_id();
  v_label  text := nullif(btrim(p_label), '');
  v_item   jsonb;
  v_emp    uuid;
  v_reason text;
  v_prof   public.profiles;
  v_id     uuid;
  v_first  uuid;
  v_names  text[] := '{}';
  v_count  integer := 0;
begin
  if v_me is null or not exists (select 1 from public.site_managers s where s.profile_id = v_me) then
    raise exception 'Only a site manager can send these requests' using errcode = '42501';
  end if;
  if p_type is null or p_type not in ('demobilization', 'other') then
    raise exception 'Choose the type of request' using errcode = '22023';
  end if;
  if p_type = 'other' and (v_label is null or char_length(v_label) < 2) then
    raise exception 'Type what the request is about' using errcode = '22023';
  end if;
  if v_label is not null and char_length(v_label) > 120 then
    raise exception 'Please keep the request type under 120 characters' using errcode = '22001';
  end if;
  if p_type = 'demobilization' then
    v_label := null;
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
       route, request_type, request_label, reason, submitted_by, submitted_by_name)
    values
      (private.current_company_id(), v_emp, left(v_prof.full_name, 200), v_prof.employee_id, v_me,
       left(private.sm_name(v_me), 200), 'both', p_type, v_label, v_reason, v_me, left(private.sm_name(v_me), 200))
    returning id into v_id;
    perform private.sm_log('request_submitted', v_me, v_emp, v_id, 'both',
                           concat_ws(': ', v_label, v_reason));
    v_first := coalesce(v_first, v_id);
    v_names := v_names || v_prof.full_name;
    v_count := v_count + 1;
  end loop;

  -- One notification per reviewer for the whole batch.
  perform private.sm_notify(
    private.notify_staff_ids(private.current_company_id()), 'site_request',
    case when p_type = 'other' then 'New site request: ' || v_label
         else 'New demobilization request' end
      || case when v_count > 1 then ' (' || v_count || ' employees)' else '' end,
    concat_ws(' · ', array_to_string(v_names[1:3], ', ') || case when v_count > 3 then ' and ' || (v_count - 3) || ' more' else '' end,
              'from ' || private.sm_name(v_me)),
    '/travel/site-managers', v_first);
  return v_count;
end;
$$;

-- Answer a "more information" question; the request goes back to the reviewers.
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
  perform private.sm_notify(
    case when v_req.route = 'director'
         then array(select p.id from public.profiles p
                     where p.company_id = v_req.company_id and p.active and p.role::text = 'admin')
         else private.notify_staff_ids(v_req.company_id) end,
    'site_request', 'Site manager answered your question',
    concat_ws(' · ', v_req.employee_name, left(v_reply, 160)), '/travel/site-managers', v_req.id);
  return v_req;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Travel Desk and Director: decide
-- ---------------------------------------------------------------------------
-- New requests (route 'both'): the Travel Desk or the Director.
-- Older requests keep their rule: Admin Desk = either; MD/Director = Director only.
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
  v_what text;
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
           decided_by_role = case when v_role = 'admin' then 'MD/Director'
                                  when v_req.route = 'both' then 'Travel Desk'
                                  else 'Admin Desk' end,
           decided_at = now(), decision_note = v_note, updated_at = now()
     where id = p_request returning * into v_req;
  end if;
  perform private.sm_log('request_' || p_decision, v_req.site_manager_id, v_req.employee_id, v_req.id, v_req.route, v_note);

  v_what := case when v_req.request_type = 'other' then coalesce(v_req.request_label, 'Request') else 'Demobilization request' end;
  perform private.sm_notify(
    array[v_req.site_manager_id], 'site_request',
    case p_decision when 'approved' then v_what || ' approved'
                    when 'rejected' then v_what || ' rejected'
                    else 'More information needed' end,
    concat_ws(' · ', v_req.employee_name, left(v_note, 160)), '/travel/site-requests', v_req.id);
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
  foreach f in array array['private.sm_sync_role()', 'private.sm_notify(uuid[], text, text, text, text, uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  execute 'grant execute on function private.sm_notify(uuid[], text, text, text, text, uuid) to trapple_definer';
  foreach f in array array[
    'public.site_manager_set(uuid, boolean)', 'public.site_manager_me()',
    'public.site_request_submit(text, text, jsonb)', 'public.demobilization_reply(uuid, text)',
    'public.demobilization_decide(uuid, text, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;

  if not exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    return;
  end if;
  grant create on schema public, private to trapple_definer;
  foreach f in array array[
    'private.sm_sync_role()', 'private.sm_notify(uuid[], text, text, text, text, uuid)',
    'public.site_manager_set(uuid, boolean)', 'public.site_manager_me()',
    'public.site_request_submit(text, text, jsonb)', 'public.demobilization_reply(uuid, text)',
    'public.demobilization_decide(uuid, text, text)'
  ] loop
    execute format('alter function %s owner to trapple_definer', f);
  end loop;
  revoke create on schema public, private from trapple_definer;
end;
$$;

notify pgrst, 'reload schema';

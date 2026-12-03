-- =============================================================================
-- Demobilization requests go to the team the site manager chooses
--
-- What this does:
--  * A demobilization request now needs a destination, chosen by the site
--    manager: 'director' ("Send to MD/Director") or 'admin_desk' ("Send to
--    Travel Desk"). It is sent only to that team. This replaces "send every
--    request to both" (20261203140100) for demobilization.
--  * "Other" requests are unchanged: they still go to both the Travel Desk and
--    the MD/Director (route 'both').
--  * Notifications follow the destination: MD/Director requests notify the
--    Director logins, Travel Desk requests notify the Travel Desk logins.
--  * Decisions are recorded as "Travel Desk" or "MD/Director" (older rows keep
--    what they say).
--
-- Who can do what (unchanged rules, now with a choice):
--  * Sent to MD/Director: only the Director decides.
--  * Sent to Travel Desk: the Travel Desk decides; the Director, who has every
--    Travel Desk permission, can too.
--  * Sent to both ("Other"): either.
--
-- The old 3-argument site_request_submit is replaced by one with a 4th
-- argument (p_route, optional so the previous app version keeps working until
-- the new one is live; a demobilization without it is refused with a clear
-- message).
--
-- Safe to run more than once.
-- =============================================================================

drop function if exists public.site_request_submit(text, text, jsonb);

create or replace function public.site_request_submit(p_type text, p_label text, p_items jsonb, p_route text default null)
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me     uuid := private.current_profile_id();
  v_label  text := nullif(btrim(p_label), '');
  v_route  text;
  v_item   jsonb;
  v_emp    uuid;
  v_reason text;
  v_prof   public.profiles;
  v_id     uuid;
  v_first  uuid;
  v_names  text[] := '{}';
  v_count  integer := 0;
  v_to     uuid[];
begin
  if v_me is null or not exists (select 1 from public.site_managers s where s.profile_id = v_me) then
    raise exception 'Only a site manager can send these requests' using errcode = '42501';
  end if;
  if p_type is null or p_type not in ('demobilization', 'other') then
    raise exception 'Choose the type of request' using errcode = '22023';
  end if;
  if p_type = 'demobilization' then
    if p_route is null or p_route not in ('director', 'admin_desk') then
      raise exception 'Choose where to send it: MD/Director or Travel Desk' using errcode = '22023';
    end if;
    v_route := p_route;
    v_label := null;
  else
    if v_label is null or char_length(v_label) < 2 then
      raise exception 'Type what the request is about' using errcode = '22023';
    end if;
    if char_length(v_label) > 120 then
      raise exception 'Please keep the request type under 120 characters' using errcode = '22001';
    end if;
    v_route := 'both';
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
       left(private.sm_name(v_me), 200), v_route, p_type, v_label, v_reason, v_me, left(private.sm_name(v_me), 200))
    returning id into v_id;
    perform private.sm_log('request_submitted', v_me, v_emp, v_id, v_route, concat_ws(': ', v_label, v_reason));
    v_first := coalesce(v_first, v_id);
    v_names := v_names || v_prof.full_name;
    v_count := v_count + 1;
  end loop;

  v_to := private.sm_route_recipients(private.current_company_id(), v_route);
  perform private.sm_notify(
    v_to, 'site_request',
    case when p_type = 'other' then 'New site request: ' || v_label
         else 'New demobilization request' end
      || case when v_count > 1 then ' (' || v_count || ' employees)' else '' end,
    concat_ws(' · ', array_to_string(v_names[1:3], ', ') || case when v_count > 3 then ' and ' || (v_count - 3) || ' more' else '' end,
              'from ' || private.sm_name(v_me)),
    '/travel/site-managers', v_first);
  return v_count;
end;
$$;

-- Who is told about a request: the chosen team.
create or replace function private.sm_route_recipients(p_company uuid, p_route text)
returns uuid[]
language sql stable security definer
set search_path = ''
as $$
  select coalesce(array_agg(p.id), '{}')
    from public.profiles p
   where p.company_id = p_company
     and p.active
     and p.user_id is not null
     and (case p_route when 'director'   then p.role::text = 'admin'
                       when 'admin_desk' then p.role::text = 'company_admin'
                       else p.role::text in ('admin', 'company_admin') end)
$$;

-- Answers go back to the team the request was sent to.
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
    private.sm_route_recipients(v_req.company_id, v_req.route),
    'site_request', 'Site manager answered your question',
    concat_ws(' · ', v_req.employee_name, left(v_reply, 160)), '/travel/site-managers', v_req.id);
  return v_req;
end;
$$;

-- Same rules as before; the decider is now named "Travel Desk" or "MD/Director".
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
           decided_by_role = case when v_role = 'admin' then 'MD/Director' else 'Travel Desk' end,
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
-- Rights, and hand the functions to the restricted role
-- ---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  execute 'revoke all on function private.sm_route_recipients(uuid, text) from public, anon, authenticated';
  execute 'grant execute on function private.sm_route_recipients(uuid, text) to trapple_definer';
  foreach f in array array[
    'public.site_request_submit(text, text, jsonb, text)', 'public.demobilization_reply(uuid, text)',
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
    'private.sm_route_recipients(uuid, text)',
    'public.site_request_submit(text, text, jsonb, text)', 'public.demobilization_reply(uuid, text)',
    'public.demobilization_decide(uuid, text, text)'
  ] loop
    execute format('alter function %s owner to trapple_definer', f);
  end loop;
  revoke create on schema public, private from trapple_definer;
end;
$$;

notify pgrst, 'reload schema';

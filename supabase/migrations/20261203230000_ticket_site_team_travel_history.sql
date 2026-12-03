-- =============================================================================
-- Tickets go to the site manager, and a Travel History for the reviewers
--
-- What this does:
--  * When the Travel Desk (or the Director) attaches a ticket to an approved
--    travel request, the employee's site manager is told (inbox notification,
--    kind 'ticket_site_team') and sees the ticket in their Site team portal.
--  * site_team_tickets(): the site manager's list of those tickets, for the
--    employees on their own team only, with the trip and any site action
--    already taken on it.
--  * A site manager can open (view / download) those ticket files, and only
--    those: tickets attached to a travel request of someone on their team.
--  * demobilization_requests.travel_request_id: a Demobilization or Other
--    request sent from a ticket remembers the trip it came from.
--    site_request_submit() accepts an optional "travel_request_id" per item;
--    everything else about it is unchanged (20261203180000).
--  * ticket_site_status(): for the Travel Desk and the Director, the site
--    manager and the latest site action for each approved request.
--  * employee_travel_history(): every travel document uploaded for an
--    employee (tickets, passports, visas, vouchers, invoices...), oldest
--    first, with who uploaded it and when. Spreadsheets are left out.
--    Nothing is ever deleted or replaced by this: each upload is its own row
--    and its own file.
--  * New document types 'passport' and 'visa'.
--
-- Who can do what:
--  * Travel History: only the Travel Desk and the MD/Director, and only for
--    people in their own company. Each look is written to the audit log.
--  * Site manager: sees and opens tickets for their current team only. If an
--    employee leaves their team, those tickets disappear from their list.
--  * Employees: no change (they still see their own documents only).
--
-- Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Passport and visa documents
-- ---------------------------------------------------------------------------
alter type public.document_type add value if not exists 'passport';
alter type public.document_type add value if not exists 'visa';

-- ---------------------------------------------------------------------------
-- 2. A site request can point at the trip it came from
-- ---------------------------------------------------------------------------
alter table public.demobilization_requests
  add column if not exists travel_request_id uuid references public.travel_requests (id) on delete set null;
create index if not exists demobilization_requests_trip_idx
  on public.demobilization_requests (travel_request_id) where travel_request_id is not null;

-- Same as 20261203180000, plus the optional "travel_request_id" on each item.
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
  v_trip   uuid;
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
  if p_route is null or p_route not in ('director', 'admin_desk') then
    raise exception 'Choose where to send it: MD/Director or Travel Desk' using errcode = '22023';
  end if;
  v_route := p_route;
  if p_type = 'demobilization' then
    v_label := null;
  else
    if v_label is null or char_length(v_label) < 2 then
      raise exception 'Type what the request is about' using errcode = '22023';
    end if;
    if char_length(v_label) > 120 then
      raise exception 'Please keep the request type under 120 characters' using errcode = '22001';
    end if;
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Choose at least one employee' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 200 then
    raise exception 'Send at most 200 requests at a time' using errcode = '22023';
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_emp := private.try_uuid(v_item ->> 'employee_id');
    v_trip := private.try_uuid(v_item ->> 'travel_request_id');
    v_reason := nullif(btrim(v_item ->> 'reason'), '');
    if v_emp is null or not exists (select 1 from public.site_manager_assignments a
                                     where a.employee_id = v_emp and a.site_manager_id = v_me) then
      raise exception 'You can only send requests for employees on your team' using errcode = '42501';
    end if;
    if v_trip is not null and not exists (select 1 from public.travel_requests t
                                           where t.id = v_trip and t.employee_id = v_emp
                                             and t.status::text in ('approved', 'booked', 'completed')) then
      raise exception 'That trip is not one of this employee''s approved trips' using errcode = '22023';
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
       route, request_type, request_label, reason, submitted_by, submitted_by_name, travel_request_id)
    values
      (private.current_company_id(), v_emp, left(v_prof.full_name, 200), v_prof.employee_id, v_me,
       left(private.sm_name(v_me), 200), v_route, p_type, v_label, v_reason, v_me, left(private.sm_name(v_me), 200), v_trip)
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

-- ---------------------------------------------------------------------------
-- 3. Tell the site manager when a ticket is attached to a request
-- ---------------------------------------------------------------------------
create or replace function private.notify_site_team_ticket()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_req   public.travel_requests;
  v_sm    uuid;
  v_name  text;
  v_label text := initcap(replace(new.document_type::text, '_', ' '));
begin
  if new.travel_request_id is null
     or (tg_op = 'UPDATE' and new.travel_request_id is not distinct from old.travel_request_id) then
    return new;
  end if;
  select a.site_manager_id into v_sm
    from public.site_manager_assignments a
   where a.employee_id = new.employee_id
     and exists (select 1 from public.site_managers s where s.profile_id = a.site_manager_id);
  if v_sm is null then
    return new;
  end if;
  select * into v_req from public.travel_requests where id = new.travel_request_id;
  select full_name into v_name from public.profiles where id = new.employee_id;
  perform private.notify_people(array[v_sm], 'ticket_site_team', 'Ticket ready for your site team',
    concat_ws(' · ', v_name, v_label, private.notify_route(v_req.origin, v_req.destination, v_req.departure_date)),
    '/travel/site-tickets', 'document', new.id::text);
  return new;
exception when others then
  raise warning 'site manager notification for document % not written: %', new.id, sqlerrm;
  return new;
end;
$$;

drop trigger if exists notify_site_team_ticket on public.documents;
create trigger notify_site_team_ticket
  after insert or update of travel_request_id on public.documents
  for each row execute function private.notify_site_team_ticket();

-- ---------------------------------------------------------------------------
-- 4. Site manager: the tickets for their team, and opening the files
-- ---------------------------------------------------------------------------
create or replace function public.site_team_tickets()
returns table (
  document_id uuid, employee_id uuid, employee_name text, employee_code text,
  document_type text, original_filename text, storage_path text, mime_type text, uploaded_at timestamptz,
  travel_request_id uuid, trip_origin text, trip_destination text, trip_date date, trip_return_date date, trip_status text,
  site_request_id uuid, site_request_type text, site_request_label text, site_request_status text, site_request_route text,
  open_request_id uuid)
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
    select d.id, p.id, p.full_name, p.employee_id,
           d.document_type::text, d.original_filename, d.storage_path, d.mime_type, d.created_at,
           t.id, t.origin, t.destination, t.departure_date, t.return_date, t.status::text,
           sr.id, sr.request_type, sr.request_label, sr.status, sr.route,
           o.id
      from public.site_manager_assignments a
      join public.profiles p on p.id = a.employee_id
      join public.documents d on d.employee_id = p.id and d.travel_request_id is not null
      join public.travel_requests t on t.id = d.travel_request_id
      left join lateral (select r.id, r.request_type, r.request_label, r.status, r.route
                           from public.demobilization_requests r
                          where r.travel_request_id = t.id
                          order by r.submitted_at desc limit 1) sr on true
      left join lateral (select r.id from public.demobilization_requests r
                          where r.employee_id = p.id and r.status in ('pending', 'more_info') limit 1) o on true
     where a.site_manager_id = v_me
       and a.company_id = private.current_company_id()
     order by d.created_at desc
     limit 500;
end;
$$;

-- Storage: may the signed-in site manager open this ticket file?
create or replace function private.sm_can_open_ticket(p_name text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.documents d
      join public.site_manager_assignments a on a.employee_id = d.employee_id
      join public.site_managers s on s.profile_id = a.site_manager_id
     where d.storage_path = p_name
       and d.travel_request_id is not null
       and a.site_manager_id = private.current_profile_id()
       and a.company_id = private.current_company_id())
$$;

drop policy if exists travel_documents_select_site_team on storage.objects;
create policy travel_documents_select_site_team on storage.objects
  for select to authenticated
  using (bucket_id = 'travel-documents' and private.sm_can_open_ticket(name));

-- ---------------------------------------------------------------------------
-- 5. Travel Desk and Director: site status of approved requests
-- ---------------------------------------------------------------------------
create or replace function public.ticket_site_status(p_requests uuid[])
returns table (
  travel_request_id uuid, site_manager_id uuid, site_manager_name text,
  site_request_id uuid, site_request_type text, site_request_label text, site_request_status text,
  site_request_route text, site_request_submitted_at timestamptz)
language plpgsql stable security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.sm_require_staff();
  if p_requests is null or cardinality(p_requests) = 0 then
    return;
  end if;
  if cardinality(p_requests) > 1000 then
    raise exception 'Ask for at most 1,000 requests at a time' using errcode = '22023';
  end if;
  return query
    select t.id, a.site_manager_id, m.full_name,
           sr.id, sr.request_type, sr.request_label, sr.status, sr.route, sr.submitted_at
      from public.travel_requests t
      left join public.site_manager_assignments a on a.employee_id = t.employee_id
      left join public.profiles m on m.id = a.site_manager_id
      left join lateral (select r.id, r.request_type, r.request_label, r.status, r.route, r.submitted_at
                           from public.demobilization_requests r
                          where r.travel_request_id = t.id
                          order by r.submitted_at desc limit 1) sr on true
     where t.id = any (p_requests)
       and t.company_id = private.current_company_id();
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Travel History (Travel Desk and MD/Director only)
-- ---------------------------------------------------------------------------
create or replace function public.employee_travel_history(p_employee uuid)
returns table (
  id uuid, document_type text, original_filename text, storage_path text, mime_type text, size_bytes bigint,
  uploaded_at timestamptz, uploaded_by_name text, uploaded_by_role text,
  travel_request_id uuid, trip_origin text, trip_destination text, trip_date date)
language plpgsql security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if private.current_profile_id() is null or not private.is_manager() then
    raise exception 'Only the Travel Desk or the MD/Director can see the travel history' using errcode = '42501';
  end if;
  if p_employee is null or not exists (select 1 from public.profiles p
                                        where p.id = p_employee and p.company_id = private.current_company_id()) then
    raise exception 'Employee not found' using errcode = 'P0002';
  end if;
  perform private.write_audit('travel_history_viewed', 'profile', p_employee::text, '{}'::jsonb);
  return query
    select d.id, d.document_type::text, d.original_filename, d.storage_path, d.mime_type, d.size_bytes,
           d.created_at, u.full_name, u.role,
           t.id, t.origin, t.destination, t.departure_date
      from public.documents d
      left join public.travel_requests t on t.id = d.travel_request_id
      left join lateral (select p.full_name, p.role::text as role from public.profiles p
                          where d.uploaded_by is not null and p.user_id = d.uploaded_by limit 1) u on true
     where d.employee_id = p_employee
       and d.company_id = private.current_company_id()
       and d.document_type::text <> 'spreadsheet'
     order by d.created_at asc, d.id asc
     limit 1000;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Rights, and hand the functions to the restricted role
-- ---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  execute 'revoke all on function private.notify_site_team_ticket() from public, anon, authenticated';
  execute 'revoke all on function private.sm_can_open_ticket(text) from public, anon';
  execute 'grant execute on function private.sm_can_open_ticket(text) to authenticated';
  foreach f in array array[
    'public.site_request_submit(text, text, jsonb, text)', 'public.site_team_tickets()',
    'public.ticket_site_status(uuid[])', 'public.employee_travel_history(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;

  if not exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    return;
  end if;
  grant create on schema public, private to trapple_definer;
  foreach f in array array[
    'private.notify_site_team_ticket()', 'private.sm_can_open_ticket(text)',
    'public.site_request_submit(text, text, jsonb, text)', 'public.site_team_tickets()',
    'public.ticket_site_status(uuid[])', 'public.employee_travel_history(uuid)'
  ] loop
    execute format('alter function %s owner to trapple_definer', f);
  end loop;
  revoke create on schema public, private from trapple_definer;
end;
$$;

notify pgrst, 'reload schema';

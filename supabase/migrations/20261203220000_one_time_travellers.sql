-- =============================================================================
-- Assign a trip to one-time travellers (people not in the employee list)
--
-- What this does:
--  * In Assign a trip, the Travel Desk or Director can type the name (and,
--    optionally, a phone number) of someone who is not in the employee list:
--    a visitor, a consultant, a worker who travels only once.
--  * Each name becomes a temporary-worker record with no login (code ONE-…),
--    shown on the Temporary Workforce page, where it can later be checked,
--    re-classified or merged like any other worker. Typing the same name again
--    reuses that record instead of making a duplicate (only records that are
--    not permanent employees and have no login are reused).
--  * They cannot sign in, so they are not asked to accept: their trip is
--    marked 'not_asked' and is simply ready to book. Employees with a login
--    are still asked to accept or decline, as before.
--  * assign_trip() is otherwise unchanged (20261203190000, 20261203210000).
--    The names arrive inside the trip details as "guests".
--
-- Who can do what: unchanged. Only the Travel Desk and the Director can
-- assign trips, and so add one-time travellers.
-- Safe to run more than once.
-- =============================================================================

alter table public.travel_requests drop constraint if exists travel_requests_assignment_status_check;
alter table public.travel_requests add constraint travel_requests_assignment_status_check
  check (assignment_status is null or assignment_status in ('awaiting', 'accepted', 'declined', 'not_asked'));

create or replace function public.assign_trip(p_employees uuid[], p_trip jsonb)
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me     uuid := private.current_profile_id();
  v_role   text := private.current_app_role()::text;
  v_name   text;
  v_label  text;
  v_group  uuid := gen_random_uuid();
  v_people uuid[];
  v_emp    uuid;
  v_id     uuid;
  v_count  integer := 0;
  v_hotel  boolean := coalesce((p_trip ->> 'hotel_required')::boolean, false);
  v_note   text := nullif(btrim(p_trip ->> 'notes'), '');
  v_cab    boolean := coalesce((p_trip ->> 'cab_required')::boolean, false);
  v_guest  jsonb;
  v_gname  text;
  v_gphone text;
  v_guests uuid[] := '{}';
  v_has_login boolean;
begin
  if v_me is null or v_role is null or v_role not in ('admin', 'company_admin') then
    raise exception 'Only the Travel Desk or the Director can assign trips' using errcode = '42501';
  end if;
  if p_trip is null or jsonb_typeof(p_trip) <> 'object' then
    raise exception 'Trip details are missing' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct e), '{}') into v_people from unnest(coalesce(p_employees, '{}')) e where e is not null;
  if p_trip ? 'guests' and jsonb_typeof(p_trip -> 'guests') <> 'array' then
    raise exception 'One-time travellers are not valid' using errcode = '22023';
  end if;
  if cardinality(v_people) + coalesce(jsonb_array_length(p_trip -> 'guests'), 0) = 0 then
    raise exception 'Choose at least one employee' using errcode = '22023';
  end if;
  if cardinality(v_people) + coalesce(jsonb_array_length(p_trip -> 'guests'), 0) > 200 then
    raise exception 'Assign a trip to at most 200 people at a time' using errcode = '22023';
  end if;
  if v_me = any (v_people) then
    raise exception 'You cannot assign a trip to yourself' using errcode = '22023';
  end if;

  -- Every person must be a current employee the caller may manage.
  foreach v_emp in array v_people loop
    if not exists (select 1 from public.profiles p
                    where p.id = v_emp and p.active and p.merged_into is null) then
      raise exception 'One of the people chosen is not a current employee' using errcode = '22023';
    end if;
    if not private.can_manage_person(v_emp) then
      raise exception 'You cannot assign trips to one of the people chosen' using errcode = '42501';
    end if;
  end loop;

  -- One-time travellers: people who are not in the employee list. Each name
  -- becomes (or reuses) a temporary-worker record with no login.
  for v_guest in select value from jsonb_array_elements(coalesce(p_trip -> 'guests', '[]'::jsonb)) loop
    v_gname := private.clean_signup_name(v_guest ->> 'name', null);
    v_gphone := nullif(btrim(v_guest ->> 'phone'), '');
    if char_length(btrim(coalesce(v_guest ->> 'name', ''))) < 2 or char_length(v_gname) > 120 or v_gname = 'New employee' then
      raise exception 'Type the full name of each one-time traveller' using errcode = '22023';
    end if;
    if v_gphone is not null and v_gphone !~ '^[0-9+() -]{6,20}$' then
      raise exception '%', format('The phone number for %s is not valid', v_gname) using errcode = '22023';
    end if;
    select p.id into v_emp
      from public.profiles p
     where lower(btrim(p.full_name)) = lower(v_gname)
       and p.workforce_type <> 'permanent_employee'
       and p.user_id is null and p.active and p.merged_into is null
     order by p.created_at
     limit 1;
    if v_emp is null then
      insert into public.profiles (employee_id, full_name, role, workforce_type, verification_status, source, contact_phone)
      values ('ONE-' || upper(left(replace(gen_random_uuid()::text, '-', ''), 10)), v_gname, 'employee',
              'temporary_worker', 'verified', 'manual', v_gphone)
      returning id into v_emp;
    elsif v_gphone is not null then
      update public.profiles set contact_phone = coalesce(contact_phone, v_gphone) where id = v_emp;
    end if;
    if not (v_emp = any (v_people) or v_emp = any (v_guests)) then
      v_guests := array_append(v_guests, v_emp);
    end if;
    v_emp := null;
  end loop;
  v_people := v_people || v_guests;

  select full_name into v_name from public.profiles where id = v_me;
  v_label := case v_role when 'admin' then 'CEO' else 'Admin' end;

  foreach v_emp in array v_people loop
    select p.user_id is not null into v_has_login from public.profiles p where p.id = v_emp;
    insert into public.travel_requests (
      employee_id, origin, destination, departure_date, return_date, purpose, travel_type,
      estimated_cost, project_name, preferred_time, return_preferred_time,
      hotel_required, hotel_city, hotel_check_in, hotel_check_out, notes,
      cab_required, cab_details,
      status, approver_id, decided_by, decided_by_name, decided_by_role, decided_at,
      assigned_by, assigned_by_name, assignment_group, assignment_status)
    values (
      v_emp,
      btrim(p_trip ->> 'origin'),
      btrim(p_trip ->> 'destination'),
      (p_trip ->> 'departure_date')::date,
      nullif(p_trip ->> 'return_date', '')::date,
      btrim(p_trip ->> 'purpose'),
      coalesce(nullif(p_trip ->> 'travel_type', ''), 'flight')::public.travel_type,
      nullif(p_trip ->> 'estimated_cost', '')::numeric,
      nullif(btrim(p_trip ->> 'project_name'), ''),
      nullif(p_trip ->> 'preferred_time', ''),
      nullif(p_trip ->> 'return_preferred_time', ''),
      v_hotel,
      case when v_hotel then nullif(btrim(p_trip ->> 'hotel_city'), '') end,
      case when v_hotel then nullif(p_trip ->> 'hotel_check_in', '')::date end,
      case when v_hotel then nullif(p_trip ->> 'hotel_check_out', '')::date end,
      v_note,
      v_cab,
      case when v_cab then nullif(btrim(p_trip ->> 'cab_details'), '') end,
      'approved', v_me, v_me, left(coalesce(v_name, v_label), 200), v_label, now(),
      v_me, left(coalesce(v_name, v_label), 200), v_group,
      -- Without a login nobody can answer: the trip is simply ready to book.
      case when v_has_login then 'awaiting' else 'not_asked' end)
    returning id into v_id;

    insert into public.approvals (request_id, approver_id, status, comments)
    values (v_id, v_me, 'approved', 'Trip assigned to the employee');
    v_count := v_count + 1;
  end loop;

  perform private.write_audit('assign_trip', 'travel_requests', v_group::text,
                              jsonb_build_object('people', v_count, 'one_time', cardinality(v_guests)));
  return v_count;
end;
$$;

create or replace function private.notify_on_request()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_name  text;
  v_route text := private.notify_route(new.origin, new.destination, new.departure_date);
  v_staff uuid[] := private.notify_staff_ids(new.company_id);
  v_id    text := new.id::text;
begin
  select full_name into v_name from public.profiles where id = new.employee_id;

  -- A trip the Travel Desk or Director assigned
  if tg_op = 'INSERT' and new.assignment_status in ('awaiting', 'not_asked') then
    perform private.notify_people(array[new.employee_id], 'trip_assigned',
      'A trip was assigned to you: please accept or decline',
      concat_ws(' · ', v_route, 'from ' || nullif(new.assigned_by_name, '')),
      '/travel/requests', 'travel_request', v_id);
    perform private.notify_people(v_staff, 'trip_assigned', 'Trip assigned',
      concat_ws(' · ', v_name, v_route), '/travel/approvals', 'travel_request', v_id);
    return new;
  end if;
  -- Declining an assigned trip cancels it; respond_to_trip() already told everyone.
  if tg_op = 'UPDATE' and new.assignment_status = 'declined'
     and old.assignment_status is distinct from 'declined' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    perform private.notify_people(v_staff, 'request_submitted', 'New travel request',
      concat_ws(' · ', v_name, v_route), '/travel/approvals', 'travel_request', v_id);
    perform private.notify_people(array[new.employee_id], 'request_submitted',
      'A travel request was raised for you', v_route, '/travel/requests', 'travel_request', v_id);
    return new;
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  case new.status::text
    when 'approved' then
      perform private.notify_people(array[new.employee_id], 'request_approved',
        'Your travel request was approved',
        concat_ws(' · ', v_route, 'approved by ' || nullif(new.decided_by_name, '')),
        '/travel/requests', 'travel_request', v_id);
      perform private.notify_people(v_staff, 'request_approved', 'Request approved: ready to book',
        concat_ws(' · ', v_name, v_route), '/travel/approvals', 'travel_request', v_id);
    when 'rejected' then
      perform private.notify_people(array[new.employee_id], 'request_rejected',
        'Your travel request was rejected',
        concat_ws(' · ', v_route, left(nullif(btrim(new.decision_comment), ''), 160)),
        '/travel/requests', 'travel_request', v_id);
    when 'booked' then
      perform private.notify_people(array[new.employee_id], 'booking_created', 'Your trip is booked',
        v_route, '/travel/requests', 'travel_request', v_id);
    when 'cancelled' then
      perform private.notify_people(array[new.employee_id], 'booking_cancelled',
        'Your travel request was cancelled', v_route, '/travel/requests', 'travel_request', v_id);
      perform private.notify_people(v_staff, 'booking_cancelled', 'Travel request cancelled',
        concat_ws(' · ', v_name, v_route), '/travel/approvals', 'travel_request', v_id);
    else
      null;
  end case;
  return new;
exception when others then
  raise warning 'notification for travel request % not written: %', new.id, sqlerrm;
  return new;
end;
$$;

revoke all on function public.assign_trip(uuid[], jsonb) from public, anon;
grant execute on function public.assign_trip(uuid[], jsonb) to authenticated;

do $$
declare f text;
begin
  if not exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    return;
  end if;
  grant create on schema public, private to trapple_definer;
  foreach f in array array['public.assign_trip(uuid[], jsonb)', 'private.notify_on_request()'] loop
    execute format('alter function %s owner to trapple_definer', f);
  end loop;
  revoke create on schema public, private from trapple_definer;
end;
$$;

notify pgrst, 'reload schema';

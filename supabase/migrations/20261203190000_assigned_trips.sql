-- =============================================================================
-- The Travel Desk assigns trips to employees; employees accept or decline
--
-- What this does:
--  * The Travel Desk or the Director can assign a trip (route, dates, mode,
--    project, purpose, hotel …) to one or more employees in one go. Each
--    employee gets their own travel request, already approved by whoever
--    assigned it, marked "waiting for the employee". People assigned together
--    share an assignment_group.
--  * The employee sees it in My travel requests and accepts it, or declines it
--    with a reason. Declining cancels that request; accepting keeps it
--    approved. Either way the Travel Desk and the Director are told.
--  * The Travel Desk can book an assigned trip as usual (Record booking,
--    tickets), before or after the employee answers.
--  * Notifications (the inbox and phone push from 20261203120000):
--      trip assigned  -> the employee ("please accept or decline"), and the
--                        other reviewers
--      accepted / declined -> the Travel Desk and the Director
--    The person who did the action is never notified about it.
--  * The new assignment columns can only be written by the two functions
--    below, never directly through the API.
--
-- Who can do what:
--  * Travel Desk and Director: assign trips to any current employee of their
--    company (the same people they may manage everywhere else), never to
--    themselves.
--  * Employees: accept or decline trips assigned to them, nobody else's.
--  * Everyone else: nothing new.
--
-- Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
alter table public.travel_requests
  add column if not exists assigned_by           uuid references public.profiles (id) on delete set null,
  add column if not exists assigned_by_name      text check (assigned_by_name is null or char_length(assigned_by_name) <= 200),
  add column if not exists assignment_group      uuid,
  add column if not exists assignment_status     text,
  add column if not exists assignment_reply      text check (assignment_reply is null or char_length(assignment_reply) <= 1000),
  add column if not exists assignment_replied_at timestamptz;

alter table public.travel_requests drop constraint if exists travel_requests_assignment_status_check;
alter table public.travel_requests add constraint travel_requests_assignment_status_check
  check (assignment_status is null or assignment_status in ('awaiting', 'accepted', 'declined'));

create index if not exists travel_requests_assignment_group_idx
  on public.travel_requests (assignment_group) where assignment_group is not null;

-- Only assign_trip() and respond_to_trip() write the assignment columns.
create or replace function private.guard_trip_assignment()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'authenticated' then
    if tg_op = 'INSERT' then
      new.assigned_by := null; new.assigned_by_name := null; new.assignment_group := null;
      new.assignment_status := null; new.assignment_reply := null; new.assignment_replied_at := null;
    else
      new.assigned_by := old.assigned_by; new.assigned_by_name := old.assigned_by_name;
      new.assignment_group := old.assignment_group; new.assignment_status := old.assignment_status;
      new.assignment_reply := old.assignment_reply; new.assignment_replied_at := old.assignment_replied_at;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists travel_requests_assignment_guard on public.travel_requests;
create trigger travel_requests_assignment_guard
  before insert or update on public.travel_requests
  for each row execute function private.guard_trip_assignment();

-- ---------------------------------------------------------------------------
-- 2. Assign a trip to one or more employees
-- ---------------------------------------------------------------------------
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
begin
  if v_me is null or v_role is null or v_role not in ('admin', 'company_admin') then
    raise exception 'Only the Travel Desk or the Director can assign trips' using errcode = '42501';
  end if;
  if p_trip is null or jsonb_typeof(p_trip) <> 'object' then
    raise exception 'Trip details are missing' using errcode = '22023';
  end if;

  select array_agg(distinct e) into v_people from unnest(coalesce(p_employees, '{}')) e where e is not null;
  if coalesce(cardinality(v_people), 0) = 0 then
    raise exception 'Choose at least one employee' using errcode = '22023';
  end if;
  if cardinality(v_people) > 200 then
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

  select full_name into v_name from public.profiles where id = v_me;
  v_label := case v_role when 'admin' then 'CEO' else 'Admin' end;

  foreach v_emp in array v_people loop
    insert into public.travel_requests (
      employee_id, origin, destination, departure_date, return_date, purpose, travel_type,
      estimated_cost, project_name, preferred_time, return_preferred_time,
      hotel_required, hotel_city, hotel_check_in, hotel_check_out, notes,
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
      'approved', v_me, v_me, left(coalesce(v_name, v_label), 200), v_label, now(),
      v_me, left(coalesce(v_name, v_label), 200), v_group, 'awaiting')
    returning id into v_id;

    insert into public.approvals (request_id, approver_id, status, comments)
    values (v_id, v_me, 'approved', 'Trip assigned to the employee');
    v_count := v_count + 1;
  end loop;

  perform private.write_audit('assign_trip', 'travel_requests', v_group::text,
                              jsonb_build_object('people', v_count));
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. The employee accepts or declines
-- ---------------------------------------------------------------------------
create or replace function public.respond_to_trip(p_request uuid, p_accept boolean, p_reply text default null)
returns public.travel_requests
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me    uuid := private.current_profile_id();
  v_req   public.travel_requests;
  v_reply text := nullif(btrim(p_reply), '');
  v_name  text;
  v_route text;
  v_tell  uuid[];
begin
  if v_me is null or p_accept is null then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select * into v_req from public.travel_requests where id = p_request for update;
  if not found or v_req.employee_id <> v_me then
    raise exception 'Trip not found' using errcode = 'P0002';
  end if;
  if v_req.assignment_status is distinct from 'awaiting' then
    raise exception 'You have already answered this trip' using errcode = '22023';
  end if;
  if v_req.status not in ('approved', 'booked') then
    raise exception 'This trip is no longer open' using errcode = '22023';
  end if;
  if not p_accept and (v_reply is null or char_length(v_reply) < 3) then
    raise exception 'Please tell the Travel Desk why you are declining' using errcode = '22023';
  end if;
  if v_reply is not null and char_length(v_reply) > 1000 then
    raise exception 'Your note is too long (1,000 characters at most)' using errcode = '22001';
  end if;

  update public.travel_requests
     set assignment_status = case when p_accept then 'accepted' else 'declined' end,
         assignment_reply = v_reply,
         assignment_replied_at = now(),
         status = case when p_accept then status else 'cancelled'::public.request_status end
   where id = p_request
  returning * into v_req;

  perform private.write_audit(case when p_accept then 'trip_accepted' else 'trip_declined' end,
                              'travel_requests', p_request::text, '{}'::jsonb);

  -- Tell the reviewers (and whoever assigned it). A failure never blocks the answer.
  begin
    select full_name into v_name from public.profiles where id = v_me;
    v_route := private.notify_route(v_req.origin, v_req.destination, v_req.departure_date);
    v_tell := array_append(private.notify_staff_ids(v_req.company_id), v_req.assigned_by);
    if p_accept then
      perform private.notify_people(v_tell, 'trip_accepted', 'Assigned trip accepted',
        concat_ws(' · ', v_name, v_route), '/travel/approvals', 'travel_request', p_request::text);
    else
      perform private.notify_people(v_tell, 'trip_declined', 'Assigned trip declined',
        concat_ws(' · ', v_name, v_route, left(v_reply, 160)), '/travel/approvals', 'travel_request', p_request::text);
    end if;
  exception when others then
    raise warning 'notification for trip answer % not written: %', p_request, sqlerrm;
  end;

  return v_req;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Notifications for a new assigned trip (and no duplicate for a decline)
--    Same as 20261203120000, plus the two "assigned" cases at the top.
-- ---------------------------------------------------------------------------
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
  if tg_op = 'INSERT' and new.assignment_status = 'awaiting' then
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

-- ---------------------------------------------------------------------------
-- 5. Grants and owners
-- ---------------------------------------------------------------------------
revoke all on function private.guard_trip_assignment() from public, anon, authenticated;
revoke all on function public.assign_trip(uuid[], jsonb) from public, anon;
revoke all on function public.respond_to_trip(uuid, boolean, text) from public, anon;
grant execute on function public.assign_trip(uuid[], jsonb) to authenticated;
grant execute on function public.respond_to_trip(uuid, boolean, text) to authenticated;

do $$
declare f text;
begin
  if not exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    return;
  end if;
  grant create on schema public, private to trapple_definer;
  foreach f in array array[
    'public.assign_trip(uuid[], jsonb)', 'public.respond_to_trip(uuid, boolean, text)',
    'private.notify_on_request()'
  ] loop
    execute format('alter function %s owner to trapple_definer', f);
  end loop;
  revoke create on schema public, private from trapple_definer;
end;
$$;

notify pgrst, 'reload schema';

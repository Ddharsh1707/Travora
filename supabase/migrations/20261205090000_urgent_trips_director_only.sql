-- =============================================================================
-- Urgent trips go only to the MD and the Directors until both approve
--
-- Builds on 20261204230000_urgent_trip_approvals.sql. While an urgent request
-- (a trip within 7 days, sent by an employee or site manager) is waiting for
-- the MD and a Director, the Travel Desk does not see it and is not told about
-- it. Once both approve, it reaches the Travel Desk as usual ("Request
-- approved: ready to book") so they can ticket and book it.
--
-- What this does:
--  1. A restrictive row rule on travel_requests: the Travel Desk (role
--     company_admin) cannot read, change or delete a request while it is
--     urgent and pending. Rejected or cancelled urgent requests and approved
--     ones are visible again, as before. Every page, count and function that
--     reads requests as the signed-in person follows the same rule.
--  2. Notifications: a new urgent request, or cancelling one while it waits,
--     tells only the MD and the Directors (they already get "Urgent trip:
--     needs the MD and a Director"). The approval still tells the Travel Desk
--     it is ready to book. Normal requests are unchanged.
--
-- Who can do what:
--  * Employees, site managers: unchanged; they see their own urgent requests.
--  * MD / Directors: see and decide urgent requests as before.
--  * Travel Desk: sees an urgent request only after both approvals (or once it
--    is rejected or cancelled); never before.
--
-- Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. The Travel Desk does not see a waiting urgent request
-- ---------------------------------------------------------------------------
create or replace function private.hidden_from_desk(p_urgent boolean, p_status public.request_status)
returns boolean
language sql stable
set search_path = ''
as $$
  select coalesce(p_urgent, false) and p_status = 'pending'
         and private.current_app_role()::text is not distinct from 'company_admin'
$$;
revoke all on function private.hidden_from_desk(boolean, public.request_status) from public, anon;
grant execute on function private.hidden_from_desk(boolean, public.request_status) to authenticated, service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    grant execute on function private.hidden_from_desk(boolean, public.request_status) to trapple_definer;
  end if;
end;
$$;

-- Restrictive: added on top of the existing rules, never widens them.
drop policy if exists travel_requests_urgent_select on public.travel_requests;
create policy travel_requests_urgent_select on public.travel_requests
  as restrictive for select to authenticated
  using (not private.hidden_from_desk(is_urgent, status));

drop policy if exists travel_requests_urgent_update on public.travel_requests;
create policy travel_requests_urgent_update on public.travel_requests
  as restrictive for update to authenticated
  using (not private.hidden_from_desk(is_urgent, status));

drop policy if exists travel_requests_urgent_delete on public.travel_requests;
create policy travel_requests_urgent_delete on public.travel_requests
  as restrictive for delete to authenticated
  using (not private.hidden_from_desk(is_urgent, status));

-- ---------------------------------------------------------------------------
-- 2. Notifications: waiting urgent requests reach only the MD and Directors
-- ---------------------------------------------------------------------------
-- The MD and the Directors of a company (like notify_staff_ids, without the
-- Travel Desk).
create or replace function private.notify_director_ids(p_company uuid)
returns uuid[]
language sql stable
set search_path = ''
as $$
  select coalesce(array_agg(p.id), '{}')
    from public.profiles p
   where p.company_id = p_company
     and p.active
     and p.user_id is not null
     and p.role::text = 'admin'
$$;
revoke all on function private.notify_director_ids(uuid) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    grant execute on function private.notify_director_ids(uuid) to trapple_definer;
  end if;
end;
$$;

-- Same as 20261203220000_one_time_travellers.sql, except where marked "Urgent".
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
    -- Urgent: the MD and Directors get "Urgent trip: needs the MD and a
    -- Director" (notify_on_urgent); the Travel Desk is not told yet.
    if not (new.is_urgent and new.status = 'pending') then
      perform private.notify_people(v_staff, 'request_submitted', 'New travel request',
        concat_ws(' · ', v_name, v_route), '/travel/approvals', 'travel_request', v_id);
    end if;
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
      -- Urgent and still waiting: only the MD and Directors knew about it.
      perform private.notify_people(
        case when old.is_urgent and old.status = 'pending'
             then private.notify_director_ids(new.company_id) else v_staff end,
        'booking_cancelled', 'Travel request cancelled',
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
revoke all on function private.notify_on_request() from public, anon, authenticated;

-- Functions run as the limited definer role, like the others.
do $$
declare r record;
begin
  if not exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    return;
  end if;
  grant create on schema public, private to trapple_definer;
  for r in
    select p.oid::regprocedure as fn
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private')
       and p.prosecdef
       and pg_get_userbyid(p.proowner) <> 'trapple_definer'
       and (n.nspname || '.' || p.proname) <> all (private.owner_kept_functions())
  loop
    execute format('alter function %s owner to trapple_definer', r.fn);
  end loop;
  revoke create on schema public, private from trapple_definer;
end;
$$;

notify pgrst, 'reload schema';

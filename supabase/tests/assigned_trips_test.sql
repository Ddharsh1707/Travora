-- =============================================================================
-- Assigned trips (20261203180000_assigned_trips.sql)
-- The Travel Desk or Director assigns a trip to several employees; each one
-- accepts or declines their own; the right people are told; nobody can write
-- the assignment columns directly. Runs in a transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
begin;

create schema at;
grant usage on schema at to authenticated, anon;
create function at.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function at.throws(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok - % (blocked: %)', label, sqlerrm; return; end;
  raise exception 'FAIL: % (statement succeeded)', label;
end $$;
create function at.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
create function at.count(p uuid, k text) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from public.notifications where recipient_id = p and kind = k
$$;
create function at.req(p uuid) returns public.travel_requests language sql security definer set search_path = '' as $$
  select * from public.travel_requests where employee_id = p order by created_at desc limit 1
$$;
create function at.guest(n text) returns public.profiles language sql security definer set search_path = '' as $$
  select * from public.profiles where full_name = n
$$;
grant execute on all functions in schema at to authenticated, anon;

insert into public.profiles (id, employee_id, full_name, email, department, role) values
  ('85000000-0000-0000-0000-0000000000a1', 'ATDR', 'Asha Director', 'atdr@x.example', 'Management', 'admin'),
  ('85000000-0000-0000-0000-0000000000c1', 'ATDK', 'Arjun Desk',    'atdk@x.example', 'Admin',      'company_admin'),
  ('85000000-0000-0000-0000-0000000000e1', 'ATE1', 'Bala Krishna',  'ate1@x.example', 'Projects',   'employee'),
  ('85000000-0000-0000-0000-0000000000e2', 'ATE2', 'Chitra Nair',   'ate2@x.example', 'Projects',   'employee'),
  ('85000000-0000-0000-0000-0000000000e3', 'ATE3', 'Dev Patel',     'ate3@x.example', 'Finance',    'employee');
insert into auth.users (id, email, email_confirmed_at) values
  ('95000000-0000-0000-0000-0000000000a1', 'atdr@x.example', now()),
  ('95000000-0000-0000-0000-0000000000c1', 'atdk@x.example', now()),
  ('95000000-0000-0000-0000-0000000000e1', 'ate1@x.example', now()),
  ('95000000-0000-0000-0000-0000000000e2', 'ate2@x.example', now()),
  ('95000000-0000-0000-0000-0000000000e3', 'ate3@x.example', now());

set local role authenticated;

-- ---------------------------------------------------------------------------
-- 1. The Travel Desk assigns one trip to two employees
-- ---------------------------------------------------------------------------
select at.login('95000000-0000-0000-0000-0000000000c1');
select at.ok(public.assign_trip(
  array['85000000-0000-0000-0000-0000000000e1', '85000000-0000-0000-0000-0000000000e2']::uuid[],
  '{"origin": "Hyderabad", "destination": "Paradip", "departure_date": "2026-12-20", "return_date": "2026-12-24",
    "purpose": "Shutdown support at the terminal", "travel_type": "train", "project_name": "Paradip Terminal",
    "hotel_required": true, "hotel_city": "Paradip", "hotel_check_in": "2026-12-20", "hotel_check_out": "2026-12-24"}'::jsonb) = 2,
  'desk: one trip assigned to two people');

-- A trip the Travel Desk assigns waits for the MD (20261204220000_md_approval_before_ticketing.sql)
select at.ok((select status = 'pending' and assignment_status = 'awaiting' and assigned_by_name = 'Arjun Desk'
                     and decided_by_role is null and md_approved_at is null and hotel_city = 'Paradip'
                from at.req('85000000-0000-0000-0000-0000000000e1')),
  'each person gets a request pending MD approval, waiting for them, with the hotel');
select at.ok((select (at.req('85000000-0000-0000-0000-0000000000e1')).assignment_group
                   = (at.req('85000000-0000-0000-0000-0000000000e2')).assignment_group),
  'both requests share one assignment group');
select at.ok(at.count('85000000-0000-0000-0000-0000000000e1', 'trip_assigned') = 1, 'employee told: please accept or decline');
select at.ok(at.count('85000000-0000-0000-0000-0000000000e1', 'request_submitted') = 0, 'employee not also told "raised for you"');
select at.ok(at.count('85000000-0000-0000-0000-0000000000a1', 'trip_assigned') = 2, 'Director told about both');
select at.ok(at.count('85000000-0000-0000-0000-0000000000a1', 'request_submitted') = 0, 'Director not asked to decide it');
select at.ok(at.count('85000000-0000-0000-0000-0000000000c1', 'trip_assigned') = 0, 'the desk is not told about its own action');

-- A cab (20261203210000_assign_trip_cab.sql)
select at.ok(public.assign_trip(array['85000000-0000-0000-0000-0000000000e3']::uuid[],
  '{"origin": "Hyderabad", "destination": "Kakinada", "departure_date": "2026-12-21", "purpose": "Site survey",
    "cab_required": true, "cab_details": "Rajahmundry airport to site office, 7 am"}'::jsonb) = 1,
  'desk: trip with a cab assigned');
select at.ok((select cab_required and cab_details = 'Rajahmundry airport to site office, 7 am'
                from at.req('85000000-0000-0000-0000-0000000000e3')), 'the cab and where/when are saved');
select at.ok((select not cab_required and cab_details is null from at.req('85000000-0000-0000-0000-0000000000e2')),
  'no cab asked for: none recorded');
reset role;
delete from public.approvals where request_id = (at.req('85000000-0000-0000-0000-0000000000e3')).id;
delete from public.travel_requests where id = (at.req('85000000-0000-0000-0000-0000000000e3')).id;
set local role authenticated;
select at.login('95000000-0000-0000-0000-0000000000c1');

-- One-time travellers (20261203220000_one_time_travellers.sql)
select at.ok(public.assign_trip(array['85000000-0000-0000-0000-0000000000e3']::uuid[],
  '{"origin": "Hyderabad", "destination": "Vizag", "departure_date": "2026-12-22", "purpose": "Inspection",
    "guests": [{"name": "Ramesh Gupta (Consultant)", "phone": "+91 98480 11111"}, {"name": "Lakshmi Rao"}]}'::jsonb) = 3,
  'desk: one employee and two one-time travellers');
select at.ok((select workforce_type = 'temporary_worker' and user_id is null and employee_id like 'ONE-%' and contact_phone = '+91 98480 11111'
                from at.guest('Ramesh Gupta (Consultant)')),
  'a typed name becomes a temporary worker with no login');
select at.ok((select assignment_status = 'not_asked' and status = 'pending' from at.req((at.guest('Lakshmi Rao')).id)),
  'no login: not asked to accept, waits for the MD');
select at.ok((select assignment_status = 'awaiting' from at.req('85000000-0000-0000-0000-0000000000e3')),
  'the employee with a login is still asked');
select at.ok(at.count('85000000-0000-0000-0000-0000000000a1', 'request_submitted') = 0,
  'Director is told "trip assigned", not asked to decide');

-- The same name again reuses the record; a permanent employee's name is never taken over
select at.ok(public.assign_trip(array[]::uuid[],
  '{"origin": "Vizag", "destination": "Hyderabad", "departure_date": "2026-12-26", "purpose": "Return",
    "guests": [{"name": "  lakshmi rao "}, {"name": "Bala Krishna"}]}'::jsonb) = 2,
  'desk: only one-time travellers this time');
select at.ok((select count(*) = 1 from public.profiles where lower(full_name) = 'lakshmi rao'), 'Lakshmi was not added twice');
select at.ok((select count(*) = 2 from public.profiles where full_name = 'Bala Krishna'),
  'a typed name matching a permanent employee makes a separate one-time record');
select at.throws($$select public.assign_trip(array[]::uuid[],
  '{"origin": "A", "destination": "B", "departure_date": "2026-12-20", "purpose": "Visit", "guests": [{"name": " "}]}'::jsonb)$$,
  'desk: a blank name is refused');
select at.throws($$select public.assign_trip(array[]::uuid[],
  '{"origin": "A", "destination": "B", "departure_date": "2026-12-20", "purpose": "Visit", "guests": [{"name": "Kiran", "phone": "call me"}]}'::jsonb)$$,
  'desk: a bad phone number is refused');
reset role;
delete from public.approvals where request_id in (select id from public.travel_requests where assignment_group is not null
  and employee_id in (select id from public.profiles where employee_id like 'ONE-%' or id = '85000000-0000-0000-0000-0000000000e3'));
delete from public.travel_requests where assignment_group is not null
  and employee_id in (select id from public.profiles where employee_id like 'ONE-%' or id = '85000000-0000-0000-0000-0000000000e3');
set local role authenticated;
select at.login('95000000-0000-0000-0000-0000000000c1');

-- What the desk may not do
-- A merged-away (or left) record cannot be given a trip
reset role;
update public.profiles set active = false where id = '85000000-0000-0000-0000-0000000000e3';
set local role authenticated;
select at.login('95000000-0000-0000-0000-0000000000c1');
select at.throws($$select public.assign_trip(array['85000000-0000-0000-0000-0000000000e3']::uuid[],
  '{"origin": "A", "destination": "B", "departure_date": "2026-12-20", "purpose": "Visit"}'::jsonb)$$,
  'desk: cannot assign a trip to someone who has left');
reset role;
update public.profiles set active = true where id = '85000000-0000-0000-0000-0000000000e3';
set local role authenticated;
select at.login('95000000-0000-0000-0000-0000000000c1');
select at.throws($$select public.assign_trip(array['85000000-0000-0000-0000-0000000000c1']::uuid[],
  '{"origin": "A", "destination": "B", "departure_date": "2026-12-20", "purpose": "Visit"}'::jsonb)$$,
  'desk: cannot assign a trip to itself');
select at.throws($$select public.assign_trip(array[]::uuid[],
  '{"origin": "A", "destination": "B", "departure_date": "2026-12-20", "purpose": "Visit"}'::jsonb)$$,
  'desk: has to choose someone');
select at.throws($$select public.assign_trip(array['85000000-0000-0000-0000-0000000000e3']::uuid[],
  '{"origin": "A", "destination": "B", "departure_date": "2026-12-20", "return_date": "2026-12-10", "purpose": "Visit"}'::jsonb)$$,
  'desk: return before the travel date is refused');

-- The Director may assign to anyone, including the Travel Desk
select at.login('95000000-0000-0000-0000-0000000000a1');
select at.ok(public.assign_trip(array['85000000-0000-0000-0000-0000000000c1']::uuid[],
  '{"origin": "Hyderabad", "destination": "Chennai", "departure_date": "2026-12-15", "purpose": "Vendor meeting"}'::jsonb) = 1,
  'Director: can assign a trip to the Travel Desk');
select at.ok((select decided_by_role = 'CEO' and status = 'approved' and md_approved_at is not null
                from at.req('85000000-0000-0000-0000-0000000000c1')), 'decided by the Director: counts as MD approved');

-- An employee cannot assign trips
select at.login('95000000-0000-0000-0000-0000000000e3');
select at.throws($$select public.assign_trip(array['85000000-0000-0000-0000-0000000000e1']::uuid[],
  '{"origin": "A", "destination": "B", "departure_date": "2026-12-20", "purpose": "Visit"}'::jsonb)$$,
  'employee: cannot assign trips');

-- Nobody writes the assignment columns directly
insert into public.travel_requests (employee_id, origin, destination, departure_date, purpose, assignment_status, assigned_by_name)
values ('85000000-0000-0000-0000-0000000000e3', 'Hyderabad', 'Vizag', '2026-12-28', 'Audit', 'accepted', 'Fake Desk');
select at.ok((select assignment_status is null and assigned_by_name is null and status = 'pending'
                from at.req('85000000-0000-0000-0000-0000000000e3')),
  'employee: an own request cannot pretend to be assigned');

select at.login('95000000-0000-0000-0000-0000000000c1');
update public.travel_requests set assignment_status = 'accepted'
 where employee_id = '85000000-0000-0000-0000-0000000000e2';
select at.ok((select assignment_status = 'awaiting' from at.req('85000000-0000-0000-0000-0000000000e2')),
  'desk: cannot mark a trip accepted for the employee');

-- ---------------------------------------------------------------------------
-- 2. Employees answer
-- ---------------------------------------------------------------------------
select at.login('95000000-0000-0000-0000-0000000000e1');
select at.ok((select assignment_status = 'accepted' and status = 'pending'
                from public.respond_to_trip((at.req('85000000-0000-0000-0000-0000000000e1')).id, true, 'Will be there')),
  'Bala accepts while it waits for the MD: still pending');
select at.ok(at.count('85000000-0000-0000-0000-0000000000c1', 'trip_accepted') = 1, 'desk told it was accepted');
select at.ok(at.count('85000000-0000-0000-0000-0000000000a1', 'trip_accepted') = 1, 'Director told it was accepted');
select at.throws(format('select public.respond_to_trip(%L, false, %L)', (at.req('85000000-0000-0000-0000-0000000000e1')).id, 'Changed my mind'),
  'Bala: cannot answer twice');
select at.throws(format('select public.respond_to_trip(%L, true)', (at.req('85000000-0000-0000-0000-0000000000e2')).id),
  'Bala: cannot answer Chitra''s trip');

select at.login('95000000-0000-0000-0000-0000000000e2');
select at.throws(format('select public.respond_to_trip(%L, false, %L)', (at.req('85000000-0000-0000-0000-0000000000e2')).id, ''),
  'Chitra: declining needs a reason');
select at.ok((select assignment_status = 'declined' and status = 'cancelled' and assignment_reply = 'On leave that week'
                from public.respond_to_trip((at.req('85000000-0000-0000-0000-0000000000e2')).id, false, 'On leave that week')),
  'Chitra declines: request cancelled, reason kept');
select at.ok(at.count('85000000-0000-0000-0000-0000000000c1', 'trip_declined') = 1, 'desk told it was declined');
select at.ok(at.count('85000000-0000-0000-0000-0000000000c1', 'booking_cancelled') = 0, 'no second "cancelled" message for the decline');

-- An ordinary request is not something to accept or decline
select at.login('95000000-0000-0000-0000-0000000000e3');
select at.throws(format('select public.respond_to_trip(%L, true)', (at.req('85000000-0000-0000-0000-0000000000e3')).id),
  'Dev: his own request is not an assigned trip');

-- Signed-out visitors can do nothing
reset role;
set local role anon;
select at.throws($$select public.assign_trip(array[]::uuid[], '{}'::jsonb)$$, 'anon: cannot assign');
select at.throws($$select public.respond_to_trip(gen_random_uuid(), true)$$, 'anon: cannot answer');

rollback;

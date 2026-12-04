-- =============================================================================
-- Urgent trips go only to the MD and Directors until both approve
-- (20261205090000_urgent_trips_director_only.sql)
-- The Travel Desk cannot see, change or be told about a waiting urgent request;
-- after both approvals it reaches the Travel Desk for ticketing as usual.
-- Runs in a transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
begin;

create schema ud;
grant usage on schema ud to authenticated, anon;
create function ud.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function ud.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
create function ud.d(n int) returns date language sql stable as $$
  select (now() at time zone 'Asia/Kolkata')::date + n
$$;
create function ud.req(p_id uuid) returns public.travel_requests language sql security definer set search_path = '' as $$
  select * from public.travel_requests where id = p_id
$$;
create function ud.count(p uuid, k text, e text) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from public.notifications where recipient_id = p and kind = k and entity_id = e
$$;
grant execute on all functions in schema ud to authenticated, anon;

insert into public.profiles (id, employee_id, full_name, email, department, role) values
  ('89000000-0000-0000-0000-0000000000a1', 'VMD1', 'Vani MD',       'vmd1@x.example', 'Management', 'admin'),
  ('89000000-0000-0000-0000-0000000000a2', 'VDR2', 'Vikram Dir',    'vdr2@x.example', 'Management', 'admin'),
  ('89000000-0000-0000-0000-0000000000c1', 'VDSK', 'Vimala Desk',   'vdsk@x.example', 'Admin',      'company_admin'),
  ('89000000-0000-0000-0000-0000000000e1', 'VE01', 'Vasu Fitter',   've01@x.example', 'Site',       'employee'),
  ('89000000-0000-0000-0000-0000000000b1', 'VS01', 'Venu Site',     'vs01@x.example', 'Site',       'site_manager');
insert into auth.users (id, email, email_confirmed_at) values
  ('99000000-0000-0000-0000-0000000000a1', 'vmd1@x.example', now()),
  ('99000000-0000-0000-0000-0000000000a2', 'vdr2@x.example', now()),
  ('99000000-0000-0000-0000-0000000000c1', 'vdsk@x.example', now()),
  ('99000000-0000-0000-0000-0000000000e1', 've01@x.example', now()),
  ('99000000-0000-0000-0000-0000000000b1', 'vs01@x.example', now());

set local role authenticated;

-- Three requests: urgent from an employee, urgent from a site manager, and a normal one
select ud.login('99000000-0000-0000-0000-0000000000e1');
insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type) values
  ('a9000000-0000-0000-0000-000000000001', '89000000-0000-0000-0000-0000000000e1', 'Kakinada', 'Chennai', ud.d(2),  'Urgent visit', 'flight'),
  ('a9000000-0000-0000-0000-000000000002', '89000000-0000-0000-0000-0000000000e1', 'Kakinada', 'Delhi',   ud.d(30), 'Normal trip', 'flight');
select ud.login('99000000-0000-0000-0000-0000000000b1');
insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type) values
  ('a9000000-0000-0000-0000-000000000003', '89000000-0000-0000-0000-0000000000b1', 'Paradip', 'Pune', ud.d(5), 'Site emergency', 'train');

-- ---------------------------------------------------------------------------
-- 1. While waiting: only the MD and Directors see and hear about it
-- ---------------------------------------------------------------------------
select ud.login('99000000-0000-0000-0000-0000000000c1');
select ud.ok((select count(*) from public.travel_requests where id::text like 'a9000000-%') = 1
         and exists (select 1 from public.travel_requests where id = 'a9000000-0000-0000-0000-000000000002'),
  'Travel Desk: sees the normal request but neither waiting urgent request');
select ud.ok((public.ceo_dashboard() ->> 'pending_travel_requests')::int
             = (select count(*) from public.travel_requests where status = 'pending'),
  'Travel Desk: the dashboard count leaves the urgent ones out too');
update public.travel_requests set purpose = 'Changed by desk' where id = 'a9000000-0000-0000-0000-000000000001';
select ud.ok((select purpose = 'Urgent visit' from ud.req('a9000000-0000-0000-0000-000000000001')),
  'Travel Desk: cannot change a waiting urgent request');
select ud.ok(ud.count('89000000-0000-0000-0000-0000000000c1', 'request_submitted', 'a9000000-0000-0000-0000-000000000001') = 0
         and ud.count('89000000-0000-0000-0000-0000000000c1', 'request_submitted', 'a9000000-0000-0000-0000-000000000003') = 0
         and ud.count('89000000-0000-0000-0000-0000000000c1', 'request_urgent', 'a9000000-0000-0000-0000-000000000001') = 0,
  'Travel Desk: not told about urgent requests');
select ud.ok(ud.count('89000000-0000-0000-0000-0000000000c1', 'request_submitted', 'a9000000-0000-0000-0000-000000000002') = 1,
  'Travel Desk: still told about the normal request');

select ud.login('99000000-0000-0000-0000-0000000000a1');
select ud.ok((select count(*) from public.travel_requests where id::text like 'a9000000-%') = 3,
  'MD: sees all three, the urgent ones included');
select ud.ok(ud.count('89000000-0000-0000-0000-0000000000a1', 'request_urgent', 'a9000000-0000-0000-0000-000000000001') = 1
         and ud.count('89000000-0000-0000-0000-0000000000a2', 'request_urgent', 'a9000000-0000-0000-0000-000000000003') = 1,
  'MD and Director: told about each urgent request');
select ud.ok(ud.count('89000000-0000-0000-0000-0000000000a1', 'request_submitted', 'a9000000-0000-0000-0000-000000000001') = 0,
  'MD: one urgent notice, not a second "new request" one');

select ud.login('99000000-0000-0000-0000-0000000000e1');
select ud.ok((select count(*) from public.travel_requests) = 2, 'employee: still sees their own two requests');

-- ---------------------------------------------------------------------------
-- 2. After both approvals it reaches the Travel Desk for ticketing
-- ---------------------------------------------------------------------------
select ud.login('99000000-0000-0000-0000-0000000000a2');
select public.decide_travel_request('a9000000-0000-0000-0000-000000000001', 'approved', 'ok');
select ud.login('99000000-0000-0000-0000-0000000000c1');
select ud.ok(not exists (select 1 from public.travel_requests where id = 'a9000000-0000-0000-0000-000000000001'),
  'Travel Desk: one approval is not enough to see it');
select ud.login('99000000-0000-0000-0000-0000000000a1');
select public.decide_travel_request('a9000000-0000-0000-0000-000000000001', 'approved', 'Go');

select ud.login('99000000-0000-0000-0000-0000000000c1');
select ud.ok((select status = 'approved' from public.travel_requests where id = 'a9000000-0000-0000-0000-000000000001'),
  'Travel Desk: sees it once both have approved');
select ud.ok(ud.count('89000000-0000-0000-0000-0000000000c1', 'request_approved', 'a9000000-0000-0000-0000-000000000001') = 1,
  'Travel Desk: told it is ready to book');
insert into public.documents (employee_id, travel_request_id, document_type, storage_path, original_filename, mime_type)
values ('89000000-0000-0000-0000-0000000000e1', 'a9000000-0000-0000-0000-000000000001', 'flight_ticket',
  '89000000-0000-0000-0000-0000000000e1/b9000000-0000-0000-0000-000000000001.pdf', 'ticket.pdf', 'application/pdf');
select ud.ok(true, 'Travel Desk: adds the ticket after both approvals');

-- ---------------------------------------------------------------------------
-- 3. Cancelled while waiting: only the MD and Directors are told
-- ---------------------------------------------------------------------------
select ud.login('99000000-0000-0000-0000-0000000000b1');
update public.travel_requests set status = 'cancelled' where id = 'a9000000-0000-0000-0000-000000000003';
select ud.ok(ud.count('89000000-0000-0000-0000-0000000000a1', 'booking_cancelled', 'a9000000-0000-0000-0000-000000000003') = 1
         and ud.count('89000000-0000-0000-0000-0000000000c1', 'booking_cancelled', 'a9000000-0000-0000-0000-000000000003') = 0,
  'cancelled urgent request: MD told, Travel Desk not');

rollback;

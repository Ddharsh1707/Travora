-- =============================================================================
-- The MD must approve before ticketing (20261204220000_md_approval_before_ticketing.sql)
-- Only the MD (Director, role 'admin') approves or rejects. The Travel Desk
-- cannot approve, add a ticket or record a booking before the MD approves,
-- by any route. Who decided and when is recorded. Old requests are handled.
-- Runs in a transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
begin;

create schema md;
grant usage on schema md to authenticated, anon;
create function md.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function md.throws(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok - % (blocked: %)', label, sqlerrm; return; end;
  raise exception 'FAIL: % (statement succeeded)', label;
end $$;
create function md.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
-- Read as the database owner, whatever the caller can see.
create function md.req(p_id uuid) returns public.travel_requests language sql security definer set search_path = '' as $$
  select * from public.travel_requests where id = p_id
$$;
create function md.count(p uuid, k text) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from public.notifications where recipient_id = p and kind = k
$$;
create function md.audits(a text, e text) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from public.audit_logs where action = a and entity_id = e
$$;
grant execute on all functions in schema md to authenticated, anon;

insert into public.profiles (id, employee_id, full_name, email, department, role) values
  ('87000000-0000-0000-0000-0000000000a1', 'MDIR', 'Mohan Director', 'mdir@x.example', 'Management', 'admin'),
  ('87000000-0000-0000-0000-0000000000c1', 'MDSK', 'Meena Desk',     'mdsk@x.example', 'Admin',      'company_admin'),
  ('87000000-0000-0000-0000-0000000000e1', 'ME01', 'Ravi Fitter',    'me01@x.example', 'Site',       'employee'),
  ('87000000-0000-0000-0000-0000000000e2', 'ME02', 'Sita Welder',    'me02@x.example', 'Site',       'employee');
insert into auth.users (id, email, email_confirmed_at) values
  ('97000000-0000-0000-0000-0000000000a1', 'mdir@x.example', now()),
  ('97000000-0000-0000-0000-0000000000c1', 'mdsk@x.example', now()),
  ('97000000-0000-0000-0000-0000000000e1', 'me01@x.example', now()),
  ('97000000-0000-0000-0000-0000000000e2', 'me02@x.example', now());

set local role authenticated;

-- ---------------------------------------------------------------------------
-- 1. A new request waits for the MD
-- ---------------------------------------------------------------------------
select md.login('97000000-0000-0000-0000-0000000000e1');
insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type,
                                    status, md_approved_at, md_approved_by_name, md_approval_skipped) values
  ('a7000000-0000-0000-0000-000000000001', '87000000-0000-0000-0000-0000000000e1', 'Kakinada', 'Chennai', current_date + 14, 'Going home', 'flight',
   'approved', now(), 'Me', true),
  ('a7000000-0000-0000-0000-000000000002', '87000000-0000-0000-0000-0000000000e1', 'Kakinada', 'Vizag',   current_date + 16, 'Audit', 'train',
   'pending', null, null, false);
select md.ok((select status = 'pending' and md_approved_at is null and md_approved_by_name is null and not md_approval_skipped
                from md.req('a7000000-0000-0000-0000-000000000001')),
  'employee: a new request starts at Pending MD approval and cannot claim MD approval');
select md.ok(md.count('87000000-0000-0000-0000-0000000000a1', 'request_submitted') = 2, 'MD: told about both new requests');
select md.throws($$select public.decide_travel_request('a7000000-0000-0000-0000-000000000001', 'approved')$$,
  'employee: cannot approve');

-- ---------------------------------------------------------------------------
-- 2. The Travel Desk cannot approve, ticket or book before the MD
-- ---------------------------------------------------------------------------
select md.login('97000000-0000-0000-0000-0000000000c1');
select md.throws($$select public.decide_travel_request('a7000000-0000-0000-0000-000000000001', 'approved', 'Book it')$$,
  'Travel Desk: cannot approve (Director access does not count as the MD)');
select md.throws($$select public.decide_travel_request('a7000000-0000-0000-0000-000000000001', 'rejected', 'No')$$,
  'Travel Desk: cannot reject');
select md.throws($$update public.travel_requests set status = 'approved' where id = 'a7000000-0000-0000-0000-000000000001'$$,
  'Travel Desk: cannot set the status to approved directly');
select md.throws($$update public.travel_requests set status = 'booked' where id = 'a7000000-0000-0000-0000-000000000001'$$,
  'Travel Desk: cannot mark it booked directly');
update public.travel_requests set md_approved_at = now(), md_approved_by_name = 'Fake', md_approval_skipped = true
 where id = 'a7000000-0000-0000-0000-000000000001';
select md.ok((select md_approved_at is null and md_approved_by_name is null and not md_approval_skipped
                from md.req('a7000000-0000-0000-0000-000000000001')),
  'Travel Desk: cannot write the MD approval columns');
select md.throws($$insert into public.documents (employee_id, travel_request_id, document_type, storage_path, original_filename, mime_type)
  values ('87000000-0000-0000-0000-0000000000e1', 'a7000000-0000-0000-0000-000000000001', 'flight_ticket',
  '87000000-0000-0000-0000-0000000000e1/b7000000-0000-0000-0000-000000000001.pdf', 'early.pdf', 'application/pdf')$$,
  'Travel Desk: no ticket before the MD approves');
select md.throws($$insert into public.travel_records (employee_id, request_id, origin, destination, departure_date, amount, booking_type, booking_reference)
  values ('87000000-0000-0000-0000-0000000000e1', 'a7000000-0000-0000-0000-000000000001', 'Kakinada', 'Chennai', current_date + 4, 5000, 'flight', 'EARLY1')$$,
  'Travel Desk: no booking before the MD approves');
-- A trip booked without a request, then linked to it later, is refused too
insert into public.travel_records (id, employee_id, origin, destination, departure_date, amount, booking_type, booking_reference)
values ('c7000000-0000-0000-0000-000000000001', '87000000-0000-0000-0000-0000000000e1', 'Kakinada', 'Chennai', current_date + 4, 5000, 'flight', 'LATER1');
select md.throws($$update public.travel_records set request_id = 'a7000000-0000-0000-0000-000000000001'
                    where id = 'c7000000-0000-0000-0000-000000000001'$$,
  'Travel Desk: cannot link a booking to the request before the MD approves');
-- A request the desk writes in itself, already approved, still waits
insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type, status)
values ('a7000000-0000-0000-0000-000000000003', '87000000-0000-0000-0000-0000000000e2', 'Kakinada', 'Delhi', current_date + 8, 'Training', 'flight', 'approved');
select md.ok((select status = 'pending' and md_approved_at is null from md.req('a7000000-0000-0000-0000-000000000003')),
  'Travel Desk: a request created as approved is moved to Pending MD approval');
-- A trip the desk assigns waits for the MD as well
select md.ok(public.assign_trip(array['87000000-0000-0000-0000-0000000000e2']::uuid[],
  '{"origin": "Kakinada", "destination": "Pune", "departure_date": "2026-12-29", "purpose": "Shutdown"}'::jsonb) = 1,
  'Travel Desk: assigns a trip');
select md.ok((select status = 'pending' and assignment_status = 'awaiting' and md_approved_at is null and decided_by is null
                from public.travel_requests where purpose = 'Shutdown'),
  'Travel Desk: an assigned trip waits for the MD');
select md.throws(format($$insert into public.documents (employee_id, travel_request_id, document_type, storage_path, original_filename, mime_type)
  values ('87000000-0000-0000-0000-0000000000e2', %L, 'flight_ticket',
  '87000000-0000-0000-0000-0000000000e2/b7000000-0000-0000-0000-000000000002.pdf', 'assigned.pdf', 'application/pdf')$$,
  (select id from public.travel_requests where purpose = 'Shutdown')),
  'Travel Desk: no ticket on an assigned trip before the MD approves');

-- The employee may still accept the assigned trip while it waits
select md.login('97000000-0000-0000-0000-0000000000e2');
select md.ok((select assignment_status = 'accepted' and status = 'pending'
                from public.respond_to_trip((select id from public.travel_requests where purpose = 'Shutdown'), true)),
  'employee: accepts an assigned trip; it still waits for the MD');

-- ---------------------------------------------------------------------------
-- 3. The MD approves: who and when are recorded, ticketing opens
-- ---------------------------------------------------------------------------
select md.login('97000000-0000-0000-0000-0000000000a1');
select public.decide_travel_request('a7000000-0000-0000-0000-000000000001', 'approved', 'Go ahead');
select md.ok((select status = 'approved' and md_approved_by = '87000000-0000-0000-0000-0000000000a1'
                     and md_approved_by_name = 'Mohan Director' and md_approved_at is not null
                     and decided_by = '87000000-0000-0000-0000-0000000000a1' and decided_at is not null
                     and decision_comment = 'Go ahead'
                from md.req('a7000000-0000-0000-0000-000000000001')),
  'MD: approval saved with who, when and the comment');
select md.ok((select count(*) = 1 from public.approvals where request_id = 'a7000000-0000-0000-0000-000000000001' and status = 'approved'),
  'MD: approval is in the approval history');
select md.ok(md.audits('md_approved_request', 'a7000000-0000-0000-0000-000000000001') = 1, 'MD: approval is in the audit log');
select md.ok(md.count('87000000-0000-0000-0000-0000000000e1', 'request_approved') = 1, 'employee told it was approved');
select md.ok(md.count('87000000-0000-0000-0000-0000000000c1', 'request_approved') = 1, 'Travel Desk told it is ready to book');
select md.throws($$select public.decide_travel_request('a7000000-0000-0000-0000-000000000001', 'rejected', 'Changed my mind')$$,
  'MD: cannot decide the same request twice');
select public.decide_travel_request((select id from public.travel_requests where purpose = 'Shutdown'), 'approved');
select md.ok((select status = 'approved' and assignment_status = 'accepted' and md_approved_at is not null
                from public.travel_requests where purpose = 'Shutdown'),
  'MD: approves the assigned trip; the employee''s answer is kept');

select md.login('97000000-0000-0000-0000-0000000000c1');
insert into public.documents (employee_id, travel_request_id, document_type, storage_path, original_filename, mime_type)
values ('87000000-0000-0000-0000-0000000000e1', 'a7000000-0000-0000-0000-000000000001', 'flight_ticket',
  '87000000-0000-0000-0000-0000000000e1/b7000000-0000-0000-0000-000000000003.pdf', 'ticket.pdf', 'application/pdf');
select md.ok((select count(*) = 1 from public.documents where travel_request_id = 'a7000000-0000-0000-0000-000000000001'),
  'Travel Desk: adds the ticket once the MD has approved');
insert into public.travel_records (employee_id, request_id, origin, destination, departure_date, amount, booking_type, booking_reference)
values ('87000000-0000-0000-0000-0000000000e1', 'a7000000-0000-0000-0000-000000000001', 'Kakinada', 'Chennai', current_date + 4, 5000, 'flight', 'PNRMD1');
select md.ok((select status = 'booked' from md.req('a7000000-0000-0000-0000-000000000001')),
  'Travel Desk: records the booking; the request is booked');

-- ---------------------------------------------------------------------------
-- 4. The MD rejects: reason recorded, employee told, ticketing stays closed
-- ---------------------------------------------------------------------------
select md.login('97000000-0000-0000-0000-0000000000a1');
select md.throws($$select public.decide_travel_request('a7000000-0000-0000-0000-000000000002', 'rejected', '  ')$$,
  'MD: a rejection needs a reason');
select public.decide_travel_request('a7000000-0000-0000-0000-000000000002', 'rejected', 'Use a video call');
select md.ok((select status = 'rejected' and decided_by = '87000000-0000-0000-0000-0000000000a1' and decided_by_name = 'Mohan Director'
                     and decided_at is not null and decision_comment = 'Use a video call' and md_approved_at is null
                from md.req('a7000000-0000-0000-0000-000000000002')),
  'MD: rejection saved with who, when and why');
select md.ok(md.audits('md_rejected_request', 'a7000000-0000-0000-0000-000000000002') = 1, 'MD: rejection is in the audit log');
select md.ok(md.count('87000000-0000-0000-0000-0000000000e1', 'request_rejected') = 1, 'employee told it was rejected');
select md.ok((select body like '%Use a video call' from public.notifications where kind = 'request_rejected'
                and recipient_id = '87000000-0000-0000-0000-0000000000e1') is null,
  'MD cannot read the employee''s inbox');

select md.login('97000000-0000-0000-0000-0000000000c1');
select md.throws($$insert into public.documents (employee_id, travel_request_id, document_type, storage_path, original_filename, mime_type)
  values ('87000000-0000-0000-0000-0000000000e1', 'a7000000-0000-0000-0000-000000000002', 'train_ticket',
  '87000000-0000-0000-0000-0000000000e1/b7000000-0000-0000-0000-000000000004.pdf', 'rejected.pdf', 'application/pdf')$$,
  'Travel Desk: no ticket on a rejected request');
select md.throws($$update public.travel_requests set status = 'booked' where id = 'a7000000-0000-0000-0000-000000000002'$$,
  'Travel Desk: cannot book a rejected request');

select md.login('97000000-0000-0000-0000-0000000000e1');
select md.ok((select body like '%Use a video call' from public.notifications where kind = 'request_rejected'),
  'employee: the reason is in the message');

-- ---------------------------------------------------------------------------
-- 5. The MD's own request, and the MD assigning a trip
-- ---------------------------------------------------------------------------
select md.login('97000000-0000-0000-0000-0000000000a1');
insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type)
values ('a7000000-0000-0000-0000-000000000004', '87000000-0000-0000-0000-0000000000a1', 'Hyderabad', 'Delhi', current_date + 9, 'Board meeting', 'flight');
select md.throws($$select public.decide_travel_request('a7000000-0000-0000-0000-000000000004', 'approved')$$,
  'MD: cannot approve their own request');
select md.ok(public.assign_trip(array['87000000-0000-0000-0000-0000000000e1']::uuid[],
  '{"origin": "Kakinada", "destination": "Goa", "departure_date": "2026-12-30", "purpose": "Vendor visit"}'::jsonb) = 1,
  'MD: assigns a trip');
select md.ok((select status = 'approved' and md_approved_by = '87000000-0000-0000-0000-0000000000a1' and md_approved_at is not null
                from public.travel_requests where purpose = 'Vendor visit'),
  'MD: a trip the MD assigns counts as MD approved');

-- Signed-out visitors can do nothing
reset role;
set local role anon;
select md.throws($$select public.decide_travel_request('a7000000-0000-0000-0000-000000000003', 'approved')$$, 'anon: cannot decide');
reset role;

-- ---------------------------------------------------------------------------
-- 6. Requests from before this rule (the migration's clean-up, run again)
-- ---------------------------------------------------------------------------
-- Written as the owner, the way the old app left them.
insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type, status,
                                    decided_by, decided_by_name, decided_by_role, decided_at) values
  -- approved by the Travel Desk, nothing ticketed yet
  ('a7000000-0000-0000-0000-000000000011', '87000000-0000-0000-0000-0000000000e2', 'A', 'B', current_date + 3, 'Old desk approval', 'flight', 'approved',
   '87000000-0000-0000-0000-0000000000c1', 'Meena Desk', 'Admin', now() - interval '2 days'),
  -- approved by the Travel Desk and already ticketed
  ('a7000000-0000-0000-0000-000000000012', '87000000-0000-0000-0000-0000000000e2', 'A', 'C', current_date + 3, 'Old desk ticketed', 'flight', 'approved',
   '87000000-0000-0000-0000-0000000000c1', 'Meena Desk', 'Admin', now() - interval '2 days'),
  -- booked after a Travel Desk approval
  ('a7000000-0000-0000-0000-000000000013', '87000000-0000-0000-0000-0000000000e2', 'A', 'D', current_date + 3, 'Old desk booked', 'flight', 'booked',
   '87000000-0000-0000-0000-0000000000c1', 'Meena Desk', 'Admin', now() - interval '2 days'),
  -- approved by the Director
  ('a7000000-0000-0000-0000-000000000014', '87000000-0000-0000-0000-0000000000e2', 'A', 'E', current_date + 3, 'Old MD approval', 'flight', 'approved',
   '87000000-0000-0000-0000-0000000000a1', 'Mohan Director', 'CEO', now() - interval '3 days'),
  -- rejected by the Travel Desk: left alone
  ('a7000000-0000-0000-0000-000000000015', '87000000-0000-0000-0000-0000000000e2', 'A', 'F', current_date + 3, 'Old desk rejection', 'flight', 'rejected',
   '87000000-0000-0000-0000-0000000000c1', 'Meena Desk', 'Admin', now() - interval '2 days');
-- (the old ticket was added before the rule existed)
alter table public.documents disable trigger documents_request_guard;
insert into public.documents (employee_id, travel_request_id, document_type, storage_path, original_filename, mime_type)
values ('87000000-0000-0000-0000-0000000000e2', 'a7000000-0000-0000-0000-000000000012', 'flight_ticket',
  '87000000-0000-0000-0000-0000000000e2/b7000000-0000-0000-0000-000000000011.pdf', 'old.pdf', 'application/pdf');
alter table public.documents enable trigger documents_request_guard;

\ir ../migrations/20261204220000_md_approval_before_ticketing.sql

select md.ok((select status = 'pending' and decided_by is null and md_approved_at is null and not md_approval_skipped
                from public.travel_requests where id = 'a7000000-0000-0000-0000-000000000011'),
  'old: approved by the desk, not ticketed -> back to Pending MD approval');
select md.ok((select status = 'approved' and md_approval_skipped and md_approved_at is null
                from public.travel_requests where id = 'a7000000-0000-0000-0000-000000000012'),
  'old: approved by the desk and ticketed -> left as it is, flagged');
select md.ok((select status = 'booked' and md_approval_skipped from public.travel_requests where id = 'a7000000-0000-0000-0000-000000000013'),
  'old: booked -> left as it is, flagged');
select md.ok((select status = 'approved' and not md_approval_skipped and md_approved_by_name = 'Mohan Director'
                     and md_approved_at = decided_at
                from public.travel_requests where id = 'a7000000-0000-0000-0000-000000000014'),
  'old: approved by the Director -> counts as MD approved, same person and time');
select md.ok((select status = 'rejected' and decided_by_name = 'Meena Desk' and not md_approval_skipped
                from public.travel_requests where id = 'a7000000-0000-0000-0000-000000000015'),
  'old: rejected -> not touched');
select md.ok((select status = 'approved' and md_approved_at is not null from md.req((select id from public.travel_requests where purpose = 'Shutdown'))),
  'running the file again leaves new MD approvals alone');

-- The flagged ticketed request still works for the desk; the moved one needs the MD
set local role authenticated;
select md.login('97000000-0000-0000-0000-0000000000c1');
insert into public.documents (employee_id, travel_request_id, document_type, storage_path, original_filename, mime_type)
values ('87000000-0000-0000-0000-0000000000e2', 'a7000000-0000-0000-0000-000000000012', 'hotel_voucher',
  '87000000-0000-0000-0000-0000000000e2/b7000000-0000-0000-0000-000000000012.pdf', 'hotel.pdf', 'application/pdf');
select md.ok(true, 'flagged old request: the desk can still add to it');
select md.throws($$insert into public.documents (employee_id, travel_request_id, document_type, storage_path, original_filename, mime_type)
  values ('87000000-0000-0000-0000-0000000000e2', 'a7000000-0000-0000-0000-000000000011', 'flight_ticket',
  '87000000-0000-0000-0000-0000000000e2/b7000000-0000-0000-0000-000000000013.pdf', 'moved.pdf', 'application/pdf')$$,
  'moved old request: no ticket until the MD approves');

rollback;

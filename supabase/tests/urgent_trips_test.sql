-- =============================================================================
-- Urgent trips need the MD and a Director (20261204230000_urgent_trip_approvals.sql)
-- A request from an employee or site manager for a trip within 7 days goes
-- straight to the MD and the Directors and needs both approvals; either can
-- reject with a reason. Later trips keep the one-approval rule. Nothing is
-- ticketed before. Runs in a transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
begin;

create schema ut;
grant usage on schema ut to authenticated, anon;
create function ut.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function ut.throws(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok - % (blocked: %)', label, sqlerrm; return; end;
  raise exception 'FAIL: % (statement succeeded)', label;
end $$;
create function ut.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
-- A day counted from today in India.
create function ut.d(n int) returns date language sql stable as $$
  select (now() at time zone 'Asia/Kolkata')::date + n
$$;
create function ut.req(p_id uuid) returns public.travel_requests language sql security definer set search_path = '' as $$
  select * from public.travel_requests where id = p_id
$$;
create function ut.count(p uuid, k text) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from public.notifications where recipient_id = p and kind = k
$$;
create function ut.body(p uuid, k text) returns text language sql security definer set search_path = '' as $$
  select body from public.notifications where recipient_id = p and kind = k order by created_at desc limit 1
$$;
create function ut.audits(a text, e text) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from public.audit_logs where action = a and entity_id = e
$$;
grant execute on all functions in schema ut to authenticated, anon;

insert into public.profiles (id, employee_id, full_name, email, department, role) values
  ('88000000-0000-0000-0000-0000000000a1', 'UMD1', 'Mala MD',        'umd1@x.example', 'Management', 'admin'),
  ('88000000-0000-0000-0000-0000000000a2', 'UDR2', 'Dev Director',   'udr2@x.example', 'Management', 'admin'),
  ('88000000-0000-0000-0000-0000000000a3', 'UDR3', 'Asha Director',  'udr3@x.example', 'Management', 'admin'),
  ('88000000-0000-0000-0000-0000000000c1', 'UDSK', 'Uma Desk',       'udsk@x.example', 'Admin',      'company_admin'),
  ('88000000-0000-0000-0000-0000000000e1', 'UE01', 'Ravi Fitter',    'ue01@x.example', 'Site',       'employee'),
  ('88000000-0000-0000-0000-0000000000e2', 'UE02', 'Sita Welder',    'ue02@x.example', 'Site',       'employee'),
  ('88000000-0000-0000-0000-0000000000b1', 'US01', 'Kiran Site',     'us01@x.example', 'Site',       'site_manager');
insert into auth.users (id, email, email_confirmed_at) values
  ('98000000-0000-0000-0000-0000000000a1', 'umd1@x.example', now()),
  ('98000000-0000-0000-0000-0000000000a2', 'udr2@x.example', now()),
  ('98000000-0000-0000-0000-0000000000a3', 'udr3@x.example', now()),
  ('98000000-0000-0000-0000-0000000000c1', 'udsk@x.example', now()),
  ('98000000-0000-0000-0000-0000000000e1', 'ue01@x.example', now()),
  ('98000000-0000-0000-0000-0000000000e2', 'ue02@x.example', now()),
  ('98000000-0000-0000-0000-0000000000b1', 'us01@x.example', now());

set local role authenticated;

-- ---------------------------------------------------------------------------
-- 1. Urgent or not is decided from the travel date when it is sent
-- ---------------------------------------------------------------------------
select ut.login('98000000-0000-0000-0000-0000000000e1');
insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type) values
  ('a8000000-0000-0000-0000-000000000001', '88000000-0000-0000-0000-0000000000e1', 'Kakinada', 'Chennai', ut.d(3),  'Family emergency', 'flight'),
  ('a8000000-0000-0000-0000-000000000002', '88000000-0000-0000-0000-0000000000e1', 'Kakinada', 'Vizag',   ut.d(20), 'Audit', 'train');
-- Trying to send it already approved or not urgent changes nothing
insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type,
                                    is_urgent, urgent_md_decision, urgent_md_name, urgent_dir_decision) values
  ('a8000000-0000-0000-0000-000000000003', '88000000-0000-0000-0000-0000000000e1', 'Kakinada', 'Pune', ut.d(30), 'Training', 'flight',
   true, 'approved', 'Me', 'approved');

select ut.ok((select is_urgent and urgent_since is not null and status = 'pending' from ut.req('a8000000-0000-0000-0000-000000000001')),
  'employee: a trip in 3 days is urgent and waiting');
select ut.ok((select not is_urgent and status = 'pending' from ut.req('a8000000-0000-0000-0000-000000000002')),
  'employee: a trip in 20 days is not urgent (existing rule)');
select ut.ok((select not is_urgent and urgent_md_decision is null and urgent_md_name is null and urgent_dir_decision is null
                from ut.req('a8000000-0000-0000-0000-000000000003')),
  'employee: cannot mark a request urgent or approved themselves');
update public.travel_requests set urgent_md_decision = 'approved', urgent_dir_decision = 'approved', is_urgent = false
 where id = 'a8000000-0000-0000-0000-000000000001';
select ut.ok((select is_urgent and urgent_md_decision is null and urgent_dir_decision is null from ut.req('a8000000-0000-0000-0000-000000000001')),
  'employee: cannot write the urgent approvals or switch urgent off');

select ut.ok(ut.count('88000000-0000-0000-0000-0000000000a1', 'request_urgent') = 1
         and ut.count('88000000-0000-0000-0000-0000000000a2', 'request_urgent') = 1
         and ut.count('88000000-0000-0000-0000-0000000000a3', 'request_urgent') = 1,
  'MD and Directors: told straight away about the urgent trip');
select ut.ok(ut.count('88000000-0000-0000-0000-0000000000c1', 'request_urgent') = 0,
  'Travel Desk: not asked to approve');

-- Duplicates
select ut.throws($$insert into public.travel_requests (employee_id, origin, destination, departure_date, purpose)
  values ('88000000-0000-0000-0000-0000000000e1', 'kakinada ', 'CHENNAI', ut.d(3), 'Sent twice')$$,
  'employee: the same urgent trip cannot be sent twice');
select ut.throws($$insert into public.travel_requests (employee_id, origin, destination, departure_date, purpose)
  values ('88000000-0000-0000-0000-0000000000e1', 'Kakinada', 'Vizag', ut.d(20), 'Sent twice')$$,
  'employee: the same normal trip cannot be sent twice');

-- Site managers: the 7th day is still urgent, the 8th is not
select ut.login('98000000-0000-0000-0000-0000000000b1');
insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type) values
  ('a8000000-0000-0000-0000-000000000004', '88000000-0000-0000-0000-0000000000b1', 'Paradip', 'Hyderabad', ut.d(7), 'Client meeting', 'flight'),
  ('a8000000-0000-0000-0000-000000000005', '88000000-0000-0000-0000-0000000000b1', 'Paradip', 'Delhi',     ut.d(8), 'Review', 'flight');
select ut.ok((select is_urgent from ut.req('a8000000-0000-0000-0000-000000000004')), 'site manager: a trip in 7 days is urgent');
select ut.ok((select not is_urgent from ut.req('a8000000-0000-0000-0000-000000000005')), 'site manager: a trip in 8 days is not urgent');

-- A trip the Travel Desk assigns keeps the existing rule
select ut.login('98000000-0000-0000-0000-0000000000c1');
select ut.ok(public.assign_trip(array['88000000-0000-0000-0000-0000000000e2']::uuid[],
  json_build_object('origin', 'Kakinada', 'destination', 'Goa', 'departure_date', ut.d(2), 'purpose', 'Rush job')::jsonb) = 1,
  'Travel Desk: assigns a trip for the day after tomorrow');
select ut.ok((select not is_urgent and status = 'pending' from public.travel_requests where purpose = 'Rush job'),
  'Travel Desk: an assigned trip is not urgent (one approval as before)');

-- ---------------------------------------------------------------------------
-- 2. Only a Director picks the MD
-- ---------------------------------------------------------------------------
select ut.throws($$select public.set_company_md('88000000-0000-0000-0000-0000000000c1')$$,
  'Travel Desk: cannot pick the MD');
select ut.ok((public.company_md_info() ->> 'md_profile_id') is null, 'Travel Desk: can see that no MD is picked yet');
select ut.login('98000000-0000-0000-0000-0000000000e1');
select ut.throws($$select public.set_company_md('88000000-0000-0000-0000-0000000000e1')$$, 'employee: cannot pick the MD');
select ut.throws($$select public.company_md_info()$$, 'employee: cannot list the Directors');
select ut.throws($$insert into public.company_md (company_id, profile_id)
  values ((select company_id from public.profiles where id = '88000000-0000-0000-0000-0000000000e1'), '88000000-0000-0000-0000-0000000000e1')$$,
  'employee: cannot write the MD table directly');
select ut.login('98000000-0000-0000-0000-0000000000a2');
select ut.throws($$select public.set_company_md('88000000-0000-0000-0000-0000000000c1')$$,
  'Director: the MD must be a Director login');
select ut.throws($$insert into public.company_md (company_id, profile_id)
  values ((select company_id from public.profiles where id = '88000000-0000-0000-0000-0000000000a2'), '88000000-0000-0000-0000-0000000000a2')$$,
  'Director: cannot write the MD table directly either');
select ut.ok((public.set_company_md('88000000-0000-0000-0000-0000000000a1') ->> 'md_name') = 'Mala MD', 'Director: marks Mala as the MD');
select ut.ok(ut.audits('md_designated', '88000000-0000-0000-0000-0000000000a1') = 1, 'Director: choosing the MD is in the audit log');

-- ---------------------------------------------------------------------------
-- 3. Both must approve; nothing is ticketed before
-- ---------------------------------------------------------------------------
select ut.login('98000000-0000-0000-0000-0000000000c1');
select ut.throws($$select public.decide_travel_request('a8000000-0000-0000-0000-000000000001', 'approved', 'ok')$$,
  'Travel Desk: cannot approve an urgent trip');
-- The Travel Desk cannot even see it while it waits (20261205090000), so this changes nothing
update public.travel_requests set status = 'approved' where id = 'a8000000-0000-0000-0000-000000000001';
select ut.ok((select status = 'pending' from ut.req('a8000000-0000-0000-0000-000000000001')),
  'Travel Desk: cannot approve it directly');

select ut.login('98000000-0000-0000-0000-0000000000a2');
select public.decide_travel_request('a8000000-0000-0000-0000-000000000001', 'approved', 'Fine by me');
select ut.ok((select status = 'pending' and urgent_dir_decision = 'approved' and urgent_dir_name = 'Dev Director'
                     and urgent_dir_at is not null and urgent_dir_comment = 'Fine by me'
                     and urgent_md_decision is null and md_approved_at is null
                from ut.req('a8000000-0000-0000-0000-000000000001')),
  'Director: first approval is saved with name, time and comment; still waiting for the MD');
-- (one each for the two urgent requests sent so far, plus this one)
select ut.ok(ut.count('88000000-0000-0000-0000-0000000000a1', 'request_urgent') = 3,
  'MD: told that one approval is in and theirs is needed');
select ut.ok(ut.audits('urgent_first_approval', 'a8000000-0000-0000-0000-000000000001') = 1, 'Director: first approval is in the audit log');
select ut.throws($$select public.decide_travel_request('a8000000-0000-0000-0000-000000000001', 'approved', 'again')$$,
  'Director: cannot approve twice');
select ut.login('98000000-0000-0000-0000-0000000000a3');
select ut.throws($$select public.decide_travel_request('a8000000-0000-0000-0000-000000000001', 'approved', 'me too')$$,
  'a second Director: cannot stand in for the MD');

select ut.login('98000000-0000-0000-0000-0000000000c1');
select ut.throws($$insert into public.documents (employee_id, travel_request_id, document_type, storage_path, original_filename, mime_type)
  values ('88000000-0000-0000-0000-0000000000e1', 'a8000000-0000-0000-0000-000000000001', 'flight_ticket',
  '88000000-0000-0000-0000-0000000000e1/b8000000-0000-0000-0000-000000000001.pdf', 'early.pdf', 'application/pdf')$$,
  'Travel Desk: no ticket with only one of the two approvals');
select ut.throws($$insert into public.travel_records (employee_id, request_id, origin, destination, departure_date, amount, booking_type, booking_reference)
  values ('88000000-0000-0000-0000-0000000000e1', 'a8000000-0000-0000-0000-000000000001', 'Kakinada', 'Chennai', ut.d(3), 5000, 'flight', 'URG1')$$,
  'Travel Desk: no booking with only one of the two approvals');

select ut.login('98000000-0000-0000-0000-0000000000a1');
select public.decide_travel_request('a8000000-0000-0000-0000-000000000001', 'approved', 'Approved, go');
select ut.ok((select status = 'approved' and urgent_md_decision = 'approved' and urgent_md_name = 'Mala MD' and urgent_md_at is not null
                     and md_approved_by = '88000000-0000-0000-0000-0000000000a1' and md_approved_at is not null
                     and decided_by = '88000000-0000-0000-0000-0000000000a1'
                from ut.req('a8000000-0000-0000-0000-000000000001')),
  'MD: second approval approves the request and counts as MD approval');
select ut.ok((select count(*) = 2 from public.approvals where request_id = 'a8000000-0000-0000-0000-000000000001'),
  'both decisions are in the approval history');
select ut.ok(ut.audits('urgent_approved_request', 'a8000000-0000-0000-0000-000000000001') = 1, 'MD: final approval is in the audit log');
select ut.ok(ut.count('88000000-0000-0000-0000-0000000000e1', 'request_approved') = 1, 'employee: told it was approved');

select ut.login('98000000-0000-0000-0000-0000000000c1');
insert into public.documents (employee_id, travel_request_id, document_type, storage_path, original_filename, mime_type)
values ('88000000-0000-0000-0000-0000000000e1', 'a8000000-0000-0000-0000-000000000001', 'flight_ticket',
  '88000000-0000-0000-0000-0000000000e1/b8000000-0000-0000-0000-000000000002.pdf', 'ticket.pdf', 'application/pdf');
select ut.ok(true, 'Travel Desk: adds the ticket once both have approved');

-- The employee sees both decisions on their own request
select ut.login('98000000-0000-0000-0000-0000000000e1');
select ut.ok((select urgent_md_name = 'Mala MD' and urgent_dir_name = 'Dev Director'
                from public.travel_requests where id = 'a8000000-0000-0000-0000-000000000001'),
  'employee: sees who approved and when');

-- ---------------------------------------------------------------------------
-- 4. Either one rejecting stops it, with a reason
-- ---------------------------------------------------------------------------
select ut.login('98000000-0000-0000-0000-0000000000a1');
select ut.throws($$select public.decide_travel_request('a8000000-0000-0000-0000-000000000004', 'rejected', '  ')$$,
  'MD: a rejection needs a reason');
select public.decide_travel_request('a8000000-0000-0000-0000-000000000004', 'rejected', 'Go next week instead');
select ut.ok((select status = 'rejected' and urgent_md_decision = 'rejected' and urgent_md_comment = 'Go next week instead'
                     and decision_comment = 'Go next week instead' and md_approved_at is null
                from ut.req('a8000000-0000-0000-0000-000000000004')),
  'MD: rejection stops the urgent request and keeps the reason');
select ut.ok(ut.body('88000000-0000-0000-0000-0000000000b1', 'request_rejected') like '%Go next week instead%',
  'site manager: told it was rejected, with the reason');
select ut.login('98000000-0000-0000-0000-0000000000a2');
select ut.throws($$select public.decide_travel_request('a8000000-0000-0000-0000-000000000004', 'approved', 'ok')$$,
  'Director: cannot approve after the MD rejected');

-- A Director can reject too
select ut.login('98000000-0000-0000-0000-0000000000e2');
insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type) values
  ('a8000000-0000-0000-0000-000000000006', '88000000-0000-0000-0000-0000000000e2', 'Vizag', 'Kolkata', ut.d(1), 'Urgent repair', 'train');
select ut.login('98000000-0000-0000-0000-0000000000a3');
select public.decide_travel_request('a8000000-0000-0000-0000-000000000006', 'rejected', 'Send the local crew');
select ut.ok((select status = 'rejected' and urgent_dir_decision = 'rejected' and urgent_dir_name = 'Asha Director'
                from ut.req('a8000000-0000-0000-0000-000000000006')),
  'Director: rejection stops it too');

-- ---------------------------------------------------------------------------
-- 5. Trips more than 7 days away: one approval, as before
-- ---------------------------------------------------------------------------
select ut.login('98000000-0000-0000-0000-0000000000a2');
select public.decide_travel_request('a8000000-0000-0000-0000-000000000002', 'approved', 'ok');
select ut.ok((select status = 'approved' and md_approved_by = '88000000-0000-0000-0000-0000000000a2' and urgent_dir_decision is null
                from ut.req('a8000000-0000-0000-0000-000000000002')),
  'normal request: one Director approval is enough');

-- ---------------------------------------------------------------------------
-- 6. Date changes
-- ---------------------------------------------------------------------------
select ut.login('98000000-0000-0000-0000-0000000000e2');
insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type) values
  ('a8000000-0000-0000-0000-000000000007', '88000000-0000-0000-0000-0000000000e2', 'Vizag', 'Mumbai', ut.d(25), 'Conference', 'flight');
select ut.ok((select not is_urgent from ut.req('a8000000-0000-0000-0000-000000000007')), 'employee: far trip starts as normal');
update public.travel_requests set departure_date = ut.d(2) where id = 'a8000000-0000-0000-0000-000000000007';
select ut.ok((select is_urgent and urgent_since is not null from ut.req('a8000000-0000-0000-0000-000000000007')),
  'employee: moving the date inside 7 days makes it urgent');
select ut.ok(ut.audits('request_became_urgent', 'a8000000-0000-0000-0000-000000000007') = 1, 'became urgent: in the audit log');
select ut.ok(ut.count('88000000-0000-0000-0000-0000000000a1', 'request_urgent') = 5,
  'MD: told when a request becomes urgent');

select ut.login('98000000-0000-0000-0000-0000000000a2');
select public.decide_travel_request('a8000000-0000-0000-0000-000000000007', 'approved', 'ok for the 2nd');
select ut.login('98000000-0000-0000-0000-0000000000e2');
update public.travel_requests set departure_date = ut.d(4) where id = 'a8000000-0000-0000-0000-000000000007';
select ut.ok((select is_urgent and status = 'pending' and urgent_dir_decision is null and urgent_md_decision is null
                from ut.req('a8000000-0000-0000-0000-000000000007')),
  'employee: changing the date clears an approval given for the old date');
select ut.ok(ut.audits('urgent_approvals_reset', 'a8000000-0000-0000-0000-000000000007') = 1, 'cleared approval: in the audit log');
select ut.ok((select count(*) = 1 from public.approvals where request_id = 'a8000000-0000-0000-0000-000000000007'),
  'cleared approval: still in the approval history');
update public.travel_requests set departure_date = ut.d(40) where id = 'a8000000-0000-0000-0000-000000000007';
select ut.ok((select is_urgent from ut.req('a8000000-0000-0000-0000-000000000007')),
  'employee: an urgent request stays urgent if the date is moved later');
select ut.throws($$update public.travel_requests set departure_date = ut.d(20) where id = 'a8000000-0000-0000-0000-000000000006'$$,
  'employee: a rejected request cannot be edited');

-- ---------------------------------------------------------------------------
-- 7. No MD picked: any two different Directors
-- ---------------------------------------------------------------------------
select ut.login('98000000-0000-0000-0000-0000000000a2');
select public.set_company_md(null);
select public.decide_travel_request('a8000000-0000-0000-0000-000000000007', 'approved', 'first');
select ut.ok((select urgent_md_by = '88000000-0000-0000-0000-0000000000a2' and status = 'pending' from ut.req('a8000000-0000-0000-0000-000000000007')),
  'no MD picked: the first Director fills the MD approval');
select ut.throws($$select public.decide_travel_request('a8000000-0000-0000-0000-000000000007', 'approved', 'again')$$,
  'no MD picked: the same Director cannot give both approvals');
select ut.login('98000000-0000-0000-0000-0000000000a3');
select public.decide_travel_request('a8000000-0000-0000-0000-000000000007', 'approved', 'second');
select ut.ok((select status = 'approved' and urgent_dir_by = '88000000-0000-0000-0000-0000000000a3' and md_approved_at is not null
                from ut.req('a8000000-0000-0000-0000-000000000007')),
  'no MD picked: a second, different Director completes it');

-- anon is refused
reset role;
set local role anon;
select ut.throws($$select public.set_company_md(null)$$, 'anon: cannot pick the MD');
reset role;

rollback;

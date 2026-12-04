-- =============================================================================
-- Tickets reach the site manager, and the Travel History is for the Travel Desk
-- and the MD/Director only (20261203230000_ticket_site_team_travel_history.sql).
-- Runs in a transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
begin;

create schema tst;
grant usage on schema tst to authenticated, anon;
create function tst.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function tst.throws(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok - % (blocked: %)', label, sqlerrm; return; end;
  raise exception 'FAIL: % (statement succeeded)', label;
end $$;
create function tst.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
grant execute on all functions in schema tst to authenticated, anon;

insert into public.profiles (id, employee_id, full_name, email, department, role) values
  ('86000000-0000-0000-0000-0000000000a1', 'HDIR', 'Hist Director', 'hdir@x.example', 'Management', 'admin'),
  ('86000000-0000-0000-0000-0000000000c1', 'HDSK', 'Hist Desk',     'hdsk@x.example', 'Admin',      'company_admin'),
  ('86000000-0000-0000-0000-0000000000b1', 'HSM1', 'Hist Site',     'hsm1@x.example', 'Projects',   'employee'),
  ('86000000-0000-0000-0000-0000000000b2', 'HSM2', 'Other Site',    'hsm2@x.example', 'Projects',   'employee'),
  ('86000000-0000-0000-0000-0000000000e1', 'HE01', 'Ravi Fitter',   'he01@x.example', 'Site',       'employee'),
  ('86000000-0000-0000-0000-0000000000e2', 'HE02', 'Sita Welder',   'he02@x.example', 'Site',       'employee');
insert into auth.users (id, email, email_confirmed_at) values
  ('96000000-0000-0000-0000-0000000000a1', 'hdir@x.example', now()),
  ('96000000-0000-0000-0000-0000000000c1', 'hdsk@x.example', now()),
  ('96000000-0000-0000-0000-0000000000b1', 'hsm1@x.example', now()),
  ('96000000-0000-0000-0000-0000000000b2', 'hsm2@x.example', now()),
  ('96000000-0000-0000-0000-0000000000e1', 'he01@x.example', now());

insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type) values
  ('a6000000-0000-0000-0000-000000000001', '86000000-0000-0000-0000-0000000000e1', 'Kakinada', 'Chennai', current_date + 4, 'Going home', 'flight'),
  ('a6000000-0000-0000-0000-000000000002', '86000000-0000-0000-0000-0000000000e2', 'Kakinada', 'Vizag',   current_date + 6, 'Other trip', 'train');

set local role authenticated;

select tst.login('96000000-0000-0000-0000-0000000000c1');
select public.site_manager_set('86000000-0000-0000-0000-0000000000b1', true);
select public.site_manager_set('86000000-0000-0000-0000-0000000000b2', true);
select public.site_manager_assign('86000000-0000-0000-0000-0000000000b1', array['86000000-0000-0000-0000-0000000000e1']::uuid[]);
select public.site_manager_assign('86000000-0000-0000-0000-0000000000b2', array['86000000-0000-0000-0000-0000000000e2']::uuid[]);
-- Only the MD (Director) approves (20261204210000_md_approval_before_ticketing.sql)
select tst.login('96000000-0000-0000-0000-0000000000a1');
select public.decide_travel_request('a6000000-0000-0000-0000-000000000001', 'approved', 'Go ahead');
select public.decide_travel_request('a6000000-0000-0000-0000-000000000002', 'approved', 'Go ahead');
select tst.login('96000000-0000-0000-0000-0000000000c1');

-- An older passport and ticket, then the new ticket on the approved request
insert into public.documents (employee_id, document_type, storage_path, original_filename, mime_type, created_at) values
  ('86000000-0000-0000-0000-0000000000e1', 'passport',
   '86000000-0000-0000-0000-0000000000e1/b6000000-0000-0000-0000-000000000001.pdf', 'passport.pdf', 'application/pdf', now() - interval '30 days'),
  ('86000000-0000-0000-0000-0000000000e1', 'train_ticket',
   '86000000-0000-0000-0000-0000000000e1/b6000000-0000-0000-0000-000000000002.pdf', 'old-train.pdf', 'application/pdf', now() - interval '10 days');
insert into public.documents (employee_id, travel_request_id, document_type, storage_path, original_filename, mime_type) values
  ('86000000-0000-0000-0000-0000000000e1', 'a6000000-0000-0000-0000-000000000001', 'flight_ticket',
   '86000000-0000-0000-0000-0000000000e1/b6000000-0000-0000-0000-000000000003.pdf', 'flight.pdf', 'application/pdf'),
  ('86000000-0000-0000-0000-0000000000e2', 'a6000000-0000-0000-0000-000000000002', 'train_ticket',
   '86000000-0000-0000-0000-0000000000e2/b6000000-0000-0000-0000-000000000004.pdf', 'sita.pdf', 'application/pdf');

-- --- The ticket reaches the right site manager ---------------------------------
select tst.login('96000000-0000-0000-0000-0000000000b1');
select tst.ok((select count(*) = 1 from public.notifications where kind = 'ticket_site_team'),
  'site manager: told once about the ticket for their team');
select tst.ok((select count(*) = 1 from public.site_team_tickets()),
  'site manager: sees only the ticket of their own team member');
select tst.ok((select original_filename from public.site_team_tickets()) = 'flight.pdf',
  'site manager: sees the request ticket, not older uploads');
select tst.ok(private.sm_can_open_ticket('86000000-0000-0000-0000-0000000000e1/b6000000-0000-0000-0000-000000000003.pdf'),
  'site manager: may open the ticket file');
select tst.ok(not private.sm_can_open_ticket('86000000-0000-0000-0000-0000000000e1/b6000000-0000-0000-0000-000000000001.pdf'),
  'site manager: may not open the passport');
select tst.ok(not private.sm_can_open_ticket('86000000-0000-0000-0000-0000000000e2/b6000000-0000-0000-0000-000000000004.pdf'),
  'site manager: may not open another team''s ticket');
select tst.throws($$select * from public.employee_travel_history('86000000-0000-0000-0000-0000000000e1')$$,
  'site manager: cannot see the Travel History');
select tst.throws($$select * from public.ticket_site_status(array['a6000000-0000-0000-0000-000000000001']::uuid[])$$,
  'site manager: cannot read the desk''s site status');

-- --- Site action from the ticket ---------------------------------------------------
select tst.throws($$select public.site_request_submit('demobilization', null,
  '[{"employee_id": "86000000-0000-0000-0000-0000000000e1", "reason": "Scope finished", "travel_request_id": "a6000000-0000-0000-0000-000000000002"}]'::jsonb, 'director')$$,
  'site manager: cannot link someone else''s trip');
select tst.ok(public.site_request_submit('demobilization', null,
  '[{"employee_id": "86000000-0000-0000-0000-0000000000e1", "reason": "Scope finished", "travel_request_id": "a6000000-0000-0000-0000-000000000001"}]'::jsonb, 'director') = 1,
  'site manager: sends Demobilize from the ticket');
select tst.ok((select site_request_status from public.site_team_tickets()) = 'pending',
  'site manager: the ticket shows the action taken');
select tst.throws($$select public.site_request_submit('other', 'Leave', '[{"employee_id": "86000000-0000-0000-0000-0000000000e1", "reason": "Second open request"}]'::jsonb, 'admin_desk')$$,
  'site manager: still one open request per employee');

-- --- Employees cannot see the history ----------------------------------------------
select tst.login('96000000-0000-0000-0000-0000000000e1');
select tst.throws($$select * from public.employee_travel_history('86000000-0000-0000-0000-0000000000e1')$$,
  'employee: cannot open the Travel History, not even their own');
select tst.throws($$select * from public.site_team_tickets()$$,
  'employee: has no site team tickets');

-- --- Travel Desk and Director --------------------------------------------------------
select tst.login('96000000-0000-0000-0000-0000000000c1');
select tst.ok((select string_agg(original_filename, ',' order by uploaded_at, id)
                 from public.employee_travel_history('86000000-0000-0000-0000-0000000000e1')) = 'passport.pdf,old-train.pdf,flight.pdf',
  'travel desk: every earlier upload, oldest first');
select tst.ok((select array_agg(original_filename) = array['passport.pdf','old-train.pdf','flight.pdf']
                 from public.employee_travel_history('86000000-0000-0000-0000-0000000000e1')),
  'travel desk: the list comes back in upload order');
select tst.ok((select uploaded_by_name from public.employee_travel_history('86000000-0000-0000-0000-0000000000e1')
                where original_filename = 'flight.pdf') = 'Hist Desk',
  'travel desk: shows who uploaded it');
select tst.ok((select site_request_type || ':' || site_request_status || ':' || site_manager_name
                 from public.ticket_site_status(array['a6000000-0000-0000-0000-000000000001']::uuid[])) = 'demobilization:pending:Hist Site',
  'travel desk: sees the site manager and the Demobilize action on the approved request');
select tst.ok((select count(*) = 0 from public.employee_travel_history('86000000-0000-0000-0000-0000000000b2')),
  'travel desk: an employee with no uploads has an empty history');

select tst.login('96000000-0000-0000-0000-0000000000a1');
select tst.ok((select count(*) = 3 from public.employee_travel_history('86000000-0000-0000-0000-0000000000e1')),
  'director: sees the Travel History');

-- Adding a new file keeps the old ones
select tst.login('96000000-0000-0000-0000-0000000000c1');
insert into public.documents (employee_id, travel_request_id, document_type, storage_path, original_filename, mime_type) values
  ('86000000-0000-0000-0000-0000000000e1', 'a6000000-0000-0000-0000-000000000001', 'boarding_pass',
   '86000000-0000-0000-0000-0000000000e1/b6000000-0000-0000-0000-000000000005.pdf', 'boarding.pdf', 'application/pdf');
select tst.ok((select count(*) = 4 from public.employee_travel_history('86000000-0000-0000-0000-0000000000e1')),
  'travel desk: a new upload is added, the old ones stay');

rollback;

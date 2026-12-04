-- =============================================================================
-- Notifications (20261203120000_notifications.sql)
-- Each event reaches the right people, never the person who did it, and
-- nobody can read or change anyone else's inbox or devices.
-- Runs in a transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
begin;

create schema nt;
grant usage on schema nt to authenticated, anon;
create function nt.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function nt.throws(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok - % (blocked: %)', label, sqlerrm; return; end;
  raise exception 'FAIL: % (statement succeeded)', label;
end $$;
create function nt.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
-- How many notifications of a kind a person has (read as the database owner).
create function nt.count(p uuid, k text) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from public.notifications where recipient_id = p and kind = k
$$;
grant execute on all functions in schema nt to authenticated, anon;

insert into public.profiles (id, employee_id, full_name, email, department, role) values
  ('83000000-0000-0000-0000-0000000000a1', 'NDIR', 'Nita Director', 'ndir@x.example', 'Management', 'admin'),
  ('83000000-0000-0000-0000-0000000000c1', 'NTDK', 'Naveen Desk',   'ntdk@x.example', 'Admin',      'company_admin'),
  ('83000000-0000-0000-0000-0000000000e1', 'NE01', 'Ravi Kumar',    'nravi@x.example', 'Projects',  'employee'),
  ('83000000-0000-0000-0000-0000000000e2', 'NE02', 'Sita Devi',     'nsita@x.example', 'Finance',   'employee');
-- Someone with no login: never notified.
insert into public.profiles (id, employee_id, full_name, role) values
  ('83000000-0000-0000-0000-0000000000f1', 'NW01', 'Worker No Login', 'employee');
insert into auth.users (id, email, email_confirmed_at) values
  ('93000000-0000-0000-0000-0000000000a1', 'ndir@x.example',  now()),
  ('93000000-0000-0000-0000-0000000000c1', 'ntdk@x.example',  now()),
  ('93000000-0000-0000-0000-0000000000e1', 'nravi@x.example', now()),
  ('93000000-0000-0000-0000-0000000000e2', 'nsita@x.example', now());

select nt.ok((select count(*) = 4 from public.profiles
               where id::text like '83000000-%' and user_id is not null), 'setup: four people can sign in');

set local role authenticated;

-- ---------------------------------------------------------------------------
-- Travel requests
-- ---------------------------------------------------------------------------
select nt.login('93000000-0000-0000-0000-0000000000e1');
insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type) values
  ('a3000000-0000-0000-0000-000000000001', '83000000-0000-0000-0000-0000000000e1', 'Hyderabad', 'Paradip', current_date + 15, 'Site visit', 'flight'),
  ('a3000000-0000-0000-0000-000000000002', '83000000-0000-0000-0000-0000000000e1', 'Hyderabad', 'Vizag',   current_date + 9, 'Audit', 'train');

select nt.ok(nt.count('83000000-0000-0000-0000-0000000000c1', 'request_submitted') = 2, 'new request: Travel Desk told');
select nt.ok(nt.count('83000000-0000-0000-0000-0000000000a1', 'request_submitted') = 2, 'new request: Director told');
select nt.ok(nt.count('83000000-0000-0000-0000-0000000000e1', 'request_submitted') = 0, 'new request: not the employee who raised it');
select nt.ok(nt.count('83000000-0000-0000-0000-0000000000e2', 'request_submitted') = 0, 'new request: other employees not told');
select nt.ok((select body like 'Ravi Kumar · Hyderabad → Paradip, %' from public.notifications
               where recipient_id = '83000000-0000-0000-0000-0000000000e1' limit 1) is null,
  'employee cannot read the desk''s notifications');

select nt.login('93000000-0000-0000-0000-0000000000c1');
select nt.ok((select count(*) = 2 from public.notifications), 'Travel Desk: sees their own two');
select nt.ok((select bool_and(body like 'Ravi Kumar · Hyderabad → %' and link = '/travel/approvals') from public.notifications),
  'Travel Desk: text names the employee and route, links to Travel requests');

-- Only the MD (Director) approves (20261204220000_md_approval_before_ticketing.sql)
select nt.login('93000000-0000-0000-0000-0000000000a1');
select public.decide_travel_request('a3000000-0000-0000-0000-000000000001', 'approved', 'Go ahead');
select nt.ok(nt.count('83000000-0000-0000-0000-0000000000e1', 'request_approved') = 1, 'approved: employee told');
select nt.ok(nt.count('83000000-0000-0000-0000-0000000000c1', 'request_approved') = 1, 'approved: Travel Desk told it is ready to book');
select nt.ok(nt.count('83000000-0000-0000-0000-0000000000a1', 'request_approved') = 0, 'approved: not the MD who approved');

-- Ticket attached to the approved request
select nt.login('93000000-0000-0000-0000-0000000000c1');
insert into public.documents (employee_id, travel_request_id, document_type, storage_path, original_filename, mime_type)
values ('83000000-0000-0000-0000-0000000000e1', 'a3000000-0000-0000-0000-000000000001', 'flight_ticket',
  '83000000-0000-0000-0000-0000000000e1/b3000000-0000-0000-0000-000000000001.pdf', 'ticket.pdf', 'application/pdf');
select nt.ok(nt.count('83000000-0000-0000-0000-0000000000e1', 'ticket_sent') = 1, 'ticket attached: employee told');

select nt.login('93000000-0000-0000-0000-0000000000a1');
select public.decide_travel_request('a3000000-0000-0000-0000-000000000002', 'rejected', 'Not needed this month');
select nt.ok(nt.count('83000000-0000-0000-0000-0000000000e1', 'request_rejected') = 1, 'rejected: employee told');

-- ---------------------------------------------------------------------------
-- The employee's own inbox
-- ---------------------------------------------------------------------------
select nt.login('93000000-0000-0000-0000-0000000000e1');
select nt.ok((select count(*) = 3 from public.notifications), 'employee: sees approved, ticket and rejected');
select nt.ok((select body from public.notifications where kind = 'request_rejected') like '%Not needed this month',
  'rejected: the reason is in the message');
select nt.ok((select count(*) from public.notifications where read_at is null) = 3, 'employee: all unread');

select nt.ok(public.notifications_mark_read(array[(select id from public.notifications where kind = 'ticket_sent')]) = 1,
  'employee: marks one as read');
select nt.ok(public.notifications_mark_read(array[(select n.id from public.notifications n limit 0)]) = 0, 'mark read: empty list does nothing');
select nt.ok(public.notifications_mark_read() = 2, 'employee: marks the rest as read');

select nt.throws($$update public.notifications set read_at = null$$, 'employee: cannot change notifications directly');
select nt.throws($$insert into public.notifications (company_id, recipient_id, kind, title)
  values ((select id from public.companies limit 1), '83000000-0000-0000-0000-0000000000e2', 'request_approved', 'Fake')$$,
  'employee: cannot write a notification for someone else');
select nt.throws($$delete from public.notifications$$, 'employee: cannot delete notifications directly');
select nt.ok((select count(*) from public.notifications) = 3, 'employee: still has all three');

-- Employee uploads a document: the desk has received it
insert into public.documents (employee_id, document_type, storage_path, original_filename, mime_type)
values ('83000000-0000-0000-0000-0000000000e1', 'invoice',
  '83000000-0000-0000-0000-0000000000e1/b3000000-0000-0000-0000-000000000002.pdf', 'hotel-bill.pdf', 'application/pdf');
select nt.ok(nt.count('83000000-0000-0000-0000-0000000000c1', 'document_received') = 1, 'upload: Travel Desk told');
select nt.ok(nt.count('83000000-0000-0000-0000-0000000000e1', 'document_received') = 0, 'upload: not the uploader');

-- ---------------------------------------------------------------------------
-- Expenses
-- ---------------------------------------------------------------------------
insert into public.expenses (employee_id, expense_date, category, description, amount)
values ('83000000-0000-0000-0000-0000000000e1', current_date, 'meals', 'Dinner at site', 800);
select nt.ok(nt.count('83000000-0000-0000-0000-0000000000a1', 'expense_submitted') = 1, 'expense claim: Director told');
select nt.ok((select count(*) from public.notifications where kind = 'expense_submitted') = 0, 'expense claim: not the employee');

select nt.login('93000000-0000-0000-0000-0000000000c1');
select public.decide_expense((select id from public.expenses where description = 'Dinner at site'), 'rejected', 'No bill');
select nt.ok(nt.count('83000000-0000-0000-0000-0000000000e1', 'expense_rejected') = 1, 'expense rejected: employee told');

-- ---------------------------------------------------------------------------
-- Trips and group bookings
-- ---------------------------------------------------------------------------
insert into public.travel_records (employee_id, origin, destination, departure_date, airline_or_provider, source)
values ('83000000-0000-0000-0000-0000000000e2', 'Chennai', 'Kakinada', current_date + 3, 'IndiGo', 'manual');
select nt.ok(nt.count('83000000-0000-0000-0000-0000000000e2', 'booking_created') = 1, 'trip added by the desk: employee told');
insert into public.travel_records (employee_id, origin, destination, departure_date, source)
values ('83000000-0000-0000-0000-0000000000e2', 'Chennai', 'Delhi', current_date + 20, 'import');
select nt.ok(nt.count('83000000-0000-0000-0000-0000000000e2', 'booking_created') = 1, 'spreadsheet trip: nobody told');

reset role;
insert into public.bulk_bookings (id, title, group_reference, origin, destination, departure_date, booking_type)
values ('c3000000-0000-0000-0000-000000000001', 'Site crew to Paradip', 'GRP-N1', 'Hyderabad', 'Paradip', current_date + 7, 'train');
insert into public.bulk_booking_members (bulk_booking_id, employee_id) values
  ('c3000000-0000-0000-0000-000000000001', '83000000-0000-0000-0000-0000000000e2'),
  ('c3000000-0000-0000-0000-000000000001', '83000000-0000-0000-0000-0000000000f1');
select nt.ok(nt.count('83000000-0000-0000-0000-0000000000e2', 'booking_created') = 2, 'group booking: member told');
select nt.ok((select count(*) from public.notifications where recipient_id = '83000000-0000-0000-0000-0000000000f1') = 0,
  'group booking: person without a login not told');
set local role authenticated;

-- ---------------------------------------------------------------------------
-- Push devices
-- ---------------------------------------------------------------------------
select nt.login('93000000-0000-0000-0000-0000000000e2');
select nt.ok((select count(*) = 2 from public.notifications), 'second employee: sees only their two');
select public.push_subscribe('https://push.example.com/send/device-1', repeat('k', 87), repeat('a', 22), 'Test phone');
select nt.ok((select count(*) = 1 from public.push_subscriptions), 'push: device saved');
select nt.throws($$select public.push_subscribe('http://insecure.example.com/x', repeat('k', 87), repeat('a', 22))$$,
  'push: only https endpoints');
select nt.throws($$select public.push_subscribe('https://push.example.com/send/device-2', 'short', 'short')$$,
  'push: bad keys refused');
select nt.throws($$insert into public.push_subscriptions (company_id, profile_id, endpoint, p256dh, auth_key)
  values ((select id from public.companies limit 1), '83000000-0000-0000-0000-0000000000e1',
          'https://push.example.com/send/evil', repeat('k', 87), repeat('a', 22))$$,
  'push: cannot register a device for someone else');

select nt.login('93000000-0000-0000-0000-0000000000e1');
select nt.ok((select count(*) = 0 from public.push_subscriptions), 'push: cannot see another person''s devices');
select public.push_unsubscribe('https://push.example.com/send/device-1');
select nt.login('93000000-0000-0000-0000-0000000000e2');
select nt.ok((select count(*) = 1 from public.push_subscriptions), 'push: another person cannot remove my device');
-- Same browser, next person signs in: the device moves to them
select nt.login('93000000-0000-0000-0000-0000000000e1');
select public.push_subscribe('https://push.example.com/send/device-1', repeat('k', 87), repeat('a', 22), 'Shared laptop');
select nt.ok((select count(*) = 1 from public.push_subscriptions), 'push: shared device now belongs to the new person');
select public.push_unsubscribe('https://push.example.com/send/device-1');
select nt.ok((select count(*) = 0 from public.push_subscriptions), 'push: turned off');

-- A new notification with a device but no pg_net / config still saves fine
select public.push_subscribe('https://push.example.com/send/device-3', repeat('k', 87), repeat('a', 22));
select nt.login('93000000-0000-0000-0000-0000000000c1');
select public.decide_expense((select id from public.expenses where description = 'Dinner at site'), 'approved', null);
select nt.ok(nt.count('83000000-0000-0000-0000-0000000000e1', 'expense_approved') = 1,
  'push not configured: notification still written');

-- Signed-out visitors see nothing and can call nothing
reset role;
set local role anon;
select nt.throws($$select count(*) from public.notifications$$, 'anon: no notifications');
select nt.throws($$select public.notifications_mark_read()$$, 'anon: cannot mark read');
select nt.throws($$select public.push_subscribe('https://push.example.com/x', repeat('k', 87), repeat('a', 22))$$, 'anon: cannot add a device');

rollback;

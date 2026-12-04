-- =============================================================================
-- Savings on a trip (20261204160000_trip_savings.sql)
-- Runs in a transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
begin;

create schema ts;
grant usage on schema ts to authenticated, anon;
create function ts.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function ts.throws(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok - % (blocked: %)', label, sqlerrm; return; end;
  raise exception 'FAIL: % (statement succeeded)', label;
end $$;
create function ts.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
create function ts.saving(t uuid) returns numeric language sql security definer set search_path = '' as $$
  select savings_amount from public.travel_records where id = t
$$;
grant execute on all functions in schema ts to authenticated, anon;

insert into public.profiles (id, employee_id, full_name, email, role) values
  ('87000000-0000-0000-0000-0000000000c1', 'TSDK', 'Tara Desk',  'tsdk@x.example', 'company_admin'),
  ('87000000-0000-0000-0000-0000000000e1', 'TSE1', 'Ravi Kumar', 'tse1@x.example', 'employee');
insert into auth.users (id, email, email_confirmed_at) values
  ('97000000-0000-0000-0000-0000000000c1', 'tsdk@x.example', now()),
  ('97000000-0000-0000-0000-0000000000e1', 'tse1@x.example', now());
insert into public.travel_records (id, employee_id, origin, destination, departure_date, amount, booking_type, project_raw) values
  ('a7000000-0000-0000-0000-000000000001', '87000000-0000-0000-0000-0000000000e1', 'Hyderabad', 'Paradip', '2026-12-20', 6200, 'train', 'Paradip Terminal');

set local role authenticated;

-- The Travel Desk types a saving and how it was made
select ts.login('97000000-0000-0000-0000-0000000000c1');
update public.travel_records set savings_amount = 1800, savings_reason = 'Train instead of flight'
 where id = 'a7000000-0000-0000-0000-000000000001';
select ts.ok(ts.saving('a7000000-0000-0000-0000-000000000001') = 1800, 'desk: saving is stored');
select ts.throws($$update public.travel_records set savings_amount = 500, savings_reason = null where id = 'a7000000-0000-0000-0000-000000000001'$$,
  'a saving without a reason is refused');
select ts.throws($$update public.travel_records set savings_amount = -10 where id = 'a7000000-0000-0000-0000-000000000001'$$,
  'a negative saving is refused');
select ts.throws($$update public.travel_records set savings_reason = repeat('x', 501) where id = 'a7000000-0000-0000-0000-000000000001'$$,
  'a reason over 500 characters is refused');
update public.travel_records set savings_amount = null, savings_reason = null where id = 'a7000000-0000-0000-0000-000000000001';
select ts.ok(ts.saving('a7000000-0000-0000-0000-000000000001') is null, 'desk: a saving can be cleared');
update public.travel_records set savings_amount = 1800, savings_reason = 'Train instead of flight' where id = 'a7000000-0000-0000-0000-000000000001';

-- The employee can read the saving on their own trip but not change it
select ts.login('97000000-0000-0000-0000-0000000000e1');
select ts.ok((select savings_reason from public.travel_records where id = 'a7000000-0000-0000-0000-000000000001') = 'Train instead of flight',
  'employee: sees the saving on their own trip');
update public.travel_records set savings_amount = 99999, savings_reason = 'mine' where id = 'a7000000-0000-0000-0000-000000000001';
select ts.ok(ts.saving('a7000000-0000-0000-0000-000000000001') = 1800, 'employee: cannot change the saving');

rollback;

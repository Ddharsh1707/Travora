-- =============================================================================
-- Travel policy (20261205140000_travel_policy.sql)
--  * Designations map to bands; "Senior Engineer - Civil" falls back to
--    "Senior Engineer"; unknown or blank designations have no band.
--  * Every new request is checked: short_notice (5 days train/bus, 7 days
--    flight or hotel) and flight_not_allowed (bands that may not fly).
--  * Flags are always set by the database; the reason is stored as sent.
--  * travel_policy_preview(): yourself, or people you can see; limits by
--    city class.
--  * Everyone can read the policy; nobody can change it through the API.
-- Runs in a transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
begin;

create schema tpol;
grant usage on schema tpol to authenticated, anon;
create function tpol.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function tpol.throws(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok - % (blocked: %)', label, sqlerrm; return; end;
  raise exception 'FAIL: % (statement succeeded)', label;
end $$;
create function tpol.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
create function tpol.d(n int) returns date language sql stable as $$
  select (now() at time zone 'Asia/Kolkata')::date + n
$$;
create function tpol.req(p_id uuid) returns public.travel_requests language sql security definer set search_path = '' as $$
  select * from public.travel_requests where id = p_id
$$;
create function tpol.band(p text) returns text language sql security definer set search_path = '' as $$
  select private.policy_band_of(private.default_company_id(), p)
$$;
grant execute on all functions in schema tpol to authenticated, anon;

insert into public.profiles (id, employee_id, full_name, email, department, designation, role) values
  ('8b000000-0000-0000-0000-0000000000a1', 'PMD1', 'Mala MD',      'pmd1@pol.example', 'Management', 'Managing Director', 'admin'),
  ('8b000000-0000-0000-0000-0000000000c1', 'PDSK', 'Uma Desk',     'pdsk@pol.example', 'Admin',      'Assistant Manager - HR', 'company_admin'),
  ('8b000000-0000-0000-0000-0000000000e1', 'PE01', 'Ravi Engineer','pe01@pol.example', 'Projects',   'Senior Engineer - Civil', 'employee'),
  ('8b000000-0000-0000-0000-0000000000e2', 'PE02', 'Gita GM',      'pe02@pol.example', 'Projects',   'GM', 'employee'),
  ('8b000000-0000-0000-0000-0000000000e3', 'PE03', 'Nobody Set',   'pe03@pol.example', 'Projects',   null, 'employee');
insert into auth.users (id, email, email_confirmed_at) values
  ('9b000000-0000-0000-0000-0000000000a1', 'pmd1@pol.example', now()),
  ('9b000000-0000-0000-0000-0000000000c1', 'pdsk@pol.example', now()),
  ('9b000000-0000-0000-0000-0000000000e1', 'pe01@pol.example', now()),
  ('9b000000-0000-0000-0000-0000000000e2', 'pe02@pol.example', now()),
  ('9b000000-0000-0000-0000-0000000000e3', 'pe03@pol.example', now());

-- ---------------------------------------------------------------------------
-- 1. The policy values and the designation bands
-- ---------------------------------------------------------------------------
select tpol.ok((select count(*) = 6 from public.policy_bands where company_id = private.default_company_id()),
  'six bands from the policy');
select tpol.ok((select not can_fly and hotel_a = 2500 and hotel_b = 1500 and hotel_c = 1000 and food_own = 300
                  from public.policy_bands where company_id = private.default_company_id() and band = 'executive'),
  'Executive Level: no flight, hotel 2,500 / 1,500 / 1,000, food 300 (Tables 6, 8, 9)');
select tpol.ok((select can_fly and hotel_a = 5000 and hotel_abroad_usd = 150
                  from public.policy_bands where company_id = private.default_company_id() and band = 'functional_head'),
  'Functional Heads: may fly, hotel 5,000 (Class A), USD 150 abroad');
select tpol.ok((select notice_days_flight = 7 and notice_days_other = 5 from public.policy_settings
                 where company_id = private.default_company_id()),
  'notice period: 7 days flight or hotel, 5 days otherwise');
select tpol.ok(tpol.band('Senior Engineer') = 'executive' and tpol.band('SENIOR ENGINEER - CIVIL') = 'executive'
           and tpol.band('DGM - Logistics') = 'functional_head' and tpol.band('Dy. Manager') = 'managerial'
           and tpol.band('GET - Civil') = 'trainee' and tpol.band('Office Boy') = 'operator'
           and tpol.band('Executive Director') = 'top_management',
  'designations match without case, dots or dashes, and fall back to the longest known title');
select tpol.ok(tpol.band('manger') is null and tpol.band(null) is null and tpol.band('  ') is null,
  'unknown and blank designations have no band');

-- ---------------------------------------------------------------------------
-- 2. Each new request is checked
-- ---------------------------------------------------------------------------
set local role authenticated;
select tpol.login('9b000000-0000-0000-0000-0000000000e1');   -- Executive Level

insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type, policy_reason) values
  ('ab000000-0000-0000-0000-000000000001', '8b000000-0000-0000-0000-0000000000e1', 'Hyderabad', 'Kakinada', tpol.d(3), 'Site inspection', 'flight', '  Client called a meeting  ');
select tpol.ok((select policy_band = 'executive' and policy_flags = array['short_notice', 'flight_not_allowed']
                   and policy_reason = 'Client called a meeting' and policy_checked_at is not null
                  from tpol.req('ab000000-0000-0000-0000-000000000001')),
  'executive: a flight in 3 days is short notice and not allowed; the reason is kept');

insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type) values
  ('ab000000-0000-0000-0000-000000000002', '8b000000-0000-0000-0000-0000000000e1', 'Hyderabad', 'Vizag', tpol.d(10), 'Audit', 'train'),
  ('ab000000-0000-0000-0000-000000000003', '8b000000-0000-0000-0000-0000000000e1', 'Hyderabad', 'Vizag', tpol.d(4),  'Audit', 'train'),
  ('ab000000-0000-0000-0000-000000000004', '8b000000-0000-0000-0000-0000000000e1', 'Hyderabad', 'Vizag', tpol.d(5),  'Audit', 'bus');
insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type, hotel_required, hotel_city) values
  ('ab000000-0000-0000-0000-000000000005', '8b000000-0000-0000-0000-0000000000e1', 'Hyderabad', 'Vizag', tpol.d(6),  'Audit', 'train', true, 'Vizag');
select tpol.ok((select policy_flags = '{}' from tpol.req('ab000000-0000-0000-0000-000000000002')),
  'executive: a train in 10 days is within the policy');
select tpol.ok((select policy_flags = array['short_notice'] from tpol.req('ab000000-0000-0000-0000-000000000003')),
  'train in 4 days: short notice (5 days needed)');
select tpol.ok((select policy_flags = '{}' from tpol.req('ab000000-0000-0000-0000-000000000004')),
  'bus in exactly 5 days: within the policy');
select tpol.ok((select policy_flags = array['short_notice'] from tpol.req('ab000000-0000-0000-0000-000000000005')),
  'train with a hotel in 6 days: short notice (7 days needed with a hotel)');

-- The database sets the flags, whatever the client sends
insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type,
                                    policy_band, policy_flags, policy_checked_at, policy_reason) values
  ('ab000000-0000-0000-0000-000000000006', '8b000000-0000-0000-0000-0000000000e1', 'Hyderabad', 'Delhi', tpol.d(20), 'Review', 'flight',
   'top_management', '{}', '2020-01-01', 'Because');
select tpol.ok((select policy_band = 'executive' and policy_flags = array['flight_not_allowed'] and policy_checked_at > '2020-01-02'
                  from tpol.req('ab000000-0000-0000-0000-000000000006')),
  'a client cannot set its own band or clear the flags');

-- Cancelling keeps the stored check; changing the date checks again from the day it was sent
update public.travel_requests set status = 'cancelled' where id = 'ab000000-0000-0000-0000-000000000003';
select tpol.ok((select status = 'cancelled' and policy_flags = array['short_notice'] from tpol.req('ab000000-0000-0000-0000-000000000003')),
  'cancelling keeps the flags');
update public.travel_requests set departure_date = tpol.d(12) where id = 'ab000000-0000-0000-0000-000000000005';
select tpol.ok((select policy_flags = '{}' from tpol.req('ab000000-0000-0000-0000-000000000005')),
  'moving the trip to 12 days ahead clears short notice');
update public.travel_requests set policy_flags = '{}', policy_band = 'top_management' where id = 'ab000000-0000-0000-0000-000000000001';
select tpol.ok((select policy_band = 'executive' and policy_flags = array['short_notice', 'flight_not_allowed']
                  from tpol.req('ab000000-0000-0000-0000-000000000001')),
  'the flags cannot be edited away later');

-- A Functional Head may fly; no designation means only the notice is checked
select tpol.login('9b000000-0000-0000-0000-0000000000e2');
insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type) values
  ('ab000000-0000-0000-0000-000000000007', '8b000000-0000-0000-0000-0000000000e2', 'Hyderabad', 'Mumbai', tpol.d(10), 'Client', 'flight'),
  ('ab000000-0000-0000-0000-000000000008', '8b000000-0000-0000-0000-0000000000e2', 'Hyderabad', 'Mumbai', tpol.d(6),  'Client', 'flight');
select tpol.ok((select policy_band = 'functional_head' and policy_flags = '{}' from tpol.req('ab000000-0000-0000-0000-000000000007')),
  'functional head: a flight in 10 days is within the policy');
select tpol.ok((select policy_flags = array['short_notice'] from tpol.req('ab000000-0000-0000-0000-000000000008')),
  'functional head: a flight in 6 days is short notice (7 days needed)');

select tpol.login('9b000000-0000-0000-0000-0000000000e3');
insert into public.travel_requests (id, employee_id, origin, destination, departure_date, purpose, travel_type) values
  ('ab000000-0000-0000-0000-000000000009', '8b000000-0000-0000-0000-0000000000e3', 'Hyderabad', 'Mumbai', tpol.d(10), 'Client', 'flight'),
  ('ab000000-0000-0000-0000-000000000010', '8b000000-0000-0000-0000-0000000000e3', 'Hyderabad', 'Mumbai', tpol.d(2),  'Client', 'flight');
select tpol.ok((select policy_band is null and policy_flags = '{}' from tpol.req('ab000000-0000-0000-0000-000000000009')),
  'no designation: no band, and a flight is not flagged');
select tpol.ok((select policy_flags = array['short_notice'] from tpol.req('ab000000-0000-0000-0000-000000000010')),
  'no designation: short notice is still flagged');

-- ---------------------------------------------------------------------------
-- 3. The preview for the request form
-- ---------------------------------------------------------------------------
select tpol.login('9b000000-0000-0000-0000-0000000000e1');
select tpol.ok((select p->>'band' = 'executive' and p->>'band_label' = 'Executive Level' and p->>'city_class' = 'A'
                   and (p->>'hotel_cap')::numeric = 2500 and (p->>'food_hotel')::numeric = 700
                   and (p->>'notice_days')::int = 7 and (p->>'days_ahead')::int = 3
                   and p->'flags' = '["short_notice", "flight_not_allowed"]'::jsonb
                  from (select public.travel_policy_preview('8b000000-0000-0000-0000-0000000000e1', 'flight', tpol.d(3), false, 'Hyderabad (HYD)') p) x),
  'preview: Hyderabad is Class A, limits and flags for an executive''s flight');
select tpol.ok((select (p->>'hotel_cap')::numeric = 1500 and p->>'city_class' = 'B' and (p->>'notice_days')::int = 5 and p->'flags' = '[]'::jsonb
                  from (select public.travel_policy_preview('8b000000-0000-0000-0000-0000000000e1', 'train', tpol.d(9), false, 'Visakhapatnam, AP') p) x),
  'preview: Visakhapatnam is Class B; a train in 9 days is fine');
select tpol.ok((select (p->>'hotel_cap')::numeric = 1000 and p->>'city_class' = 'C'
                  from (select public.travel_policy_preview('8b000000-0000-0000-0000-0000000000e1', 'train', tpol.d(9), true, 'Tuni') p) x),
  'preview: any other city is Class C');
select tpol.throws($$select public.travel_policy_preview('8b000000-0000-0000-0000-0000000000e2', 'flight', current_date + 10, false, 'Delhi')$$,
  'an employee cannot preview another employee''s policy');

select tpol.login('9b000000-0000-0000-0000-0000000000c1');   -- Travel Desk
select tpol.ok((select p->>'band' = 'functional_head' and (p->>'can_fly')::boolean
                  from (select public.travel_policy_preview('8b000000-0000-0000-0000-0000000000e2', 'flight', tpol.d(10), false, 'Delhi') p) x),
  'the Travel Desk can preview anyone''s policy');

-- ---------------------------------------------------------------------------
-- 4. Reading and changing the policy
-- ---------------------------------------------------------------------------
select tpol.login('9b000000-0000-0000-0000-0000000000e1');
select tpol.ok((select count(*) from public.policy_bands) = 6 and (select count(*) from public.policy_designations) > 30
           and (select count(*) from public.policy_cities) > 40 and (select count(*) from public.policy_settings) = 1,
  'an employee can read the policy');
select tpol.throws($$update public.policy_bands set can_fly = true where band = 'executive'$$, 'an employee cannot change a band');
select tpol.throws($$insert into public.policy_designations (designation_key, designation, band) values ('ceo', 'CEO', 'top_management')$$,
  'an employee cannot add a designation');
select tpol.login('9b000000-0000-0000-0000-0000000000a1');
select tpol.throws($$update public.policy_settings set notice_days_other = 0$$, 'not even the Director can change it through the API yet');
reset role;

set local role anon;
select tpol.throws($$select public.travel_policy_preview('8b000000-0000-0000-0000-0000000000e1', 'flight', current_date + 3, false, 'Delhi')$$,
  'signed-out visitors cannot preview');
select tpol.throws($$select count(*) from public.policy_bands$$, 'signed-out visitors cannot read the policy');
reset role;

rollback;

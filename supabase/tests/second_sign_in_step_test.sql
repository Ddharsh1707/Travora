-- =============================================================================
-- Second sign-in step (20261204100000_second_sign_in_step.sql)
--  * Director / Travel Desk with only a password (aal1) get employee access.
--  * After the authenticator code (aal2) they get their full access back.
--  * Employees are not asked for the second step.
--  * The Director can reset someone's authenticator; it signs them out and is
--    audited. Nobody can reset their own, and Travel Desk cannot reset the Director.
--  * The emergency switch turns the requirement off.
-- Runs in a transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
begin;

create schema ss;
grant usage on schema ss to authenticated, anon;
create function ss.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function ss.throws(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok - % (blocked: %)', label, sqlerrm; return; end;
  raise exception 'FAIL: % (statement succeeded)', label;
end $$;
create function ss.login(uid uuid, aal text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
$$;
-- Supabase keeps authenticator apps here (stand-in for the local test server).
create table if not exists auth.mfa_factors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  friendly_name text,
  factor_type text not null default 'totp',
  status text not null default 'verified',
  created_at timestamptz default now()
);

create function ss.factors(uid uuid) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from auth.mfa_factors where user_id = uid
$$;
create function ss.sessions(uid uuid) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from auth.sessions where user_id = uid
$$;
grant execute on all functions in schema ss to authenticated, anon;

insert into public.profiles (id, employee_id, full_name, email, role) values
  ('85000000-0000-0000-0000-0000000000a1', 'SSDR', 'Asha Director', 'asha@ss.example', 'admin'),
  ('85000000-0000-0000-0000-0000000000c1', 'SSTD', 'Bala Desk',     'bala@ss.example', 'company_admin'),
  ('85000000-0000-0000-0000-0000000000e1', 'SSEM', 'Chitra Kumar',  'chitra@ss.example', 'employee');
insert into auth.users (id, email, email_confirmed_at) values
  ('95000000-0000-0000-0000-0000000000a1', 'asha@ss.example',   now()),
  ('95000000-0000-0000-0000-0000000000c1', 'bala@ss.example',   now()),
  ('95000000-0000-0000-0000-0000000000e1', 'chitra@ss.example', now());
insert into auth.mfa_factors (user_id, friendly_name) values
  ('95000000-0000-0000-0000-0000000000a1', 'Trapple'),
  ('95000000-0000-0000-0000-0000000000c1', 'Trapple');
insert into auth.sessions (user_id) values
  ('95000000-0000-0000-0000-0000000000c1'), ('95000000-0000-0000-0000-0000000000c1');

-- The rule is tested switched on (20261204120000 switched it off for now).
update private.sign_in_settings set second_step_for_leaders = true;

set local role authenticated;

-- ---------------------------------------------------------------------------
-- 1. Password only (aal1)
-- ---------------------------------------------------------------------------
select ss.login('95000000-0000-0000-0000-0000000000a1', 'aal1');
select ss.ok((select role from public.get_my_profile()) = 'employee', 'Director with password only: employee access');
select ss.ok((select public.get_my_sign_in_step() = '{"required": true, "done": false}'::jsonb), 'Director with password only: second step asked for');
select ss.ok((select count(*) from public.profiles where email like '%@ss.example') = 1, 'Director with password only: sees only their own record');
select ss.throws($$select public.admin_reset_second_step('85000000-0000-0000-0000-0000000000c1')$$,
  'Director with password only: cannot reset an authenticator');

select ss.login('95000000-0000-0000-0000-0000000000c1', 'aal1');
select ss.ok((select role from public.get_my_profile()) = 'employee', 'Travel Desk with password only: employee access');

-- A token with no aal claim counts as password only.
select set_config('request.jwt.claims', json_build_object('sub', '95000000-0000-0000-0000-0000000000a1', 'role', 'authenticated')::text, true);
select ss.ok((select role from public.get_my_profile()) = 'employee', 'Token without aal: employee access');

select ss.login('95000000-0000-0000-0000-0000000000e1', 'aal1');
select ss.ok((select role from public.get_my_profile()) = 'employee', 'Employee: unchanged');
select ss.ok((select public.get_my_sign_in_step() = '{"required": false, "done": false}'::jsonb), 'Employee: no second step');

-- ---------------------------------------------------------------------------
-- 2. With the authenticator code (aal2)
-- ---------------------------------------------------------------------------
select ss.login('95000000-0000-0000-0000-0000000000a1', 'aal2');
select ss.ok((select role from public.get_my_profile()) = 'admin', 'Director with code: Director access');
select ss.ok((select public.get_my_sign_in_step() = '{"required": true, "done": true}'::jsonb), 'Director with code: step done');
select ss.ok((select count(*) from public.profiles where email like '%@ss.example') = 3, 'Director with code: sees everyone');

select ss.login('95000000-0000-0000-0000-0000000000c1', 'aal2');
select ss.ok((select role from public.get_my_profile()) = 'company_admin', 'Travel Desk with code: Travel Desk access');

-- ---------------------------------------------------------------------------
-- 3. Resetting an authenticator
-- ---------------------------------------------------------------------------
select ss.throws($$select public.admin_reset_second_step('85000000-0000-0000-0000-0000000000a1')$$,
  'Travel Desk cannot reset the Director''s authenticator');
select ss.throws($$select public.admin_reset_second_step('85000000-0000-0000-0000-0000000000c1')$$,
  'Nobody can reset their own authenticator');
select ss.ok(public.admin_reset_second_step('85000000-0000-0000-0000-0000000000e1') = 0, 'Travel Desk can reset an employee (none set up)');

select ss.login('95000000-0000-0000-0000-0000000000a1', 'aal2');
select ss.ok(public.admin_reset_second_step('85000000-0000-0000-0000-0000000000c1') = 1, 'Director resets the Travel Desk authenticator');
select ss.ok(ss.factors('95000000-0000-0000-0000-0000000000c1') = 0, 'Their authenticator is removed');
select ss.ok(ss.sessions('95000000-0000-0000-0000-0000000000c1') = 0, 'They are signed out everywhere');
select ss.ok(ss.factors('95000000-0000-0000-0000-0000000000a1') = 1, 'The Director''s own authenticator is kept');
reset role;
select ss.ok(exists (select 1 from public.audit_logs where action = 'reset_second_step'
                       and entity_id = '85000000-0000-0000-0000-0000000000c1'), 'The reset is written to the audit log');
set local role authenticated;

select ss.login('95000000-0000-0000-0000-0000000000e1', 'aal1');
select ss.throws($$select public.admin_reset_second_step('85000000-0000-0000-0000-0000000000c1')$$,
  'An employee cannot reset anyone');

-- The switch is not reachable from the app
select ss.throws($$select * from private.sign_in_settings$$, 'Signed-in people cannot read the switch');
select ss.throws($$update private.sign_in_settings set second_step_for_leaders = false$$, 'Signed-in people cannot turn it off');

-- ---------------------------------------------------------------------------
-- 4. Emergency switch (SQL editor only)
-- ---------------------------------------------------------------------------
reset role;
update private.sign_in_settings set second_step_for_leaders = false;
set local role authenticated;
select ss.login('95000000-0000-0000-0000-0000000000a1', 'aal1');
select ss.ok((select role from public.get_my_profile()) = 'admin', 'Switch off: Director gets access with the password');
select ss.ok((select public.get_my_sign_in_step() ->> 'required') = 'false', 'Switch off: no second step asked for');
reset role;
update private.sign_in_settings set second_step_for_leaders = true;

rollback;

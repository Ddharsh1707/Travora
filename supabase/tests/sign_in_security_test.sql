-- =============================================================================
-- Sign-in security (20261203170000_sign_in_security.sql)
--  * Google sign-ins get an employee record only for allowed company domains.
--  * Marking someone as left, changing their role or unlinking their login
--    ends their sessions; other changes do not.
--  * A sign-in from a new device writes an alert; the first device and a
--    known device do not. Nobody can read the new tables through the API.
-- Runs in a transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
begin;

create schema si;
grant usage on schema si to authenticated, anon;
create function si.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function si.throws(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok - % (blocked: %)', label, sqlerrm; return; end;
  raise exception 'FAIL: % (statement succeeded)', label;
end $$;
create function si.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
create function si.sessions(uid uuid) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from auth.sessions where user_id = uid
$$;
create function si.alerts(uid uuid) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from private.sign_in_alerts where user_id = uid
$$;
grant execute on all functions in schema si to authenticated, anon;

-- ---------------------------------------------------------------------------
-- 1. Google sign-in
-- ---------------------------------------------------------------------------
delete from private.signup_allowed_domains;
insert into private.signup_allowed_domains (domain) values ('mahathi.example');

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values
  ('94000000-0000-0000-0000-000000000001', 'gita@mahathi.example', now(),
   '{"provider": "google", "providers": ["google"]}', '{"full_name": "Gita Rao", "name": "Gita Rao"}'),
  ('94000000-0000-0000-0000-000000000002', 'someone@gmail.example', now(),
   '{"provider": "google", "providers": ["google"]}', '{"full_name": "Outside Person"}');

select si.ok((select role = 'employee' and full_name = 'Gita Rao' and active
                from public.profiles where user_id = '94000000-0000-0000-0000-000000000001'),
  'Google sign-in from the company domain: employee record created, lowest role');
select si.ok(not exists (select 1 from public.profiles where user_id = '94000000-0000-0000-0000-000000000002'),
  'Google sign-in from another domain: no record, so no access');
select si.ok(exists (select 1 from public.audit_logs where action = 'self_signup' and metadata ->> 'source' = 'google'),
  'Google sign-in is written to the audit log');

-- A Google login for someone the Travel Desk already added keeps their record and role
insert into public.profiles (id, employee_id, full_name, email, role) values
  ('84000000-0000-0000-0000-0000000000c1', 'SIDK', 'Sanjay Desk', 'sanjay@mahathi.example', 'company_admin');
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  ('94000000-0000-0000-0000-0000000000c1', 'sanjay@mahathi.example', now(), '{"provider": "google", "providers": ["google"]}');
select si.ok((select user_id = '94000000-0000-0000-0000-0000000000c1' and role = 'company_admin'
                from public.profiles where id = '84000000-0000-0000-0000-0000000000c1'),
  'Google sign-in links an existing record and keeps its role');

-- ---------------------------------------------------------------------------
-- 2. Sessions end when access changes
-- ---------------------------------------------------------------------------
insert into public.profiles (id, employee_id, full_name, email, role) values
  ('84000000-0000-0000-0000-0000000000a1', 'SIDR', 'Sunita Director', 'sunita@mahathi.example', 'admin'),
  ('84000000-0000-0000-0000-0000000000e1', 'SIE1', 'Ravi Kumar',      'ravi@mahathi.example',   'employee'),
  ('84000000-0000-0000-0000-0000000000e2', 'SIE2', 'Meena Iyer',      'meena@mahathi.example',  'employee');
insert into auth.users (id, email, email_confirmed_at) values
  ('94000000-0000-0000-0000-0000000000a1', 'sunita@mahathi.example', now()),
  ('94000000-0000-0000-0000-0000000000e1', 'ravi@mahathi.example',   now()),
  ('94000000-0000-0000-0000-0000000000e2', 'meena@mahathi.example',  now());

insert into auth.sessions (user_id, user_agent, ip) values
  ('94000000-0000-0000-0000-0000000000e1', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', '10.0.0.1'),
  ('94000000-0000-0000-0000-0000000000e1', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', '10.0.0.1'),
  ('94000000-0000-0000-0000-0000000000e2', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15', '10.0.0.2');
select si.ok(si.sessions('94000000-0000-0000-0000-0000000000e1') = 2, 'setup: Ravi has two sessions');

-- A change that is not about access keeps people signed in
update public.profiles set department = 'Projects' where id = '84000000-0000-0000-0000-0000000000e1';
select si.ok(si.sessions('94000000-0000-0000-0000-0000000000e1') = 2, 'department change: still signed in');

set local role authenticated;
select si.login('94000000-0000-0000-0000-0000000000a1');

-- Role change: switched off by default (20261203200000_role_change_signout_off.sql)
select public.admin_set_role('84000000-0000-0000-0000-0000000000e1', 'company_admin');
select si.ok(si.sessions('94000000-0000-0000-0000-0000000000e1') = 2, 'role changed, switch off: still signed in');

-- With the switch on, a role change ends every session
reset role;
update private.security_settings set end_sessions_on_role_change = true;
set local role authenticated;
select si.login('94000000-0000-0000-0000-0000000000a1');
select public.admin_set_role('84000000-0000-0000-0000-0000000000e1', 'employee');
select si.ok(si.sessions('94000000-0000-0000-0000-0000000000e1') = 0, 'role changed, switch on: every session ended');
select si.ok(exists (select 1 from public.audit_logs where action = 'end_sessions' and metadata ->> 'reason' = 'role_changed'),
  'role change sign-out is written to the audit log');

-- Marked as left
select public.admin_set_active('84000000-0000-0000-0000-0000000000e2', false);
select si.ok(si.sessions('94000000-0000-0000-0000-0000000000e2') = 0, 'marked as left: every session ended');

-- Marked active again does not need a sign-out
reset role;
insert into auth.sessions (user_id, user_agent) values ('94000000-0000-0000-0000-0000000000e2', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) Version/17.5 Safari/605.1.15');
set local role authenticated;
select si.login('94000000-0000-0000-0000-0000000000a1');
select public.admin_set_active('84000000-0000-0000-0000-0000000000e2', true);
select si.ok(si.sessions('94000000-0000-0000-0000-0000000000e2') = 1, 'marked active again: session kept');

-- Login unlinked from the record
reset role;
update public.profiles set user_id = null where id = '84000000-0000-0000-0000-0000000000e2';
select si.ok(si.sessions('94000000-0000-0000-0000-0000000000e2') = 0, 'login unlinked: its sessions ended');

-- ---------------------------------------------------------------------------
-- 3. New-device alerts
-- ---------------------------------------------------------------------------
select si.ok(private.device_label('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36') = 'Chrome on Windows', 'label: Chrome on Windows');
select si.ok(private.device_label('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1') = 'Safari on iPhone', 'label: Safari on iPhone');
select si.ok(private.device_label('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36') = 'Chrome on Android', 'label: Chrome on Android');
select si.ok(private.device_label('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0') = 'Edge on Windows', 'label: Edge on Windows');
select si.ok(private.device_label('Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:132.0) Gecko/20100101 Firefox/132.0') = 'Firefox on Mac', 'label: Firefox on Mac');
select si.ok(private.device_label(null) = 'Unknown browser on an unknown device', 'label: no user agent');

-- Sunita's first ever sign-in: recorded, no alert
insert into auth.sessions (user_id, user_agent, ip) values
  ('94000000-0000-0000-0000-0000000000a1', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36', '10.1.1.1');
select si.ok(si.alerts('94000000-0000-0000-0000-0000000000a1') = 0, 'first device: no alert');

-- Same browser and system after an update: no alert
insert into auth.sessions (user_id, user_agent, ip) values
  ('94000000-0000-0000-0000-0000000000a1', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', '10.1.1.9');
select si.ok(si.alerts('94000000-0000-0000-0000-0000000000a1') = 0, 'known device after a browser update: no alert');

-- A phone she has never used: one alert
insert into auth.sessions (user_id, user_agent, ip) values
  ('94000000-0000-0000-0000-0000000000a1', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1', '49.36.1.2');
select si.ok(si.alerts('94000000-0000-0000-0000-0000000000a1') = 1, 'new device: one alert');
select si.ok((select device = 'Safari on iPhone' and ip = '49.36.1.2' and not queued
                from private.sign_in_alerts where user_id = '94000000-0000-0000-0000-0000000000a1'),
  'alert records the device and address; nothing sent while the function is not set up');

-- The same phone again: no second alert
insert into auth.sessions (user_id, user_agent, ip) values
  ('94000000-0000-0000-0000-0000000000a1', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1', '49.36.1.3');
select si.ok(si.alerts('94000000-0000-0000-0000-0000000000a1') = 1, 'known phone again: no new alert');

-- ---------------------------------------------------------------------------
-- 4. Nobody reaches the new tables or functions through the API
-- ---------------------------------------------------------------------------
select si.ok(not has_table_privilege('authenticated', 'private.sign_in_devices', 'select,insert,update,delete'), 'signed-in users cannot touch sign_in_devices');
select si.ok(not has_table_privilege('authenticated', 'private.sign_in_alerts', 'select,insert,update,delete'), 'signed-in users cannot touch sign_in_alerts');
select si.ok(not has_table_privilege('authenticated', 'private.sign_in_alert_config', 'select,insert,update,delete'), 'signed-in users cannot read the alert secret');
select si.ok(not has_table_privilege('authenticated', 'private.security_settings', 'select,insert,update,delete'), 'signed-in users cannot flip the security switches');
select si.ok(not has_function_privilege('authenticated', 'private.end_sessions_on_access_change()', 'execute'), 'signed-in users cannot call the sign-out trigger');
select si.ok(not has_function_privilege('authenticated', 'private.on_new_session()', 'execute'), 'signed-in users cannot call the alert trigger');
select si.ok((select pg_get_userbyid(p.proowner) <> 'trapple_definer' from pg_proc p where p.oid = 'private.on_new_session()'::regprocedure),
  'the alert trigger stays with the owner (it reads auth.users and calls pg_net)');

set local role authenticated;
select si.login('94000000-0000-0000-0000-0000000000a1');
select si.throws($$select count(*) from private.sign_in_alerts$$, 'Director: cannot read alerts through the API');
reset role;
set local role anon;
select si.throws($$select count(*) from private.sign_in_devices$$, 'anon: cannot read devices');

rollback;

-- =============================================================================
-- Demobilization requests go to the team the site manager picks
-- (20261203180000_site_request_destination.sql). Runs in a transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
begin;

create schema srd;
grant usage on schema srd to authenticated, anon;
create function srd.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function srd.throws(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok - % (blocked: %)', label, sqlerrm; return; end;
  raise exception 'FAIL: % (statement succeeded)', label;
end $$;
create function srd.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
grant execute on all functions in schema srd to authenticated, anon;

insert into public.profiles (id, employee_id, full_name, email, department, role) values
  ('85000000-0000-0000-0000-0000000000a1', 'DDIR', 'Dest Director', 'ddir@x.example', 'Management', 'admin'),
  ('85000000-0000-0000-0000-0000000000c1', 'DDSK', 'Dest Desk',     'ddsk@x.example', 'Admin',      'company_admin'),
  ('85000000-0000-0000-0000-0000000000b1', 'DSM1', 'Dest Site',     'dsm1@x.example', 'Projects',   'employee'),
  ('85000000-0000-0000-0000-0000000000e1', 'DE01', 'Anu Fitter',    'de01@x.example', 'Site',       'employee'),
  ('85000000-0000-0000-0000-0000000000e2', 'DE02', 'Babu Welder',   'de02@x.example', 'Site',       'employee'),
  ('85000000-0000-0000-0000-0000000000e3', 'DE03', 'Chandra Rigger','de03@x.example', 'Site',       'employee');
insert into auth.users (id, email, email_confirmed_at) values
  ('95000000-0000-0000-0000-0000000000a1', 'ddir@x.example', now()),
  ('95000000-0000-0000-0000-0000000000c1', 'ddsk@x.example', now()),
  ('95000000-0000-0000-0000-0000000000b1', 'dsm1@x.example', now());

set local role authenticated;

select srd.login('95000000-0000-0000-0000-0000000000c1');
select public.site_manager_set('85000000-0000-0000-0000-0000000000b1', true);
select public.site_manager_assign('85000000-0000-0000-0000-0000000000b1',
  array['85000000-0000-0000-0000-0000000000e1', '85000000-0000-0000-0000-0000000000e2', '85000000-0000-0000-0000-0000000000e3']::uuid[]);

-- --- The site manager picks one of two destinations ------------------------------
select srd.login('95000000-0000-0000-0000-0000000000b1');
select srd.throws($$select public.site_request_submit('demobilization', null,
  '[{"employee_id": "85000000-0000-0000-0000-0000000000e1", "reason": "Scope finished"}]'::jsonb, 'both')$$,
  'site manager: a demobilization cannot go to both');
select srd.throws($$select public.site_request_submit('demobilization', null,
  '[{"employee_id": "85000000-0000-0000-0000-0000000000e1", "reason": "Scope finished"}]'::jsonb, 'somewhere')$$,
  'site manager: only MD/Director or Travel Desk');
select srd.ok(public.site_request_submit('demobilization', null,
  '[{"employee_id": "85000000-0000-0000-0000-0000000000e1", "reason": "Scope finished"}]'::jsonb, 'director') = 1,
  'site manager: sends one to the MD/Director');
select srd.ok(public.site_request_submit('demobilization', null,
  '[{"employee_id": "85000000-0000-0000-0000-0000000000e2", "reason": "Welding done"}]'::jsonb, 'admin_desk') = 1,
  'site manager: sends one to the Travel Desk');
select srd.throws($$select public.site_request_submit('other', 'Accommodation change',
  '[{"employee_id": "85000000-0000-0000-0000-0000000000e3", "reason": "Room too far from site"}]'::jsonb)$$,
  'site manager: an "Other" request needs a destination too');
select srd.throws($$select public.site_request_submit('other', 'Accommodation change',
  '[{"employee_id": "85000000-0000-0000-0000-0000000000e3", "reason": "Room too far from site"}]'::jsonb, 'both')$$,
  'site manager: an "Other" request cannot go to both');
select srd.ok(public.site_request_submit('other', 'Accommodation change',
  '[{"employee_id": "85000000-0000-0000-0000-0000000000e3", "reason": "Room too far from site"}]'::jsonb, 'admin_desk') = 1,
  'site manager: sends an "Other" request to the Travel Desk');
select srd.ok((select route from public.demobilization_requests where employee_id = '85000000-0000-0000-0000-0000000000e3') = 'admin_desk',
  'site manager: the "Other" request goes only to the Travel Desk');
select srd.ok((select string_agg(route, ',' order by employee_name) from public.demobilization_requests) = 'director,admin_desk,admin_desk',
  'site manager: sees each request with where it went');

-- --- Only the chosen team is told ---------------------------------------------------
select srd.login('95000000-0000-0000-0000-0000000000a1');
select srd.ok((select count(*) = 1 from public.notifications where kind = 'site_request'),
  'director: told only about the MD/Director request');
select srd.login('95000000-0000-0000-0000-0000000000c1');
select srd.ok((select count(*) = 2 from public.notifications where kind = 'site_request'),
  'travel desk: told about the two Travel Desk requests');
select srd.ok(not exists (select 1 from public.notifications n join public.demobilization_requests r on r.id::text = n.entity_id
                           where r.route = 'director'),
  'travel desk: not told about the request sent to the MD/Director');

-- --- Only the chosen team decides ---------------------------------------------------
select srd.throws($$select public.demobilization_decide((select id from public.demobilization_requests where route = 'director'), 'approved')$$,
  'travel desk: cannot decide a request sent to the MD/Director');
select srd.ok((public.demobilization_decide((select id from public.demobilization_requests where route = 'admin_desk' and request_type = 'demobilization'), 'approved')).decided_by_role = 'Travel Desk',
  'travel desk: approves the request sent to the Travel Desk');
select srd.login('95000000-0000-0000-0000-0000000000a1');
select srd.ok((public.demobilization_decide((select id from public.demobilization_requests where route = 'director'), 'more_info', 'Who replaces him?')).status = 'more_info',
  'director: asks for more information on the MD/Director request');

select srd.login('95000000-0000-0000-0000-0000000000b1');
select public.demobilization_reply((select id from public.demobilization_requests where route = 'director'), 'Babu covers it');
select srd.login('95000000-0000-0000-0000-0000000000c1');
select srd.ok((select count(*) = 2 from public.notifications where kind = 'site_request'),
  'travel desk: not told about the answer to the MD/Director');
select srd.login('95000000-0000-0000-0000-0000000000a1');
select srd.ok((select count(*) = 2 from public.notifications where kind = 'site_request'),
  'director: told about the answer');
select srd.ok((public.demobilization_decide((select id from public.demobilization_requests where route = 'director'), 'approved')).decided_by_role = 'MD/Director',
  'director: approves it');

rollback;

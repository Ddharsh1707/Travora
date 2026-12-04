-- =============================================================================
-- Site manager role, request types and the Travel Desk + Director route
-- (20261203140000_site_manager_role.sql, 20261203140100_site_manager_portal.sql).
-- Runs in a transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
begin;

create schema smp;
grant usage on schema smp to authenticated, anon;
create function smp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function smp.throws(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok - % (blocked: %)', label, sqlerrm; return; end;
  raise exception 'FAIL: % (statement succeeded)', label;
end $$;
create function smp.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
grant execute on all functions in schema smp to authenticated, anon;

insert into public.profiles (id, employee_id, full_name, email, department, role) values
  ('83000000-0000-0000-0000-0000000000a1', 'PDIR', 'Portal Director', 'pdir@x.example', 'Management', 'admin'),
  ('83000000-0000-0000-0000-0000000000c1', 'PDSK', 'Portal Desk',     'pdsk@x.example', 'Admin',      'company_admin'),
  ('83000000-0000-0000-0000-0000000000b1', 'PSM1', 'Ravi Site',       'psm1@x.example', 'Projects',   'employee'),
  ('83000000-0000-0000-0000-0000000000b2', 'PSM2', 'Meena Site',      'psm2@x.example', 'Projects',   'employee'),
  ('83000000-0000-0000-0000-0000000000e1', 'PE01', 'Kumar Rigger',    'pe01@x.example', 'Site',       'employee'),
  ('83000000-0000-0000-0000-0000000000e2', 'PE02', 'Latha Fitter',    'pe02@x.example', 'Site',       'employee'),
  ('83000000-0000-0000-0000-0000000000e3', 'PE03', 'Mani Clerk',      'pe03@x.example', 'Office',     'employee');
insert into auth.users (id, email, email_confirmed_at) values
  ('93000000-0000-0000-0000-0000000000a1', 'pdir@x.example', now()),
  ('93000000-0000-0000-0000-0000000000c1', 'pdsk@x.example', now()),
  ('93000000-0000-0000-0000-0000000000b1', 'psm1@x.example', now()),
  ('93000000-0000-0000-0000-0000000000b2', 'psm2@x.example', now()),
  ('93000000-0000-0000-0000-0000000000e3', 'pe03@x.example', now());

set local role authenticated;

-- --- The role ------------------------------------------------------------------
select smp.login('93000000-0000-0000-0000-0000000000e3');
select smp.throws($$select public.admin_set_role('83000000-0000-0000-0000-0000000000e3', 'site_manager')$$,
  'employee: cannot make themselves a site manager');

select smp.login('93000000-0000-0000-0000-0000000000c1');
select smp.ok((public.admin_set_role('83000000-0000-0000-0000-0000000000b1', 'site_manager')).role::text = 'site_manager',
  'travel desk: can give the Site manager role');
select smp.ok(exists (select 1 from public.site_managers where profile_id = '83000000-0000-0000-0000-0000000000b1'),
  'travel desk: the role makes them a site manager');
select smp.ok(public.site_manager_assign('83000000-0000-0000-0000-0000000000b1',
  array['83000000-0000-0000-0000-0000000000e1', '83000000-0000-0000-0000-0000000000e2']::uuid[]) = 2,
  'travel desk: assigns two employees to the site manager');

select smp.login('93000000-0000-0000-0000-0000000000a1');
select public.site_manager_set('83000000-0000-0000-0000-0000000000b2', true);
select smp.ok((select role::text from public.profiles where id = '83000000-0000-0000-0000-0000000000b2') = 'site_manager',
  'director: making someone a site manager on the page gives the role');
select public.site_manager_assign('83000000-0000-0000-0000-0000000000b2', array['83000000-0000-0000-0000-0000000000e3']::uuid[]);

-- --- The site manager portal ---------------------------------------------------
select smp.login('93000000-0000-0000-0000-0000000000b1');
select smp.ok((public.site_manager_me() ->> 'is_site_manager')::boolean, 'site manager: portal knows they are one');
select smp.ok((select count(*) = 2 from public.site_team()), 'site manager: sees only the two employees assigned to them');
select smp.throws($$select public.site_request_submit('demobilization', null,
  '[{"employee_id": "83000000-0000-0000-0000-0000000000e3", "reason": "Not on my team"}]'::jsonb)$$,
  'site manager: cannot request for someone else''s employee');
select smp.throws($$select public.site_request_submit('other', '  ',
  '[{"employee_id": "83000000-0000-0000-0000-0000000000e2", "reason": "Needs moving"}]'::jsonb, 'director')$$,
  'site manager: "Other" needs a typed request');
select smp.throws($$select public.site_request_submit('leave', null,
  '[{"employee_id": "83000000-0000-0000-0000-0000000000e2", "reason": "Needs moving"}]'::jsonb)$$,
  'site manager: only the two request types exist');
select smp.throws($$select public.site_request_submit('demobilization', null,
  '[{"employee_id": "83000000-0000-0000-0000-0000000000e1", "reason": "Rigging scope finished"}]'::jsonb)$$,
  'site manager: a demobilization needs a destination');
select smp.ok(public.site_request_submit('demobilization', 'ignored',
  '[{"employee_id": "83000000-0000-0000-0000-0000000000e1", "reason": "Rigging scope finished"}]'::jsonb, 'admin_desk') = 1,
  'site manager: demobilization request sent to the Travel Desk');
select smp.ok(public.site_request_submit('other', 'Transfer to Vizag site',
  '[{"employee_id": "83000000-0000-0000-0000-0000000000e2", "reason": "Needed for the new tank job"}]'::jsonb, 'director') = 1,
  'site manager: other request sent');
select smp.ok((select route from public.demobilization_requests where request_type = 'demobilization') = 'admin_desk',
  'site manager: the demobilization goes only to the Travel Desk');
select smp.ok((select route from public.demobilization_requests where request_type = 'other') = 'director',
  'site manager: an "Other" request goes only to the MD/Director it was sent to');
select smp.ok((select request_label is null from public.demobilization_requests where request_type = 'demobilization'),
  'site manager: a demobilization request carries no extra label');
select smp.ok((select request_label = 'Transfer to Vizag site' from public.demobilization_requests where request_type = 'other'),
  'site manager: the typed request is kept');
select smp.throws($$select public.demobilization_decide((select id from public.demobilization_requests limit 1), 'approved')$$,
  'site manager: cannot decide their own request');

select smp.login('93000000-0000-0000-0000-0000000000e3');
select smp.throws($$select public.site_request_submit('demobilization', null,
  '[{"employee_id": "83000000-0000-0000-0000-0000000000e1", "reason": "Trying it"}]'::jsonb)$$,
  'employee: cannot send site requests');
select smp.ok((select count(*) = 0 from public.demobilization_requests), 'employee: sees no site requests');

-- --- Both reviewers are told, and either can decide ------------------------------
select smp.login('93000000-0000-0000-0000-0000000000a1');
select smp.ok((select count(*) = 1 from public.notifications where kind = 'site_request'),
  'director: told only about the request sent to the MD/Director');
select smp.login('93000000-0000-0000-0000-0000000000c1');
select smp.ok((select count(*) = 1 from public.notifications where kind = 'site_request'),
  'travel desk: told only about the request sent to the Travel Desk');
select smp.ok((public.demobilization_decide((select id from public.demobilization_requests where request_type = 'demobilization'),
  'approved')).decided_by_role = 'Travel Desk', 'travel desk: approves the request sent to the Travel Desk');

select smp.login('93000000-0000-0000-0000-0000000000a1');
select smp.throws($$select public.demobilization_decide((select id from public.demobilization_requests where request_type = 'demobilization'), 'rejected', 'late')$$,
  'director: a decided request cannot be decided again');
select smp.ok((public.demobilization_decide((select id from public.demobilization_requests where request_type = 'other'),
  'more_info', 'From which date?')).status = 'more_info', 'director: asks for more information');

select smp.login('93000000-0000-0000-0000-0000000000b1');
select smp.ok((select count(*) = 2 from public.notifications where kind = 'site_request'),
  'site manager: told about the approval and the question');
select smp.ok((public.demobilization_reply((select id from public.demobilization_requests where request_type = 'other'),
  'From 15 December')).status = 'pending', 'site manager: answers');

select smp.login('93000000-0000-0000-0000-0000000000a1');
select smp.ok((public.demobilization_decide((select id from public.demobilization_requests where request_type = 'other'),
  'approved')).decided_by_role = 'MD/Director', 'director: approves after the answer');
select smp.ok((select count(*) >= 3 from public.site_manager_activity where route = 'director'),
  'director: every step is in the history');

-- --- Taking the role away -------------------------------------------------------
select public.admin_set_role('83000000-0000-0000-0000-0000000000b1', 'employee');
select smp.ok(not exists (select 1 from public.site_managers where profile_id = '83000000-0000-0000-0000-0000000000b1'),
  'director: removing the role removes the site manager');
select smp.ok(not exists (select 1 from public.site_manager_assignments where site_manager_id = '83000000-0000-0000-0000-0000000000b1'),
  'director: and clears their team');
select public.site_manager_set('83000000-0000-0000-0000-0000000000b2', false);
select smp.ok((select role::text from public.profiles where id = '83000000-0000-0000-0000-0000000000b2') = 'employee',
  'director: removing a site manager on the page takes the role back to Employee');

select public.site_manager_set('83000000-0000-0000-0000-0000000000b2', true);
select public.site_manager_assign('83000000-0000-0000-0000-0000000000b2', array['83000000-0000-0000-0000-0000000000e3']::uuid[]);
select public.admin_set_role('83000000-0000-0000-0000-0000000000e3', 'company_admin');
select smp.ok(not exists (select 1 from public.site_manager_assignments where employee_id = '83000000-0000-0000-0000-0000000000e3'),
  'director: someone made Travel Desk leaves their site team');
select public.admin_set_role('83000000-0000-0000-0000-0000000000b2', 'admin');
select smp.ok(not exists (select 1 from public.site_managers where profile_id = '83000000-0000-0000-0000-0000000000b2'),
  'director: a site manager made Director stops being a site manager');

select smp.login('93000000-0000-0000-0000-0000000000b1');
select smp.ok((public.site_manager_me() ->> 'is_site_manager')::boolean = false, 'former site manager: portal is gone');
select smp.throws($$select * from public.site_team()$$, 'former site manager: no team screen');

rollback;

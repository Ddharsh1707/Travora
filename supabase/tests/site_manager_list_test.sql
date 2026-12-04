-- =============================================================================
-- The permanent Site managers list, kept apart from team assignments
-- (20261203160000_site_manager_list.sql). Runs in a transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
begin;

create schema sml;
grant usage on schema sml to authenticated, anon;
create function sml.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function sml.throws(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok - % (blocked: %)', label, sqlerrm; return; end;
  raise exception 'FAIL: % (statement succeeded)', label;
end $$;
create function sml.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
grant execute on all functions in schema sml to authenticated, anon;

insert into public.profiles (id, employee_id, full_name, email, department, role) values
  ('84000000-0000-0000-0000-0000000000a1', 'LDIR',         'List Director', 'ldir@x.example', 'Management', 'admin'),
  ('84000000-0000-0000-0000-0000000000c1', 'LDSK',         'List Desk',     'ldsk@x.example', 'Admin',      'company_admin'),
  ('84000000-0000-0000-0000-0000000000b1', 'NEW-7f3a9c21', 'Divya Site',    'ldsm@x.example', null,         'employee'),
  ('84000000-0000-0000-0000-0000000000b2', 'LSM2',         'Prakash Site',  'lsm2@x.example', 'Projects',   'employee'),
  ('84000000-0000-0000-0000-0000000000e1', 'LE01',         'Ram Helper',    'le01@x.example', 'Site',       'employee'),
  ('84000000-0000-0000-0000-0000000000e2', 'LE02',         'Sita Rigger',   'le02@x.example', 'Site',       'employee');
insert into auth.users (id, email, email_confirmed_at) values
  ('94000000-0000-0000-0000-0000000000a1', 'ldir@x.example', now()),
  ('94000000-0000-0000-0000-0000000000c1', 'ldsk@x.example', now()),
  ('94000000-0000-0000-0000-0000000000e1', 'le01@x.example', now());

select sml.ok((select workforce_type <> 'permanent_employee' from public.profiles where id = '84000000-0000-0000-0000-0000000000b1'),
  'setup: an imported person is not a permanent employee yet');

set local role authenticated;

-- --- Who can see and change the list -----------------------------------------
select sml.login('94000000-0000-0000-0000-0000000000e1');
select sml.throws($$select * from public.site_manager_list()$$, 'employee: cannot see the Site managers list');
select sml.throws($$select public.site_manager_set('84000000-0000-0000-0000-0000000000e1', true)$$, 'employee: cannot add themselves');

select sml.login('94000000-0000-0000-0000-0000000000c1');
select sml.throws($$select public.site_manager_assign('84000000-0000-0000-0000-0000000000b2',
  array['84000000-0000-0000-0000-0000000000e1']::uuid[])$$, 'travel desk: cannot assign to someone not on the list');
select sml.ok(not exists (select 1 from public.site_managers), 'travel desk: a refused assignment adds nobody to the list');

-- --- Adding to the list makes a login possible -----------------------------------
select public.site_manager_set('84000000-0000-0000-0000-0000000000b1', true);
select sml.ok((select count(*) = 1 from public.site_manager_list()), 'travel desk: the person is on the list');
select sml.ok((select added_by_name = 'List Desk' and team_size = 0 from public.site_manager_list()), 'travel desk: the list shows who added them');
select sml.ok((select workforce_type = 'permanent_employee' and verification_status = 'verified' and role::text = 'site_manager'
                 from public.profiles where id = '84000000-0000-0000-0000-0000000000b1'),
  'travel desk: a site manager becomes a permanent employee with the Site manager role');
select public.admin_create_login('84000000-0000-0000-0000-0000000000b1', 'TempPassword123');
select sml.ok((select user_id is not null from public.profiles where id = '84000000-0000-0000-0000-0000000000b1'),
  'travel desk: can now create the site manager''s login');

-- --- Assignments do not touch the list ------------------------------------------
select sml.ok(public.site_manager_assign('84000000-0000-0000-0000-0000000000b1',
  array['84000000-0000-0000-0000-0000000000e1', '84000000-0000-0000-0000-0000000000e2']::uuid[]) = 2,
  'travel desk: assigns two employees from the list');
select sml.ok(public.site_manager_unassign(array['84000000-0000-0000-0000-0000000000e1', '84000000-0000-0000-0000-0000000000e2']::uuid[]) = 2,
  'travel desk: removes both assignments');
select sml.ok(exists (select 1 from public.site_managers where profile_id = '84000000-0000-0000-0000-0000000000b1'),
  'travel desk: an empty team keeps the person on the list');

select sml.login('94000000-0000-0000-0000-0000000000a1');
select public.site_manager_set('84000000-0000-0000-0000-0000000000b2', true);
select public.site_manager_assign('84000000-0000-0000-0000-0000000000b1', array['84000000-0000-0000-0000-0000000000e1']::uuid[]);
select sml.ok(public.site_manager_assign('84000000-0000-0000-0000-0000000000b2', array['84000000-0000-0000-0000-0000000000e1']::uuid[]) = 1,
  'director: moves an employee to another site manager');
select sml.ok((select count(*) = 2 from public.site_manager_list()), 'director: moving an employee keeps both on the list');
select sml.ok((select team_size from public.site_manager_list() where id = '84000000-0000-0000-0000-0000000000b1') = 0,
  'director: the old site manager has an empty team, still listed');

-- --- Only removing from the list removes the status -------------------------------
select public.site_manager_set('84000000-0000-0000-0000-0000000000b2', false);
select sml.ok(not exists (select 1 from public.site_managers where profile_id = '84000000-0000-0000-0000-0000000000b2'),
  'director: removes a person from the list');
select sml.ok(not exists (select 1 from public.site_manager_assignments where employee_id = '84000000-0000-0000-0000-0000000000e1'),
  'director: their employees are left without a site manager');
select sml.ok((select role::text = 'employee' and workforce_type = 'permanent_employee' from public.profiles
                where id = '84000000-0000-0000-0000-0000000000b2'),
  'director: they go back to Employee and stay a permanent employee');

rollback;

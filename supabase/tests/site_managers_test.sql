-- =============================================================================
-- Site managers: assignments, demobilization requests and their two routes
-- (20261203060000_site_managers.sql). Runs in a transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
begin;

create schema smt;
grant usage on schema smt to authenticated, anon;
create function smt.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function smt.throws(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok - % (blocked: %)', label, sqlerrm; return; end;
  raise exception 'FAIL: % (statement succeeded)', label;
end $$;
create function smt.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
grant execute on all functions in schema smt to authenticated, anon;

insert into public.profiles (id, employee_id, full_name, email, department, role) values
  ('82000000-0000-0000-0000-0000000000a1', 'SDIR', 'Site Director',  'sdir@x.example', 'Management', 'admin'),
  ('82000000-0000-0000-0000-0000000000c1', 'SDSK', 'Site Desk',      'sdsk@x.example', 'Admin',      'company_admin'),
  ('82000000-0000-0000-0000-0000000000b1', 'SMGR', 'Suresh Manager', 'smgr@x.example', 'Projects',   'employee'),
  ('82000000-0000-0000-0000-0000000000b2', 'SMG2', 'Other Manager',  'smg2@x.example', 'Projects',   'employee'),
  ('82000000-0000-0000-0000-0000000000e1', 'SE01', 'Arun Fitter',    'se01@x.example', 'Site',       'employee'),
  ('82000000-0000-0000-0000-0000000000e2', 'SE02', 'Bala Welder',    'se02@x.example', 'Site',       'employee'),
  ('82000000-0000-0000-0000-0000000000e3', 'SE03', 'Chitra Clerk',   'se03@x.example', 'Office',     'employee');
insert into auth.users (id, email, email_confirmed_at) values
  ('92000000-0000-0000-0000-0000000000a1', 'sdir@x.example', now()),
  ('92000000-0000-0000-0000-0000000000c1', 'sdsk@x.example', now()),
  ('92000000-0000-0000-0000-0000000000b1', 'smgr@x.example', now()),
  ('92000000-0000-0000-0000-0000000000b2', 'smg2@x.example', now()),
  ('92000000-0000-0000-0000-0000000000e3', 'se03@x.example', now());

set local role authenticated;

-- --- Who may assign ----------------------------------------------------------
select smt.login('92000000-0000-0000-0000-0000000000e3');
select smt.throws($$select public.site_manager_assign('82000000-0000-0000-0000-0000000000b1',
  array['82000000-0000-0000-0000-0000000000e1']::uuid[])$$, 'employee: cannot assign site teams');
select smt.throws($$select * from public.site_manager_people()$$, 'employee: cannot list site team choices');
select smt.throws($$select * from public.site_team()$$, 'employee: no site team screen');
select smt.ok((public.site_manager_me() ->> 'is_site_manager')::boolean = false, 'employee: not a site manager');

select smt.login('92000000-0000-0000-0000-0000000000a1');
select smt.throws($$select public.site_manager_assign('82000000-0000-0000-0000-0000000000c1',
  array['82000000-0000-0000-0000-0000000000e1']::uuid[])$$, 'director: Travel Desk cannot be a site manager');
select smt.throws($$select public.site_manager_assign('82000000-0000-0000-0000-0000000000b1',
  array['82000000-0000-0000-0000-0000000000b1']::uuid[])$$, 'director: site manager not on own team');
select smt.throws($$select public.site_manager_assign('82000000-0000-0000-0000-0000000000b1',
  array['82000000-0000-0000-0000-0000000000e1']::uuid[])$$, 'director: only someone on the Site managers list can get a team');
select public.site_manager_set('82000000-0000-0000-0000-0000000000b1', true);
select smt.ok((select count(*) = 1 from public.site_managers), 'director: adds a person to the Site managers list');
select smt.ok(public.site_manager_assign('82000000-0000-0000-0000-0000000000b1',
  array['82000000-0000-0000-0000-0000000000e1', '82000000-0000-0000-0000-0000000000e2']::uuid[]) = 2,
  'director: two employees assigned');

select smt.login('92000000-0000-0000-0000-0000000000c1');
select public.site_manager_set('82000000-0000-0000-0000-0000000000b2', true);
select smt.ok(public.site_manager_assign('82000000-0000-0000-0000-0000000000b2',
  array['82000000-0000-0000-0000-0000000000e3']::uuid[]) = 1, 'travel desk: can assign too');
select smt.ok((select count(*) = 3 from public.site_manager_assignments), 'travel desk: sees every assignment');
select smt.ok((select is_site_manager from public.site_manager_people() where id = '82000000-0000-0000-0000-0000000000b2'),
  'travel desk: people list marks site managers');
select smt.throws($$insert into public.site_manager_assignments (site_manager_id, employee_id)
  values ('82000000-0000-0000-0000-0000000000b1', '82000000-0000-0000-0000-0000000000e3')$$,
  'travel desk: no direct writes to the table');

-- --- What a site manager sees -------------------------------------------------
select smt.login('92000000-0000-0000-0000-0000000000b1');
select smt.ok((public.site_manager_me() ->> 'is_site_manager')::boolean, 'site manager: knows they are one');
select smt.ok((select count(*) = 2 from public.site_team()), 'site manager: sees their two employees');
select smt.ok((select count(*) = 2 from public.site_manager_assignments), 'site manager: only their own assignments');
select smt.ok((select count(*) = 0 from public.profiles where id = '82000000-0000-0000-0000-0000000000e1'),
  'site manager: cannot read the full employee record');
select smt.ok((select count(*) = 0 from public.site_manager_activity where employee_id = '82000000-0000-0000-0000-0000000000e3'),
  'site manager: cannot see another site manager''s history');
select smt.throws($$select public.site_manager_assign('82000000-0000-0000-0000-0000000000b1',
  array['82000000-0000-0000-0000-0000000000e3']::uuid[])$$, 'site manager: cannot change assignments');
select smt.throws($$select public.site_manager_unassign(array['82000000-0000-0000-0000-0000000000e1']::uuid[])$$,
  'site manager: cannot remove assignments');

-- --- Submitting -----------------------------------------------------------------
select smt.throws($$select public.demobilization_submit('director',
  '[{"employee_id":"82000000-0000-0000-0000-0000000000e1","reason":""}]')$$, 'site manager: a reason is required');
select smt.throws($$select public.demobilization_submit('elsewhere',
  '[{"employee_id":"82000000-0000-0000-0000-0000000000e1","reason":"Work finished"}]')$$, 'site manager: only the two routes');
select smt.throws($$select public.demobilization_submit('director',
  '[{"employee_id":"82000000-0000-0000-0000-0000000000e3","reason":"Not on my team"}]')$$, 'site manager: only their own team');
select smt.ok(public.demobilization_submit('director',
  '[{"employee_id":"82000000-0000-0000-0000-0000000000e1","reason":"Piping work finished at Kakinada"}]') = 1,
  'site manager: sends one request to the MD/Director');
select smt.ok(public.demobilization_submit('admin_desk',
  '[{"employee_id":"82000000-0000-0000-0000-0000000000e2","reason":"Welding scope complete"}]') = 1,
  'site manager: sends one request to the Admin Desk');
select smt.throws($$select public.demobilization_submit('admin_desk',
  '[{"employee_id":"82000000-0000-0000-0000-0000000000e1","reason":"Second try"}]')$$, 'site manager: one open request per employee');
select smt.ok((select submitted_by = '82000000-0000-0000-0000-0000000000b1' and submitted_at is not null
                 from public.demobilization_requests where employee_id = '82000000-0000-0000-0000-0000000000e1'),
  'site manager: who sent it and when is recorded');
select smt.throws($$select public.demobilization_decide(
  (select id from public.demobilization_requests where employee_id = '82000000-0000-0000-0000-0000000000e2'), 'approved')$$,
  'site manager: cannot decide');
select smt.throws($$update public.demobilization_requests set status = 'approved'$$ , 'site manager: no direct status change');

-- The other site manager sees none of it.
select smt.login('92000000-0000-0000-0000-0000000000b2');
select smt.ok((select count(*) = 0 from public.demobilization_requests), 'other site manager: sees no other requests');

-- --- Reviewing: Admin Desk route -------------------------------------------------
select smt.login('92000000-0000-0000-0000-0000000000c1');
select smt.ok((select count(*) = 2 from public.demobilization_requests), 'travel desk: sees both requests');
select smt.throws($$select public.demobilization_decide(
  (select id from public.demobilization_requests where route = 'director'), 'approved')$$,
  'travel desk: cannot decide a request sent to the MD/Director');
select smt.throws($$select public.demobilization_decide(
  (select id from public.demobilization_requests where route = 'admin_desk'), 'more_info')$$,
  'travel desk: asking for more information needs a question');
select smt.ok((public.demobilization_decide(
  (select id from public.demobilization_requests where route = 'admin_desk'), 'more_info', 'Who takes over the welding?')).status = 'more_info',
  'travel desk: asks for more information');

select smt.login('92000000-0000-0000-0000-0000000000b1');
select smt.ok((public.demobilization_reply(
  (select id from public.demobilization_requests where route = 'admin_desk'), 'Bala from the second shift')).status = 'pending',
  'site manager: answers, request goes back to the queue');

select smt.login('92000000-0000-0000-0000-0000000000c1');
select smt.ok((public.demobilization_decide(
  (select id from public.demobilization_requests where route = 'admin_desk'), 'approved')).decided_by_role = 'Travel Desk',
  'travel desk: approves the Admin Desk request');
select smt.ok((select active from public.profiles where id = '82000000-0000-0000-0000-0000000000e2'),
  'approval does not switch the employee off');

-- --- Reviewing: MD/Director route ------------------------------------------------
select smt.login('92000000-0000-0000-0000-0000000000a1');
select smt.throws($$select public.demobilization_decide(
  (select id from public.demobilization_requests where route = 'director'), 'rejected')$$,
  'director: rejecting needs a reason');
select smt.ok((public.demobilization_decide(
  (select id from public.demobilization_requests where route = 'director'), 'rejected', 'Needed for the next phase')).status = 'rejected',
  'director: rejects the MD/Director request');
select smt.throws($$select public.demobilization_decide(
  (select id from public.demobilization_requests where route = 'director'), 'approved')$$,
  'director: a decided request cannot be decided again');

-- --- Withdraw, history, removal ---------------------------------------------------
select smt.login('92000000-0000-0000-0000-0000000000b1');
select smt.ok(public.demobilization_submit('director',
  '[{"employee_id":"82000000-0000-0000-0000-0000000000e1","reason":"Asking again after the phase"}]') = 1,
  'site manager: can ask again once the last request is closed');
select smt.ok((public.demobilization_withdraw(
  (select id from public.demobilization_requests where status = 'pending'))).status = 'withdrawn',
  'site manager: withdraws an open request');
select smt.throws($$update public.site_manager_activity set note = 'changed'$$, 'site manager: history cannot be changed');

select smt.login('92000000-0000-0000-0000-0000000000a1');
select smt.ok((select count(*) >= 12 from public.site_manager_activity), 'director: full history is kept');
select smt.ok((select count(distinct action) >= 8 from public.site_manager_activity), 'director: every kind of step is logged');
select smt.ok(public.site_manager_unassign(array['82000000-0000-0000-0000-0000000000e1']::uuid[]) = 1,
  'director: removes an assignment');
select smt.throws($$delete from public.site_manager_activity$$, 'director: history cannot be deleted');

select smt.login('92000000-0000-0000-0000-0000000000b1');
select smt.ok((select count(*) = 1 from public.site_team()), 'site manager: team shrinks after removal');

select smt.login('92000000-0000-0000-0000-0000000000c1');
select public.site_manager_set('82000000-0000-0000-0000-0000000000b1', false);
select smt.ok((select count(*) = 0 from public.site_manager_assignments
                where site_manager_id = '82000000-0000-0000-0000-0000000000b1'), 'travel desk: removing a site manager clears the team');
select smt.login('92000000-0000-0000-0000-0000000000b1');
select smt.throws($$select * from public.site_team()$$, 'former site manager: screen closed');

-- Deleting a person keeps the history (names stay, the link is cleared).
select smt.login('92000000-0000-0000-0000-0000000000a1');
select public.admin_delete_people(array['82000000-0000-0000-0000-0000000000e2']::uuid[]);
select smt.ok((select count(*) > 0 from public.site_manager_activity where employee_name = 'Bala Welder' and employee_id is null),
  'director: deleting a person keeps their site history');
select smt.ok((select count(*) = 1 from public.demobilization_requests where employee_name = 'Bala Welder' and employee_id is null),
  'director: deleting a person keeps their decided request');

-- --- Nobody signed in ---------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
reset role;
set local role anon;
select smt.throws($$select * from public.demobilization_requests$$, 'anon: no access');

rollback;

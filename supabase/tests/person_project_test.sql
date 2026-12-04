-- =============================================================================
-- A person's project, typed on Manage & logins (20261203240000_person_project.sql)
-- Runs in a transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
begin;

create schema pp;
grant usage on schema pp to authenticated, anon;
create function pp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function pp.throws(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok - % (blocked: %)', label, sqlerrm; return; end;
  raise exception 'FAIL: % (statement succeeded)', label;
end $$;
create function pp.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
create function pp.project_of(p uuid) returns text language sql security definer set search_path = '' as $$
  select pj.name from public.profiles pr join public.projects pj on pj.id = pr.primary_project_id where pr.id = p
$$;
create function pp.projects_named(n text) returns bigint language sql security definer set search_path = '' as $$
  select count(*) from public.projects where lower(name) = lower(n)
$$;
grant execute on all functions in schema pp to authenticated, anon;

insert into public.profiles (id, employee_id, full_name, email, role) values
  ('86000000-0000-0000-0000-0000000000a1', 'PPDR', 'Priya Director', 'ppdr@x.example', 'admin'),
  ('86000000-0000-0000-0000-0000000000c1', 'PPDK', 'Pavan Desk',     'ppdk@x.example', 'company_admin'),
  ('86000000-0000-0000-0000-0000000000e1', 'PPE1', 'Kiran Reddy',    'ppe1@x.example', 'employee'),
  ('86000000-0000-0000-0000-0000000000e2', 'PPE2', 'Neha Shah',      'ppe2@x.example', 'employee');
insert into auth.users (id, email, email_confirmed_at) values
  ('96000000-0000-0000-0000-0000000000a1', 'ppdr@x.example', now()),
  ('96000000-0000-0000-0000-0000000000c1', 'ppdk@x.example', now()),
  ('96000000-0000-0000-0000-0000000000e1', 'ppe1@x.example', now());
insert into public.projects (id, name, kind) values ('a6000000-0000-0000-0000-000000000001', 'Paradip Terminal', 'project');

set local role authenticated;
select pp.login('96000000-0000-0000-0000-0000000000c1');

-- An existing project, typed differently
select pp.ok((public.person_set_project('86000000-0000-0000-0000-0000000000e1', '  paradip   TERMINAL ') ->> 'name') = 'Paradip Terminal',
  'desk: a typed name finds the existing project');
select pp.ok(pp.project_of('86000000-0000-0000-0000-0000000000e1') = 'Paradip Terminal', 'Kiran is on Paradip Terminal');
select pp.ok(pp.projects_named('Paradip Terminal') = 1, 'no second project was made');

-- A new project
select pp.ok((public.person_set_project('86000000-0000-0000-0000-0000000000e2', 'Kakinada Jetty Expansion') ->> 'name') = 'Kakinada Jetty Expansion',
  'desk: a new name creates the project');
select pp.ok(pp.projects_named('Kakinada Jetty Expansion') = 1, 'the new project exists once');
select public.person_set_project('86000000-0000-0000-0000-0000000000e1', 'kakinada jetty expansion');
select pp.ok(pp.projects_named('Kakinada Jetty Expansion') = 1 and pp.project_of('86000000-0000-0000-0000-0000000000e1') = 'Kakinada Jetty Expansion',
  'moving Kiran to it reuses the same project');

-- Still in Manage & logins: the person record is unchanged otherwise
select pp.ok((select active and role = 'employee' and full_name = 'Kiran Reddy' from public.profiles where id = '86000000-0000-0000-0000-0000000000e1'),
  'Kiran stays an active employee');

-- Clearing
select pp.ok(public.person_set_project('86000000-0000-0000-0000-0000000000e2', '   ') is null, 'an empty name takes Neha off her project');
select pp.ok(pp.project_of('86000000-0000-0000-0000-0000000000e2') is null, 'Neha has no project now');

-- The Director can do it too
select pp.login('96000000-0000-0000-0000-0000000000a1');
select pp.ok((public.person_set_project('86000000-0000-0000-0000-0000000000e2', 'Paradip Terminal') ->> 'name') = 'Paradip Terminal', 'Director: sets a project');
select pp.ok(exists (select 1 from public.audit_logs where action = 'person_project_set'), 'changes are in the audit log');

-- Nobody else
select pp.login('96000000-0000-0000-0000-0000000000e1');
select pp.throws($$select public.person_set_project('86000000-0000-0000-0000-0000000000e1', 'My own project')$$, 'employee: cannot set a project, even their own');
select pp.ok(pp.projects_named('My own project') = 0, 'and no project was made');
select pp.throws($$update public.profiles set primary_project_id = 'a6000000-0000-0000-0000-000000000001' where id = '86000000-0000-0000-0000-0000000000e1' returning (select 1/0)$$,
  'employee: no direct change either');

reset role;
set local role anon;
select pp.throws($$select public.person_set_project('86000000-0000-0000-0000-0000000000e1', 'X')$$, 'anon: cannot set a project');

rollback;

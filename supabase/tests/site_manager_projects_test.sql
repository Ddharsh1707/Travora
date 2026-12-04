-- =============================================================================
-- The site manager's name and projects on their home page
-- (20261204140000_site_manager_projects.sql). Runs in a transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
begin;

create schema smpj;
grant usage on schema smpj to authenticated, anon;
create function smpj.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function smpj.throws(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok - % (blocked: %)', label, sqlerrm; return; end;
  raise exception 'FAIL: % (statement succeeded)', label;
end $$;
create function smpj.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
grant execute on all functions in schema smpj to authenticated, anon;

insert into public.projects (id, name, kind) values
  ('a7000000-0000-0000-0000-000000000001', 'Paradip Terminal', 'project'),
  ('a7000000-0000-0000-0000-000000000002', 'Kakinada Jetty',   'project'),
  ('a7000000-0000-0000-0000-000000000003', 'Vizag Tank Farm',  'project'),
  ('a7000000-0000-0000-0000-000000000004', 'Someone Else Site', 'project');
insert into public.profiles (id, employee_id, full_name, email, role, primary_project_id) values
  ('87000000-0000-0000-0000-0000000000b1', 'SPM1', 'Ravi Site',    'spm1@x.example', 'employee', 'a7000000-0000-0000-0000-000000000001'),
  ('87000000-0000-0000-0000-0000000000b2', 'SPM2', 'Meena Site',   'spm2@x.example', 'employee', null),
  ('87000000-0000-0000-0000-0000000000e1', 'SPE1', 'Kumar Rigger', 'spe1@x.example', 'employee', 'a7000000-0000-0000-0000-000000000001'),
  ('87000000-0000-0000-0000-0000000000e2', 'SPE2', 'Latha Fitter', 'spe2@x.example', 'employee', 'a7000000-0000-0000-0000-000000000002'),
  ('87000000-0000-0000-0000-0000000000e3', 'SPE3', 'Mani Clerk',   'spe3@x.example', 'employee', 'a7000000-0000-0000-0000-000000000004');
insert into auth.users (id, email, email_confirmed_at) values
  ('97000000-0000-0000-0000-0000000000b1', 'spm1@x.example', now()),
  ('97000000-0000-0000-0000-0000000000b2', 'spm2@x.example', now()),
  ('97000000-0000-0000-0000-0000000000e3', 'spe3@x.example', now());
insert into public.site_managers (profile_id) values
  ('87000000-0000-0000-0000-0000000000b1'), ('87000000-0000-0000-0000-0000000000b2')
  on conflict (profile_id) do nothing;
insert into public.site_manager_assignments (site_manager_id, employee_id) values
  ('87000000-0000-0000-0000-0000000000b1', '87000000-0000-0000-0000-0000000000e1'),
  ('87000000-0000-0000-0000-0000000000b1', '87000000-0000-0000-0000-0000000000e2'),
  ('87000000-0000-0000-0000-0000000000b2', '87000000-0000-0000-0000-0000000000e3');
-- Ravi's own trip on a third project
insert into public.travel_records (employee_id, origin, destination, departure_date, amount, project_id) values
  ('87000000-0000-0000-0000-0000000000b1', 'HYD', 'VTZ', '2026-10-02', 6000, 'a7000000-0000-0000-0000-000000000003');

set local role authenticated;

select smpj.login('97000000-0000-0000-0000-0000000000b1');
select smpj.ok((public.site_manager_projects() ->> 'name') = 'Ravi Site', 'site manager: sees their own name');
select smpj.ok((select array_agg(p ->> 'name' order by p ->> 'name') from jsonb_array_elements(public.site_manager_projects() -> 'projects') p)
  = array['Kakinada Jetty', 'Paradip Terminal', 'Vizag Tank Farm'],
  'site manager: sees every project they worked on (own, trips, team), each once');
select smpj.ok((public.site_manager_projects() -> 'projects' -> 0 ->> 'name') = 'Paradip Terminal'
  and (public.site_manager_projects() -> 'projects' -> 0 ->> 'is_mine')::boolean
  and (public.site_manager_projects() -> 'projects' -> 0 ->> 'team')::int = 1,
  'site manager: their own project comes first, with how many of the team are on it');
select smpj.ok(not exists (select 1 from jsonb_array_elements(public.site_manager_projects() -> 'projects') p where p ->> 'name' = 'Someone Else Site'),
  'site manager: never sees another site manager''s team projects');

select smpj.login('97000000-0000-0000-0000-0000000000b2');
select smpj.ok((public.site_manager_projects() -> 'projects' -> 0 ->> 'name') = 'Someone Else Site'
  and jsonb_array_length(public.site_manager_projects() -> 'projects') = 1,
  'second site manager: only their own team''s project');

select smpj.login('97000000-0000-0000-0000-0000000000e3');
select smpj.throws($$select public.site_manager_projects()$$, 'employee: cannot use it');

reset role;
set local role anon;
select smpj.throws($$select public.site_manager_projects()$$, 'anon: cannot use it');

rollback;

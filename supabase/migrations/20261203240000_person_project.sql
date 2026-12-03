-- =============================================================================
-- Which project a person works on, typed on Employees → Manage & logins
--
-- What this does:
--  * public.person_set_project(person, project name): the Travel Desk or the
--    Director types a project name on the employee form. It is matched to an
--    existing project (same name, capitals and spaces ignored, or a sheet
--    spelling already linked to a project); if there is none, a new project
--    with that name is created. The person's project (profiles.primary_project_id,
--    20261115100000) is set to it. An empty name takes them off their project.
--  * The person stays in Manage & logins exactly as before; their name is
--    shown under the project in Project Intelligence and on the project page.
--  * Every change is written to the audit log.
--
-- Who can do what:
--  * Travel Desk and Director: set or clear the project of anyone they may
--    manage (the same people as for every other action on that screen).
--  * Everyone else: nothing new (the function refuses them).
--
-- Safe to run more than once.
-- =============================================================================

create or replace function public.person_set_project(p_profile uuid, p_project_name text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_role    text := private.current_app_role()::text;
  v_name    text := private.clean_text(p_project_name, 200);
  v_old     uuid;
  v_project uuid;
begin
  if v_role is null or v_role not in ('admin', 'company_admin') then
    raise exception 'Only the Travel Desk or the Director can set a project' using errcode = '42501';
  end if;
  select primary_project_id into v_old from public.profiles where id = p_profile and merged_into is null;
  if not found then
    raise exception 'Employee not found' using errcode = 'P0002';
  end if;
  if not private.can_manage_person(p_profile) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  if v_name is not null then
    -- 1. A project with the same name
    select id into v_project from public.projects
     where lower(regexp_replace(btrim(name), '\s+', ' ', 'g')) = lower(regexp_replace(v_name, '\s+', ' ', 'g'))
     order by created_at limit 1;
    -- 2. A sheet spelling already linked to a project
    if v_project is null then
      select project_id into v_project from public.project_aliases
       where alias_key = private.alias_key(v_name) limit 1;
    end if;
    -- 3. A new project
    if v_project is null then
      insert into public.projects (name, kind, status) values (v_name, 'project', 'active')
      returning id into v_project;
      perform private.write_audit('project_created', 'projects', v_project::text,
                                  jsonb_build_object('name', v_name, 'from', 'employee_form'));
    end if;
  end if;

  if v_project is distinct from v_old then
    update public.profiles set primary_project_id = v_project where id = p_profile;
    perform private.write_audit('person_project_set', 'profiles', p_profile::text,
                                jsonb_build_object('from', v_old, 'to', v_project));
  end if;

  if v_project is null then
    return null;
  end if;
  return (select jsonb_build_object('id', p.id, 'name', p.name) from public.projects p where p.id = v_project);
end;
$$;

revoke all on function public.person_set_project(uuid, text) from public, anon;
grant execute on function public.person_set_project(uuid, text) to authenticated;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    return;
  end if;
  grant create on schema public, private to trapple_definer;
  alter function public.person_set_project(uuid, text) owner to trapple_definer;
  revoke create on schema public, private from trapple_definer;
end;
$$;

notify pgrst, 'reload schema';

-- =============================================================================
-- The site manager's name and projects on their home page ("My site team")
--
-- What this does:
--  * public.site_manager_projects(): for the signed-in site manager, returns
--    their name and every project they have worked on, from the data the app
--    already keeps:
--      - their own project (profiles.primary_project_id, typed on
--        Employees → Manage & logins),
--      - projects on their own trips and expense claims
--        (travel_records.project_id, expenses.project_id),
--      - the projects of the employees on their site team.
--    Each project comes once, with what links it to the site manager.
--  * Nothing is stored or changed. Read only.
--
-- Who can do what:
--  * A site manager: sees only their own name and projects.
--  * Everyone else: the function refuses them (projects stay readable only by
--    the Travel Desk and the Director, as before).
--
-- Safe to run more than once.
-- =============================================================================

create or replace function public.site_manager_projects()
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_me   uuid := private.current_profile_id();
  v_name text;
begin
  if v_me is null or not exists (select 1 from public.site_managers s where s.profile_id = v_me) then
    raise exception 'You are not a site manager' using errcode = '42501';
  end if;
  select p.full_name into v_name from public.profiles p where p.id = v_me;

  return jsonb_build_object(
    'name', v_name,
    'projects', coalesce((
      with me as (
        -- The site manager, plus any older records merged into them.
        select p.id from public.profiles p where p.id = v_me or p.merged_into = v_me
      ),
      links as (
        select p.primary_project_id as project_id, 'own' as kind, null::uuid as who
          from public.profiles p where p.id = v_me and p.primary_project_id is not null
        union all
        select t.project_id, 'record', null from public.travel_records t
         where t.employee_id in (select id from me) and t.project_id is not null
        union all
        select e.project_id, 'record', null from public.expenses e
         where e.employee_id in (select id from me) and e.project_id is not null
        union all
        select p.primary_project_id, 'team', p.id
          from public.site_manager_assignments a
          join public.profiles p on p.id = a.employee_id
         where a.site_manager_id = v_me and p.primary_project_id is not null
      ),
      grouped as (
        select pr.name,
               bool_or(l.kind = 'own')                          as is_mine,
               count(*) filter (where l.kind = 'record')::int   as records,
               count(distinct l.who) filter (where l.kind = 'team')::int as team
          from links l
          join public.projects pr on pr.id = l.project_id
         group by pr.id, pr.name
      )
      select jsonb_agg(jsonb_build_object('name', g.name, 'is_mine', g.is_mine, 'records', g.records, 'team', g.team)
                       order by g.is_mine desc, g.team desc, g.records desc, lower(g.name))
        from grouped g
    ), '[]'::jsonb));
end;
$$;

do $$
begin
  execute 'revoke all on function public.site_manager_projects() from public, anon';
  execute 'grant execute on function public.site_manager_projects() to authenticated';
  if not exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    return;
  end if;
  grant create on schema public to trapple_definer;
  execute 'alter function public.site_manager_projects() owner to trapple_definer';
  revoke create on schema public from trapple_definer;
end;
$$;

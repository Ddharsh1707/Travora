-- =============================================================================
-- "A cab is needed" on trips the Travel Desk assigns
--
-- What this does:
--  * Travel requests can say a cab is needed, with a short note of where and
--    when (e.g. "Airport to site office, pick up 7 am"). Shown with the other
--    trip details, only when a cab is needed.
--  * assign_trip() (20261203190000) saves the two new fields; everything else
--    in it is unchanged.
--
-- Who can do what: unchanged.
-- Safe to run more than once.
-- =============================================================================

alter table public.travel_requests
  add column if not exists cab_required boolean not null default false,
  add column if not exists cab_details  text check (cab_details is null or char_length(cab_details) <= 500);

create or replace function public.assign_trip(p_employees uuid[], p_trip jsonb)
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me     uuid := private.current_profile_id();
  v_role   text := private.current_app_role()::text;
  v_name   text;
  v_label  text;
  v_group  uuid := gen_random_uuid();
  v_people uuid[];
  v_emp    uuid;
  v_id     uuid;
  v_count  integer := 0;
  v_hotel  boolean := coalesce((p_trip ->> 'hotel_required')::boolean, false);
  v_note   text := nullif(btrim(p_trip ->> 'notes'), '');
  v_cab    boolean := coalesce((p_trip ->> 'cab_required')::boolean, false);
begin
  if v_me is null or v_role is null or v_role not in ('admin', 'company_admin') then
    raise exception 'Only the Travel Desk or the Director can assign trips' using errcode = '42501';
  end if;
  if p_trip is null or jsonb_typeof(p_trip) <> 'object' then
    raise exception 'Trip details are missing' using errcode = '22023';
  end if;

  select array_agg(distinct e) into v_people from unnest(coalesce(p_employees, '{}')) e where e is not null;
  if coalesce(cardinality(v_people), 0) = 0 then
    raise exception 'Choose at least one employee' using errcode = '22023';
  end if;
  if cardinality(v_people) > 200 then
    raise exception 'Assign a trip to at most 200 people at a time' using errcode = '22023';
  end if;
  if v_me = any (v_people) then
    raise exception 'You cannot assign a trip to yourself' using errcode = '22023';
  end if;

  -- Every person must be a current employee the caller may manage.
  foreach v_emp in array v_people loop
    if not exists (select 1 from public.profiles p
                    where p.id = v_emp and p.active and p.merged_into is null) then
      raise exception 'One of the people chosen is not a current employee' using errcode = '22023';
    end if;
    if not private.can_manage_person(v_emp) then
      raise exception 'You cannot assign trips to one of the people chosen' using errcode = '42501';
    end if;
  end loop;

  select full_name into v_name from public.profiles where id = v_me;
  v_label := case v_role when 'admin' then 'CEO' else 'Admin' end;

  foreach v_emp in array v_people loop
    insert into public.travel_requests (
      employee_id, origin, destination, departure_date, return_date, purpose, travel_type,
      estimated_cost, project_name, preferred_time, return_preferred_time,
      hotel_required, hotel_city, hotel_check_in, hotel_check_out, notes,
      cab_required, cab_details,
      status, approver_id, decided_by, decided_by_name, decided_by_role, decided_at,
      assigned_by, assigned_by_name, assignment_group, assignment_status)
    values (
      v_emp,
      btrim(p_trip ->> 'origin'),
      btrim(p_trip ->> 'destination'),
      (p_trip ->> 'departure_date')::date,
      nullif(p_trip ->> 'return_date', '')::date,
      btrim(p_trip ->> 'purpose'),
      coalesce(nullif(p_trip ->> 'travel_type', ''), 'flight')::public.travel_type,
      nullif(p_trip ->> 'estimated_cost', '')::numeric,
      nullif(btrim(p_trip ->> 'project_name'), ''),
      nullif(p_trip ->> 'preferred_time', ''),
      nullif(p_trip ->> 'return_preferred_time', ''),
      v_hotel,
      case when v_hotel then nullif(btrim(p_trip ->> 'hotel_city'), '') end,
      case when v_hotel then nullif(p_trip ->> 'hotel_check_in', '')::date end,
      case when v_hotel then nullif(p_trip ->> 'hotel_check_out', '')::date end,
      v_note,
      v_cab,
      case when v_cab then nullif(btrim(p_trip ->> 'cab_details'), '') end,
      'approved', v_me, v_me, left(coalesce(v_name, v_label), 200), v_label, now(),
      v_me, left(coalesce(v_name, v_label), 200), v_group, 'awaiting')
    returning id into v_id;

    insert into public.approvals (request_id, approver_id, status, comments)
    values (v_id, v_me, 'approved', 'Trip assigned to the employee');
    v_count := v_count + 1;
  end loop;

  perform private.write_audit('assign_trip', 'travel_requests', v_group::text,
                              jsonb_build_object('people', v_count));
  return v_count;
end;
$$;

revoke all on function public.assign_trip(uuid[], jsonb) from public, anon;
grant execute on function public.assign_trip(uuid[], jsonb) to authenticated;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    return;
  end if;
  grant create on schema public, private to trapple_definer;
  alter function public.assign_trip(uuid[], jsonb) owner to trapple_definer;
  revoke create on schema public, private from trapple_definer;
end;
$$;

notify pgrst, 'reload schema';

-- =============================================================================
-- Travel policy: limits by band, and a check on every travel request
--
-- Mahathi's HR Travel Policy Manual (MISPL/HR/01, Rev 02, 13.02.2024) sets
-- what each band may book. This puts those rules in the database and checks
-- every travel request against them.
--
-- What this does:
--  1. public.policy_bands: one row per band (Top Management, Functional
--     Heads, Managerial Functions, Executive Level, Trainees / Interns,
--     Operator Level) with: may fly or not, the travel mode in words, hotel
--     caps per night for Class A / B / C cities and abroad (USD), food caps
--     (hotel stay / own arrangement), the cab at the destination and local
--     travel. Seeded from Tables 2, 6, 8 and 9 of the policy.
--  2. public.policy_designations: which band each designation belongs to
--     ("Senior Engineer" -> Executive Level ...). Matched without case,
--     dots or dashes; "Senior Engineer - Civil" falls back to "Senior
--     Engineer". Seeded with the 30 designations of the employee list.
--  3. public.policy_cities: Class A (metro) and Class B (state capitals and
--     major cities). Any other city is Class C.
--  4. public.policy_settings: the notice period: 7 days for a flight or a
--     hotel, 5 days for train, bus and the rest (Table 6, Annexure-10).
--  5. travel_requests gets policy_band, policy_flags, policy_reason and
--     policy_checked_at. A trigger checks each new request (and a change to
--     its mode, date or hotel) and stores the flags:
--       short_notice        sent with less notice than the policy asks
--       flight_not_allowed  a flight for a band that may not fly
--     The request form asks the traveller for a reason (policy_reason)
--     before an out-of-policy trip can be sent; the database stores it with
--     the flags. Requests the Travel Desk assigns or a site manager raises
--     are flagged the same way. Nothing is blocked: approval works exactly
--     as before (the MD decides) and sees the flags and the reason.
--     Requests sent before this change are not checked (policy_flags null).
--  6. public.travel_policy_preview(): what the policy allows for one person
--     and one trip, and the flags it would get, for the request form.
--
-- Who can do what:
--  * Everyone signed in can read the policy tables of their own company.
--  * Nobody can change them through the API yet (a settings page follows).
--  * travel_policy_preview(): for yourself, or for people you can see.
--  * policy_band / policy_flags / policy_checked_at are always set by the
--    database; what a client sends is ignored.
--
-- Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
create table if not exists public.policy_bands (
  company_id        uuid not null default private.default_company_id() references public.companies (id) on delete cascade,
  band              text not null check (band in ('top_management', 'functional_head', 'managerial', 'executive', 'trainee', 'operator')),
  label             text not null check (char_length(btrim(label)) between 1 and 80),
  sort_order        smallint not null default 0,
  can_fly           boolean not null default false,
  travel_mode       text not null check (char_length(btrim(travel_mode)) between 1 and 200),
  hotel_a           numeric(10, 2) check (hotel_a is null or hotel_a >= 0),
  hotel_b           numeric(10, 2) check (hotel_b is null or hotel_b >= 0),
  hotel_c           numeric(10, 2) check (hotel_c is null or hotel_c >= 0),
  hotel_abroad_usd  numeric(10, 2) check (hotel_abroad_usd is null or hotel_abroad_usd >= 0),
  food_hotel_a      numeric(10, 2) check (food_hotel_a is null or food_hotel_a >= 0),
  food_hotel_b      numeric(10, 2) check (food_hotel_b is null or food_hotel_b >= 0),
  food_hotel_c      numeric(10, 2) check (food_hotel_c is null or food_hotel_c >= 0),
  food_hotel_abroad_usd numeric(10, 2) check (food_hotel_abroad_usd is null or food_hotel_abroad_usd >= 0),
  food_own          numeric(10, 2) check (food_own is null or food_own >= 0),
  food_own_abroad_usd numeric(10, 2) check (food_own_abroad_usd is null or food_own_abroad_usd >= 0),
  destination_cab   text check (destination_cab is null or char_length(destination_cab) <= 200),
  local_travel      text check (local_travel is null or char_length(local_travel) <= 200),
  updated_at        timestamptz not null default now(),
  primary key (company_id, band)
);
comment on table public.policy_bands is 'Travel policy limits per band (HR Travel Policy Manual, Rev 02).';

create table if not exists public.policy_designations (
  company_id       uuid not null default private.default_company_id() references public.companies (id) on delete cascade,
  designation_key  text not null check (char_length(designation_key) between 1 and 120),
  designation      text not null check (char_length(btrim(designation)) between 1 and 120),
  band             text not null check (band in ('top_management', 'functional_head', 'managerial', 'executive', 'trainee', 'operator')),
  primary key (company_id, designation_key)
);
comment on table public.policy_designations is 'Which travel policy band each designation belongs to.';

create table if not exists public.policy_cities (
  company_id  uuid not null default private.default_company_id() references public.companies (id) on delete cascade,
  city_key    text not null check (char_length(city_key) between 1 and 120),
  city        text not null check (char_length(btrim(city)) between 1 and 120),
  city_class  text not null check (city_class in ('A', 'B')),
  primary key (company_id, city_key)
);
comment on table public.policy_cities is 'Class A (metro) and Class B cities for hotel and food limits; any other city is Class C.';

create table if not exists public.policy_settings (
  company_id          uuid primary key default private.default_company_id() references public.companies (id) on delete cascade,
  notice_days_flight  smallint not null default 7 check (notice_days_flight between 0 and 60),
  notice_days_other   smallint not null default 5 check (notice_days_other between 0 and 60),
  updated_at          timestamptz not null default now()
);
comment on table public.policy_settings is 'Travel policy notice period: days before travel a request must be sent.';

-- ---------------------------------------------------------------------------
-- 2. Read rules (no write rules yet)
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['policy_bands', 'policy_designations', 'policy_cities', 'policy_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke insert, update, delete, truncate on public.%I from anon, authenticated', t);
    execute format('revoke select on public.%I from anon', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using (true)', t || '_select', t);
    execute format('drop policy if exists tenant_isolation on public.%I', t);
    execute format($p$create policy tenant_isolation on public.%I as restrictive for all to authenticated
      using (company_id = (select private.current_company_id())
             or ((select auth.uid()) is null and current_user = 'trapple_definer'))
      with check (company_id = (select private.current_company_id())
             or ((select auth.uid()) is null and current_user = 'trapple_definer'))$p$, t);
    execute format('drop trigger if exists tenant_stamp on public.%I', t);
    execute format('create trigger tenant_stamp before insert or update on public.%I for each row execute function private.tenant_stamp()', t);
    if exists (select 1 from pg_roles where rolname = 'trapple_definer') then
      execute format('grant select, insert, update, delete on public.%I to trapple_definer', t);
      execute format('drop policy if exists definer_access on public.%I', t);
      execute format('create policy definer_access on public.%I for all to trapple_definer using (true) with check (true)', t);
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Matching helpers
-- ---------------------------------------------------------------------------
-- "DGM - Logistics" / "Dy. Manager" -> "dgm logistics" / "dy manager"
create or replace function private.policy_key(p_text text)
returns text
language sql immutable
set search_path = ''
as $$
  select nullif(btrim(regexp_replace(lower(coalesce(p_text, '')), '[^a-z0-9]+', ' ', 'g')), '')
$$;

-- "Visakhapatnam (VTZ)" / "Kakinada, AP" -> "visakhapatnam" / "kakinada"
create or replace function private.policy_city_key(p_city text)
returns text
language sql immutable
set search_path = ''
as $$
  select private.policy_key(split_part(split_part(coalesce(p_city, ''), '(', 1), ',', 1))
$$;

-- The band of a designation: an exact match first, else the longest known
-- designation the text starts with ("senior engineer civil" -> "senior engineer").
create or replace function private.policy_band_of(p_company uuid, p_designation text)
returns text
language sql stable
set search_path = ''
as $$
  with k as (select private.policy_key(p_designation) as key)
  select d.band
    from public.policy_designations d, k
   where d.company_id = p_company
     and k.key is not null
     and (d.designation_key = k.key or k.key like d.designation_key || ' %')
   order by (d.designation_key = k.key) desc, char_length(d.designation_key) desc
   limit 1
$$;

create or replace function private.policy_city_class(p_company uuid, p_city text)
returns text
language sql stable
set search_path = ''
as $$
  select coalesce(
    (select c.city_class from public.policy_cities c
      where c.company_id = p_company and c.city_key = private.policy_city_key(p_city)),
    'C')
$$;

-- Flags for one trip. p_sent_on is the day the request was (or would be) sent.
create or replace function private.policy_flags_for(
  p_company uuid, p_band text, p_travel_type text, p_departure date, p_hotel boolean, p_sent_on date)
returns text[]
language plpgsql stable
set search_path = ''
as $$
declare
  v_flags   text[] := '{}';
  v_set     public.policy_settings;
  v_band    public.policy_bands;
  v_needed  integer;
begin
  select * into v_set from public.policy_settings s where s.company_id = p_company;
  v_needed := case when p_travel_type = 'flight' or coalesce(p_hotel, false)
                   then coalesce(v_set.notice_days_flight, 7)
                   else coalesce(v_set.notice_days_other, 5) end;
  if p_departure is not null and p_sent_on is not null and (p_departure - p_sent_on) < v_needed then
    v_flags := array_append(v_flags, 'short_notice');
  end if;
  if p_band is not null and p_travel_type = 'flight' then
    select * into v_band from public.policy_bands b where b.company_id = p_company and b.band = p_band;
    if v_band.band is not null and not v_band.can_fly then
      v_flags := array_append(v_flags, 'flight_not_allowed');
    end if;
  end if;
  return v_flags;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Columns on travel_requests and the check
-- ---------------------------------------------------------------------------
alter table public.travel_requests
  add column if not exists policy_band       text check (policy_band is null or policy_band in ('top_management', 'functional_head', 'managerial', 'executive', 'trainee', 'operator')),
  add column if not exists policy_flags      text[],
  add column if not exists policy_reason     text check (policy_reason is null or char_length(policy_reason) <= 1000),
  add column if not exists policy_checked_at timestamptz;

comment on column public.travel_requests.policy_flags is 'Travel policy check: short_notice, flight_not_allowed. Null = sent before the check existed.';
comment on column public.travel_requests.policy_reason is 'Why the trip is outside the travel policy (required from the traveller when flagged).';

create or replace function private.check_travel_request_policy()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_company uuid;
  v_designation text;
  v_sent_on date;
begin
  if tg_op = 'UPDATE'
     and new.travel_type is not distinct from old.travel_type
     and new.departure_date is not distinct from old.departure_date
     and new.hotel_required is not distinct from old.hotel_required then
    -- Nothing the check looks at changed: keep what the database stored.
    new.policy_band       := old.policy_band;
    new.policy_flags      := old.policy_flags;
    new.policy_checked_at := old.policy_checked_at;
    return new;
  end if;

  select p.company_id, p.designation into v_company, v_designation
    from public.profiles p where p.id = new.employee_id;
  v_company := coalesce(new.company_id, v_company);
  v_sent_on := (coalesce(case when tg_op = 'UPDATE' then old.created_at end, new.created_at, now())
                at time zone 'Asia/Kolkata')::date;

  new.policy_band       := private.policy_band_of(v_company, v_designation);
  new.policy_flags      := private.policy_flags_for(v_company, new.policy_band, new.travel_type::text,
                                                    new.departure_date, new.hotel_required, v_sent_on);
  new.policy_checked_at := now();
  new.policy_reason     := nullif(btrim(coalesce(new.policy_reason, '')), '');
  return new;
end;
$$;

drop trigger if exists travel_requests_policy_check on public.travel_requests;
create trigger travel_requests_policy_check
  before insert or update on public.travel_requests
  for each row execute function private.check_travel_request_policy();

-- ---------------------------------------------------------------------------
-- 5. What the policy allows, for the request form
-- ---------------------------------------------------------------------------
create or replace function public.travel_policy_preview(
  p_employee uuid, p_travel_type text, p_departure date, p_hotel boolean, p_city text)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_company uuid := private.current_company_id();
  v_designation text;
  v_band text;
  v_row public.policy_bands;
  v_set public.policy_settings;
  v_class text;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_needed integer;
begin
  if p_employee is null or not private.can_view_employee(p_employee) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select p.designation into v_designation from public.profiles p where p.id = p_employee;
  v_band  := private.policy_band_of(v_company, v_designation);
  select * into v_row from public.policy_bands b where b.company_id = v_company and b.band = v_band;
  select * into v_set from public.policy_settings s where s.company_id = v_company;
  v_class := private.policy_city_class(v_company, p_city);
  v_needed := case when p_travel_type = 'flight' or coalesce(p_hotel, false)
                   then coalesce(v_set.notice_days_flight, 7) else coalesce(v_set.notice_days_other, 5) end;
  return jsonb_build_object(
    'designation', v_designation,
    'band', v_band,
    'band_label', v_row.label,
    'can_fly', v_row.can_fly,
    'travel_mode', v_row.travel_mode,
    'city_class', v_class,
    'hotel_cap', case v_class when 'A' then v_row.hotel_a when 'B' then v_row.hotel_b else v_row.hotel_c end,
    'hotel_abroad_usd', v_row.hotel_abroad_usd,
    'food_hotel', case v_class when 'A' then v_row.food_hotel_a when 'B' then v_row.food_hotel_b else v_row.food_hotel_c end,
    'food_own', v_row.food_own,
    'destination_cab', v_row.destination_cab,
    'local_travel', v_row.local_travel,
    'notice_days', v_needed,
    'days_ahead', case when p_departure is null then null else p_departure - v_today end,
    'flags', to_jsonb(private.policy_flags_for(v_company, v_band, p_travel_type, p_departure, p_hotel, v_today))
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Policy values (Rev 02, 13.02.2024), for every company that has none yet
-- ---------------------------------------------------------------------------
insert into public.policy_settings (company_id)
select c.id from public.companies c
on conflict (company_id) do nothing;

insert into public.policy_bands (company_id, band, label, sort_order, can_fly, travel_mode,
  hotel_a, hotel_b, hotel_c, hotel_abroad_usd, food_hotel_a, food_hotel_b, food_hotel_c, food_hotel_abroad_usd,
  food_own, food_own_abroad_usd, destination_cab, local_travel)
select c.id, v.* from public.companies c, (values
  ('top_management',  'Top Management',       1::smallint, true,  'Business or economy flight',
     null::numeric, null::numeric, null::numeric, null::numeric, null::numeric, null::numeric, null::numeric, null::numeric,
     null::numeric, null::numeric, null::text, null::text),
  ('functional_head', 'Functional Heads',     2::smallint, true,  'Economy flight / 1st AC train',
     5000, 4000, 3000, 150, 1500, 1000, 1000, 50, 750, 30,
     'SUV or actual cost (abroad USD 25 a day)', 'Ola/Uber cab, auto, metro, bus, car rental'),
  ('managerial',      'Managerial Functions', 3::smallint, false, '2nd AC train / AC bus',
     4000, 2500, 2000, 100, 1000, 750, 750, 40, 500, 20,
     'Sedan cab (abroad USD 25 a day)', 'Rapido bike, Ola/Uber cab, auto, metro, bus'),
  ('executive',       'Executive Level',      4::smallint, false, '3rd AC train / AC bus',
     2500, 1500, 1000, null, 700, 500, 500, 30, 300, 20,
     'Rapido bike, auto or public transport (abroad USD 25 a day)', 'Rapido bike, cab, auto, metro, bus'),
  ('trainee',         'Trainees / Interns',   5::smallint, false, '3rd AC train / AC bus',
     2500, 1500, 1000, null, 700, 500, 500, 30, 300, 20,
     'Rapido bike, auto or public transport (abroad USD 25 a day)', 'Rapido bike, cab, auto, metro, bus'),
  ('operator',        'Operator Level',       6::smallint, false, 'Sleeper class / non-AC bus',
     null, null, null, null, 700, 500, 500, 30, 300, 20,
     'Rapido bike, auto or public transport', 'Auto, metro, bus')
) as v(band, label, sort_order, can_fly, travel_mode, hotel_a, hotel_b, hotel_c, hotel_abroad_usd,
       food_hotel_a, food_hotel_b, food_hotel_c, food_hotel_abroad_usd, food_own, food_own_abroad_usd,
       destination_cab, local_travel)
on conflict (company_id, band) do nothing;

insert into public.policy_designations (company_id, designation_key, designation, band)
select c.id, private.policy_key(v.designation), v.designation, v.band from public.companies c, (values
  ('Managing Director', 'top_management'), ('MD', 'top_management'), ('Director', 'top_management'),
  ('Executive Director', 'top_management'), ('Independent Director', 'top_management'),
  ('Vice President', 'functional_head'), ('VP', 'functional_head'),
  ('General Manager', 'functional_head'), ('GM', 'functional_head'), ('GM - Finance', 'functional_head'),
  ('DGM', 'functional_head'), ('Deputy General Manager', 'functional_head'),
  ('DGM - Logistics', 'functional_head'), ('DGM - Civil', 'functional_head'), ('DGM - HR', 'functional_head'),
  ('Head Quality', 'functional_head'), ('Head', 'functional_head'), ('Head of the Department', 'functional_head'), ('HOD', 'functional_head'),
  ('Project Manager', 'managerial'), ('Senior Manager', 'managerial'), ('Manager', 'managerial'),
  ('Deputy Manager', 'managerial'), ('Dy. Manager', 'managerial'),
  ('Assistant Manager', 'managerial'), ('Asst. Manager', 'managerial'), ('Assistant Manager - IT', 'managerial'), ('Assistant Manager - HR', 'managerial'),
  ('Senior Design Engineer', 'executive'), ('Senior Engineer', 'executive'), ('Piping Engineer', 'executive'),
  ('Engineer', 'executive'), ('Engineer - Civil', 'executive'), ('Engineer - Prop & Est', 'executive'),
  ('Senior Draughtsman', 'executive'), ('Draughtsman', 'executive'), ('Senior Draftsman', 'executive'), ('Draftsman', 'executive'),
  ('Senior Executive', 'executive'), ('Executive', 'executive'), ('Personal Secretary', 'executive'),
  ('Trainee Executive', 'trainee'), ('Trainee', 'trainee'), ('Trainee IT', 'trainee'),
  ('GET', 'trainee'), ('GET - Civil', 'trainee'), ('Graduate Engineer Trainee', 'trainee'), ('Intern', 'trainee'),
  ('Office Boy', 'operator')
) as v(designation, band)
on conflict (company_id, designation_key) do nothing;

insert into public.policy_cities (company_id, city_key, city, city_class)
select c.id, private.policy_city_key(v.city), v.city, v.city_class from public.companies c, (values
  -- Metro cities (Class A)
  ('Delhi', 'A'), ('New Delhi', 'A'), ('Mumbai', 'A'), ('Bombay', 'A'), ('Kolkata', 'A'), ('Calcutta', 'A'),
  ('Chennai', 'A'), ('Madras', 'A'), ('Bengaluru', 'A'), ('Bangalore', 'A'), ('Hyderabad', 'A'), ('Secunderabad', 'A'),
  -- State and union territory capitals (Class B)
  ('Amaravati', 'B'), ('Itanagar', 'B'), ('Dispur', 'B'), ('Guwahati', 'B'), ('Patna', 'B'), ('Raipur', 'B'),
  ('Panaji', 'B'), ('Gandhinagar', 'B'), ('Chandigarh', 'B'), ('Shimla', 'B'), ('Ranchi', 'B'),
  ('Thiruvananthapuram', 'B'), ('Trivandrum', 'B'), ('Bhopal', 'B'), ('Imphal', 'B'), ('Shillong', 'B'),
  ('Aizawl', 'B'), ('Kohima', 'B'), ('Bhubaneswar', 'B'), ('Jaipur', 'B'), ('Gangtok', 'B'), ('Agartala', 'B'),
  ('Lucknow', 'B'), ('Dehradun', 'B'), ('Puducherry', 'B'), ('Pondicherry', 'B'), ('Srinagar', 'B'), ('Jammu', 'B'),
  ('Leh', 'B'), ('Port Blair', 'B'), ('Daman', 'B'), ('Kavaratti', 'B'),
  -- Major cities not covered above (Class B)
  ('Ahmedabad', 'B'), ('Pune', 'B'), ('Surat', 'B'), ('Vadodara', 'B'), ('Baroda', 'B'), ('Rajkot', 'B'), ('Jamnagar', 'B'),
  ('Visakhapatnam', 'B'), ('Vizag', 'B'), ('Vijayawada', 'B'), ('Tirupati', 'B'), ('Kakinada', 'B'), ('Rajahmundry', 'B'),
  ('Kochi', 'B'), ('Cochin', 'B'), ('Coimbatore', 'B'), ('Madurai', 'B'), ('Tiruchirappalli', 'B'), ('Trichy', 'B'),
  ('Mysuru', 'B'), ('Mysore', 'B'), ('Mangaluru', 'B'), ('Mangalore', 'B'), ('Nagpur', 'B'), ('Nashik', 'B'),
  ('Indore', 'B'), ('Kanpur', 'B'), ('Ludhiana', 'B'), ('Noida', 'B'), ('Gurugram', 'B'), ('Gurgaon', 'B'),
  ('Navi Mumbai', 'B'), ('Thane', 'B')
) as v(city, city_class)
on conflict (company_id, city_key) do nothing;

-- ---------------------------------------------------------------------------
-- 7. Rights, and hand the functions to the restricted role
-- ---------------------------------------------------------------------------
revoke all on function public.travel_policy_preview(uuid, text, date, boolean, text) from public, anon;
grant execute on function public.travel_policy_preview(uuid, text, date, boolean, text) to authenticated;
revoke all on function private.check_travel_request_policy() from public, anon, authenticated;

do $$
declare
  f text;
begin
  if not exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    return;
  end if;
  foreach f in array array['private.policy_key(text)', 'private.policy_city_key(text)',
                           'private.policy_band_of(uuid, text)', 'private.policy_city_class(uuid, text)',
                           'private.policy_flags_for(uuid, text, text, date, boolean, date)'] loop
    execute format('grant execute on function %s to trapple_definer', f);
  end loop;
  grant create on schema public, private to trapple_definer;
  foreach f in array array['private.check_travel_request_policy()',
                           'public.travel_policy_preview(uuid, text, date, boolean, text)'] loop
    execute format('alter function %s owner to trapple_definer', f);
  end loop;
  revoke create on schema public, private from trapple_definer;
end;
$$;

notify pgrst, 'reload schema';

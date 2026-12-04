-- =============================================================================
-- Urgent trips need the MD and a Director
--
-- Builds on 20261204220000_md_approval_before_ticketing.sql (only the MD /
-- Director approves; nothing is ticketed or booked before that).
--
-- A request is URGENT when an employee or a site manager sends it and the trip
-- starts within 7 calendar days of the day it is sent (India time). Urgent
-- requests go straight to the MD and the Directors (no other step first), and
-- need TWO approvals: one from the MD and one from a Director (a different
-- person). Either of them can reject with a reason; that stops the request and
-- the requester is told why (the existing notification trigger). Only after
-- both approve does the request become "approved" and MD approved, so the
-- Travel Desk can ticket and book it exactly as before. Requests for trips
-- more than 7 days away keep the existing one-approval rule.
--
-- Who is the MD: the MD and the Directors all have the role 'admin' (shown as
-- Director). A Director marks one Director login as the MD (public.company_md,
-- set with set_company_md()). Until one is marked, or when the MD is the
-- traveller, any two different Director logins can give the two approvals.
--
-- What this does:
--  1. New columns on travel_requests: is_urgent, urgent_since and, for each of
--     the two approvals (urgent_md_* and urgent_dir_*), the decision, who, the
--     name, when and the comment.
--  2. public.company_md (which Director login is the MD), readable by everyone
--     in the company, written only through set_company_md() by a Director.
--  3. A guard on travel_requests:
--      * is_urgent and the urgent_* columns can only be written by the
--        database (the guard itself and decide_travel_request()).
--      * A new request from an employee or site manager for a trip within
--        7 days is marked urgent. Trips the Travel Desk / Director assign are
--        not (they keep the existing rule).
--      * Changing the dates or route of a waiting request: if the trip is now
--        within 7 days it becomes urgent; an urgent request stays urgent. If
--        an urgent request already had one approval, that approval is cleared
--        (the approver agreed to different dates). Both are written to the
--        audit log, and the approvals history keeps every decision.
--      * The same person cannot send the same trip twice (same From, To and
--        travel date while the first is still waiting, approved or booked).
--      * An urgent request can never become approved, booked or completed
--        without both approvals, whatever route tries.
--  4. decide_travel_request(): unchanged for normal requests. For urgent ones
--     it records the MD's or the Director's decision, never twice by the same
--     person, never by the traveller, and only approves the request when both
--     have approved.
--  5. Notifications: the MD and Directors are told when a request becomes
--     urgent, and the others are told when the first approval is in.
--  6. Existing requests are not changed (none is marked urgent).
--
-- Who can do what:
--  * Employees, site managers: send requests, see both decisions, names and
--    times on their own urgent requests, and the reason if rejected.
--  * MD / Directors (role 'admin'): approve or reject; mark which Director is
--    the MD.
--  * Travel Desk: sees everything, cannot approve, reject or pick the MD;
--    tickets and books only after both approvals.
--
-- Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
alter table public.travel_requests
  add column if not exists is_urgent           boolean not null default false,
  add column if not exists urgent_since        timestamptz,
  add column if not exists urgent_md_decision  text check (urgent_md_decision is null or urgent_md_decision in ('approved', 'rejected')),
  add column if not exists urgent_md_by        uuid references public.profiles (id) on delete set null,
  add column if not exists urgent_md_name      text check (urgent_md_name is null or char_length(urgent_md_name) <= 200),
  add column if not exists urgent_md_at        timestamptz,
  add column if not exists urgent_md_comment   text check (urgent_md_comment is null or char_length(urgent_md_comment) <= 2000),
  add column if not exists urgent_dir_decision text check (urgent_dir_decision is null or urgent_dir_decision in ('approved', 'rejected')),
  add column if not exists urgent_dir_by       uuid references public.profiles (id) on delete set null,
  add column if not exists urgent_dir_name     text check (urgent_dir_name is null or char_length(urgent_dir_name) <= 200),
  add column if not exists urgent_dir_at       timestamptz,
  add column if not exists urgent_dir_comment  text check (urgent_dir_comment is null or char_length(urgent_dir_comment) <= 2000);

create index if not exists travel_requests_urgent_idx
  on public.travel_requests (company_id, departure_date) where is_urgent and status = 'pending';

-- ---------------------------------------------------------------------------
-- 2. Which Director login is the MD
-- ---------------------------------------------------------------------------
create table if not exists public.company_md (
  company_id uuid primary key references public.companies (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  set_by     uuid references public.profiles (id) on delete set null,
  set_at     timestamptz not null default now()
);
alter table public.company_md enable row level security;
revoke all on public.company_md from anon;
grant select on public.company_md to authenticated;
grant select, insert, update, delete on public.company_md to trapple_definer;

drop policy if exists company_md_select on public.company_md;
create policy company_md_select on public.company_md
  for select to authenticated
  using (company_id = private.current_company_id());

-- Writes only from set_company_md() (it sets trapple.md_setting), by a Director.
drop policy if exists company_md_write on public.company_md;
create policy company_md_write on public.company_md
  for all to authenticated
  using (company_id = private.current_company_id()
         and coalesce(current_setting('trapple.md_setting', true), '') = 'on'
         and coalesce(private.current_app_role()::text = 'admin', false))
  with check (company_id = private.current_company_id()
              and coalesce(current_setting('trapple.md_setting', true), '') = 'on'
              and coalesce(private.current_app_role()::text = 'admin', false));

-- The MD of a company, unless that person has left or is no longer a Director.
create or replace function private.company_md_id(p_company uuid)
returns uuid
language sql stable security definer
set search_path = ''
as $$
  select m.profile_id
    from public.company_md m
    join public.profiles p on p.id = m.profile_id
   where m.company_id = p_company and p.active and p.role::text = 'admin'
$$;
revoke all on function private.company_md_id(uuid) from public, anon;
grant execute on function private.company_md_id(uuid) to authenticated, trapple_definer, service_role;

-- The MD and the Director logins that could be picked as the MD (staff only).
create or replace function public.company_md_info()
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_company uuid := private.current_company_id();
  v_md      uuid;
begin
  if v_company is null or not private.is_staff() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  v_md := private.company_md_id(v_company);
  return jsonb_build_object(
    'md_profile_id', v_md,
    'md_name', (select full_name from public.profiles where id = v_md),
    'directors', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name) order by p.full_name)
        from public.profiles p
       where p.company_id = v_company and p.active and p.role::text = 'admin' and p.merged_into is null), '[]'::jsonb));
end;
$$;
revoke all on function public.company_md_info() from public, anon;
grant execute on function public.company_md_info() to authenticated;

-- A Director marks which Director login is the MD (null clears it).
create or replace function public.set_company_md(p_profile uuid)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me      uuid := private.current_profile_id();
  v_company uuid := private.current_company_id();
begin
  -- The real role: the Travel Desk cannot pick the MD.
  if v_me is null or private.current_app_role()::text is distinct from 'admin' then
    raise exception 'Only a Director can choose the MD' using errcode = '42501';
  end if;
  if p_profile is not null and not exists (
       select 1 from public.profiles p
        where p.id = p_profile and p.company_id = v_company and p.active
          and p.role::text = 'admin' and p.merged_into is null) then
    raise exception 'The MD must be a current Director login' using errcode = '22023';
  end if;

  perform set_config('trapple.md_setting', 'on', true);
  if p_profile is null then
    delete from public.company_md where company_id = v_company;
  else
    insert into public.company_md (company_id, profile_id, set_by, set_at)
    values (v_company, p_profile, v_me, now())
    on conflict (company_id) do update
      set profile_id = excluded.profile_id, set_by = excluded.set_by, set_at = excluded.set_at;
  end if;
  perform set_config('trapple.md_setting', '', true);

  perform private.write_audit('md_designated', 'profiles', coalesce(p_profile::text, ''),
                              jsonb_build_object('cleared', p_profile is null));
  return public.company_md_info();
end;
$$;
revoke all on function public.set_company_md(uuid) from public, anon;
grant execute on function public.set_company_md(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Helpers and the guard
-- ---------------------------------------------------------------------------
-- Today in India, where the company works.
create or replace function private.india_today()
returns date
language sql stable
set search_path = ''
as $$
  select (now() at time zone 'Asia/Kolkata')::date
$$;

-- True when the trip starts within 7 calendar days of p_on.
create or replace function private.urgent_by_date(p_departure date, p_on date)
returns boolean
language sql immutable
set search_path = ''
as $$
  select p_departure is not null and p_on is not null and p_departure <= p_on + 7
$$;

-- The urgent rule applies to requests that employees and site managers send.
create or replace function private.urgent_traveller(p_profile uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce((select p.role::text in ('employee', 'site_manager') from public.profiles p where p.id = p_profile), false)
$$;

-- Same trip already sent by the same person and still open?
create or replace function private.request_duplicate(p_employee uuid, p_origin text, p_destination text, p_date date, p_not uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.travel_requests r
     where r.employee_id = p_employee
       and r.id is distinct from p_not
       and r.departure_date = p_date
       and lower(btrim(r.origin)) = lower(btrim(p_origin))
       and lower(btrim(r.destination)) = lower(btrim(p_destination))
       and r.status::text in ('pending', 'approved', 'booked'))
$$;

-- Audit lines written by the guard (it runs as the signed-in user).
create or replace function private.log_urgent_change(p_request uuid, p_action text, p_meta jsonb)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_action not in ('request_became_urgent', 'request_marked_urgent', 'urgent_approvals_reset') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  perform private.write_audit(p_action, 'travel_requests', p_request::text, coalesce(p_meta, '{}'::jsonb));
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'private.india_today()',
    'private.urgent_by_date(date, date)',
    'private.urgent_traveller(uuid)',
    'private.request_duplicate(uuid, text, text, date, uuid)',
    'private.log_urgent_change(uuid, text, jsonb)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
    if exists (select 1 from pg_roles where rolname = 'trapple_definer') then
      execute format('grant execute on function %s to trapple_definer', f);
    end if;
  end loop;
end;
$$;

create or replace function private.guard_urgent_request()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_db_call boolean := coalesce(current_setting('trapple.urgent_decision', true), '') = 'on'
                       and coalesce(private.current_app_role()::text = 'admin', false);
  v_today   date := private.india_today();
  v_moved   boolean;
begin
  -- Migrations, the SQL editor and the service role are not checked.
  if current_user not in ('authenticated', 'anon', 'trapple_definer') then
    return new;
  end if;

  -- Only the database writes the urgent columns.
  if not v_db_call then
    if tg_op = 'INSERT' then
      new.is_urgent := false; new.urgent_since := null;
      new.urgent_md_decision := null; new.urgent_md_by := null; new.urgent_md_name := null;
      new.urgent_md_at := null; new.urgent_md_comment := null;
      new.urgent_dir_decision := null; new.urgent_dir_by := null; new.urgent_dir_name := null;
      new.urgent_dir_at := null; new.urgent_dir_comment := null;
    else
      new.is_urgent := old.is_urgent; new.urgent_since := old.urgent_since;
      new.urgent_md_decision := old.urgent_md_decision; new.urgent_md_by := old.urgent_md_by;
      new.urgent_md_name := old.urgent_md_name; new.urgent_md_at := old.urgent_md_at;
      new.urgent_md_comment := old.urgent_md_comment;
      new.urgent_dir_decision := old.urgent_dir_decision; new.urgent_dir_by := old.urgent_dir_by;
      new.urgent_dir_name := old.urgent_dir_name; new.urgent_dir_at := old.urgent_dir_at;
      new.urgent_dir_comment := old.urgent_dir_comment;
    end if;
  end if;

  if tg_op = 'INSERT' then
    -- A trip assigned by the Travel Desk or the Director keeps the existing rule.
    if new.assigned_by is null and new.status = 'pending' then
      -- No double sending: one lock per person, then look for the same trip.
      perform pg_advisory_xact_lock(hashtextextended('travel_request:' || new.employee_id::text, 0));
      if private.request_duplicate(new.employee_id, new.origin, new.destination, new.departure_date, new.id) then
        raise exception 'A request for this trip (same From, To and travel date) was already sent. Change or cancel that one instead.'
          using errcode = '23505';
      end if;
      if private.urgent_traveller(new.employee_id) and private.urgent_by_date(new.departure_date, v_today) then
        new.is_urgent := true;
        new.urgent_since := now();
      end if;
    end if;
    return new;
  end if;

  -- UPDATE of a waiting request whose trip changed.
  v_moved := new.departure_date is distinct from old.departure_date
          or new.return_date is distinct from old.return_date
          or lower(btrim(new.origin)) is distinct from lower(btrim(old.origin))
          or lower(btrim(new.destination)) is distinct from lower(btrim(old.destination));
  if not v_db_call and v_moved and old.status = 'pending' and new.status = 'pending' then
    if private.request_duplicate(new.employee_id, new.origin, new.destination, new.departure_date, new.id) then
      raise exception 'A request for this trip (same From, To and travel date) was already sent. Change or cancel that one instead.'
        using errcode = '23505';
    end if;
    if not old.is_urgent and new.assigned_by is null
       and private.urgent_traveller(new.employee_id)
       and private.urgent_by_date(new.departure_date, v_today) then
      new.is_urgent := true;
      new.urgent_since := now();
      perform private.log_urgent_change(new.id, 'request_became_urgent',
        jsonb_build_object('departure_from', old.departure_date, 'departure_to', new.departure_date));
    elsif old.is_urgent and (old.urgent_md_decision is not null or old.urgent_dir_decision is not null) then
      -- The approval was for different dates or a different route: ask again.
      new.urgent_md_decision := null; new.urgent_md_by := null; new.urgent_md_name := null;
      new.urgent_md_at := null; new.urgent_md_comment := null;
      new.urgent_dir_decision := null; new.urgent_dir_by := null; new.urgent_dir_name := null;
      new.urgent_dir_at := null; new.urgent_dir_comment := null;
      perform private.log_urgent_change(new.id, 'urgent_approvals_reset',
        jsonb_build_object('departure_from', old.departure_date, 'departure_to', new.departure_date));
    end if;
  end if;

  -- Never approved, booked or completed without both approvals.
  if new.is_urgent and new.status::text in ('approved', 'booked', 'completed')
     and old.status::text not in ('approved', 'booked', 'completed')
     and not (coalesce(new.urgent_md_decision = 'approved', false) and coalesce(new.urgent_dir_decision = 'approved', false)) then
    raise exception 'This urgent trip needs both the MD and a Director to approve it first' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_urgent_request() from public, anon, authenticated;

-- Runs after travel_requests_md_guard (triggers fire in name order).
drop trigger if exists travel_requests_urgent_guard on public.travel_requests;
create trigger travel_requests_urgent_guard
  before insert or update on public.travel_requests
  for each row execute function private.guard_urgent_request();

-- ---------------------------------------------------------------------------
-- 4. Deciding: two approvals for urgent trips
-- ---------------------------------------------------------------------------
create or replace function public.decide_travel_request(
  p_request_id uuid,
  p_decision public.approval_status,
  p_comments text default null
)
returns public.travel_requests
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me    uuid := private.current_profile_id();
  -- The real role. has_role('admin') is NOT used: it is also true for the
  -- Travel Desk (20261108000400_travel_desk_full_access.sql).
  v_role  text := private.current_app_role()::text;
  v_req   public.travel_requests;
  v_name  text;
  v_note  text := nullif(btrim(p_comments), '');
  v_md    uuid;
  v_slot  text;
  v_route text;
begin
  if v_me is null or v_role is distinct from 'admin' then
    raise exception 'Only the MD (Director) can approve or reject travel requests' using errcode = '42501';
  end if;
  if p_decision is null then
    raise exception 'Choose approve or reject' using errcode = '22023';
  end if;

  select * into v_req from public.travel_requests where id = p_request_id for update;
  if not found or v_req.company_id is distinct from private.current_company_id() then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;
  if v_req.employee_id = v_me then
    raise exception 'You cannot decide your own request' using errcode = '42501';
  end if;
  if v_req.status <> 'pending' then
    raise exception '%', format('This request was already %s by %s', v_req.status, coalesce(v_req.decided_by_name, 'someone else'))
      using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 2000 then
    raise exception 'Comment too long' using errcode = '22001';
  end if;
  if p_decision = 'rejected' and v_note is null then
    raise exception 'Please give a reason for rejecting' using errcode = '22023';
  end if;

  select full_name into v_name from public.profiles where id = v_me;
  v_name := left(coalesce(v_name, 'Director'), 200);

  -- ---- Normal request: one MD / Director decision (unchanged) -------------
  if not v_req.is_urgent then
    insert into public.approvals (request_id, approver_id, status, comments)
    values (p_request_id, v_me, p_decision, v_note);

    perform set_config('trapple.md_decision', 'on', true);
    update public.travel_requests
       set status = p_decision::text::public.request_status,
           approver_id = v_me,
           decided_by = v_me,
           decided_by_name = v_name,
           decided_by_role = 'CEO',          -- shown as "Director" in the app
           decided_at = now(),
           decision_comment = v_note,
           md_approved_by = case when p_decision = 'approved' then v_me end,
           md_approved_by_name = case when p_decision = 'approved' then v_name end,
           md_approved_at = case when p_decision = 'approved' then now() end
     where id = p_request_id
    returning * into v_req;
    perform set_config('trapple.md_decision', '', true);

    perform private.write_audit(case when p_decision = 'approved' then 'md_approved_request' else 'md_rejected_request' end,
                                'travel_requests', p_request_id::text,
                                jsonb_build_object('with_comment', v_note is not null));
    return v_req;
  end if;

  -- ---- Urgent request: the MD and a Director both decide ----------------
  if v_me in (v_req.urgent_md_by, v_req.urgent_dir_by) then
    raise exception 'You have already decided this urgent request. It needs the other approver now.' using errcode = '22023';
  end if;
  v_md := private.company_md_id(v_req.company_id);
  if v_md = v_req.employee_id then
    v_md := null;  -- the MD is travelling: any two other Directors decide
  end if;
  if v_md is not null and v_me = v_md then
    v_slot := 'md';
  elsif v_md is not null then
    v_slot := 'dir';
  else
    v_slot := case when v_req.urgent_md_decision is null then 'md' else 'dir' end;
  end if;
  if (v_slot = 'md' and v_req.urgent_md_decision is not null)
     or (v_slot = 'dir' and v_req.urgent_dir_decision is not null) then
    raise exception '%', case when v_slot = 'dir'
      then 'A Director has already approved this urgent request. It is waiting for the MD.'
      else 'The MD has already decided this urgent request.' end
      using errcode = '22023';
  end if;

  insert into public.approvals (request_id, approver_id, status, comments)
  values (p_request_id, v_me, p_decision, v_note);

  perform set_config('trapple.urgent_decision', 'on', true);
  perform set_config('trapple.md_decision', 'on', true);
  if v_slot = 'md' then
    update public.travel_requests
       set urgent_md_decision = p_decision::text, urgent_md_by = v_me, urgent_md_name = v_name,
           urgent_md_at = now(), urgent_md_comment = v_note
     where id = p_request_id
    returning * into v_req;
  else
    update public.travel_requests
       set urgent_dir_decision = p_decision::text, urgent_dir_by = v_me, urgent_dir_name = v_name,
           urgent_dir_at = now(), urgent_dir_comment = v_note
     where id = p_request_id
    returning * into v_req;
  end if;

  if p_decision = 'rejected' then
    -- Either one rejecting stops it; the requester is told with the reason.
    update public.travel_requests
       set status = 'rejected', approver_id = v_me, decided_by = v_me, decided_by_name = v_name,
           decided_by_role = 'CEO', decided_at = now(), decision_comment = v_note
     where id = p_request_id
    returning * into v_req;
  elsif coalesce(v_req.urgent_md_decision = 'approved' and v_req.urgent_dir_decision = 'approved', false) then
    -- Both approved: approved and MD approved, so ticketing can start.
    update public.travel_requests
       set status = 'approved', approver_id = v_me, decided_by = v_me, decided_by_name = v_name,
           decided_by_role = 'CEO', decided_at = now(), decision_comment = v_note,
           md_approved_by = v_req.urgent_md_by, md_approved_by_name = v_req.urgent_md_name,
           md_approved_at = v_req.urgent_md_at
     where id = p_request_id
    returning * into v_req;
  end if;
  perform set_config('trapple.md_decision', '', true);
  perform set_config('trapple.urgent_decision', '', true);

  perform private.write_audit(
    case when p_decision = 'rejected' then 'urgent_rejected_request'
         when v_req.status = 'approved' then 'urgent_approved_request'
         else 'urgent_first_approval' end,
    'travel_requests', p_request_id::text,
    jsonb_build_object('as', case when v_slot = 'md' then 'MD' else 'Director' end, 'with_comment', v_note is not null));

  -- First approval in: tell the MD / Directors who still have to decide.
  if v_req.status = 'pending' then
    begin
      v_route := private.notify_route(v_req.origin, v_req.destination, v_req.departure_date);
      perform private.notify_people(
        array(select p.id from public.profiles p
               where p.company_id = v_req.company_id and p.active and p.role::text = 'admin'
                 and p.id <> v_req.employee_id
                 and (v_md is null or v_slot = 'dir' and p.id = v_md or v_slot = 'md' and p.id <> v_md)),
        'request_urgent', 'Urgent trip: one approval in, yours needed',
        concat_ws(' · ', (select full_name from public.profiles where id = v_req.employee_id), v_route,
                  'approved by ' || v_name),
        '/travel/approvals', 'travel_request', p_request_id::text);
    exception when others then
      raise warning 'notification for urgent request % not written: %', p_request_id, sqlerrm;
    end;
  end if;
  return v_req;
end;
$$;
revoke all on function public.decide_travel_request(uuid, public.approval_status, text) from public, anon;
grant execute on function public.decide_travel_request(uuid, public.approval_status, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Tell the MD and Directors when a request becomes urgent
-- ---------------------------------------------------------------------------
create or replace function private.notify_on_urgent()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if not new.is_urgent or (tg_op = 'UPDATE' and old.is_urgent) or new.status <> 'pending' then
    return new;
  end if;
  perform private.notify_people(
    array(select p.id from public.profiles p
           where p.company_id = new.company_id and p.active and p.role::text = 'admin' and p.id <> new.employee_id),
    'request_urgent', 'Urgent trip: needs the MD and a Director',
    concat_ws(' · ', (select full_name from public.profiles where id = new.employee_id),
              private.notify_route(new.origin, new.destination, new.departure_date)),
    '/travel/approvals', 'travel_request', new.id::text);
  return new;
exception when others then
  raise warning 'notification for urgent request % not written: %', new.id, sqlerrm;
  return new;
end;
$$;
revoke all on function private.notify_on_urgent() from public, anon, authenticated;

drop trigger if exists notify_urgent_requests on public.travel_requests;
-- Not "update of is_urgent": the guard sets it, which that form does not see.
create trigger notify_urgent_requests
  after insert or update on public.travel_requests
  for each row execute function private.notify_on_urgent();

-- ---------------------------------------------------------------------------
-- 6. Functions run as the limited definer role, like the others
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  if not exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    return;
  end if;
  grant create on schema public, private to trapple_definer;
  for r in
    select p.oid::regprocedure as fn
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private')
       and p.prosecdef
       and pg_get_userbyid(p.proowner) <> 'trapple_definer'
       and (n.nspname || '.' || p.proname) <> all (private.owner_kept_functions())
  loop
    execute format('alter function %s owner to trapple_definer', r.fn);
  end loop;
  revoke create on schema public, private from trapple_definer;
end;
$$;

notify pgrst, 'reload schema';

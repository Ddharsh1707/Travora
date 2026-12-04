-- =============================================================================
-- The MD must approve a travel request before it can be ticketed
--
-- Until now the Travel Desk could approve a travel request itself and start
-- ticketing straight away. From now on only the MD (the Director, role
-- 'admin') can approve or reject. Nothing can be ticketed or booked until the
-- MD has approved.
--
-- What this does:
--  1. New columns on travel_requests: md_approved_by, md_approved_by_name,
--     md_approved_at (who approved and when) and md_approval_skipped (true
--     only for old requests that were approved and ticketed before this rule;
--     they are left alone but flagged).
--  2. decide_travel_request(): only the MD (real role 'admin', checked
--     directly, NOT through has_role(), because has_role() also lets the
--     Travel Desk through as the Director) can approve or reject. A
--     rejection needs a reason. Who, when and why is saved on the request,
--     in the approvals table and in the audit log. The employee is told by
--     the existing notification trigger.
--  3. A guard on travel_requests: a request can only move to approved,
--     booked or completed once the MD has approved it, whoever tries
--     (the app, the API, or any database function). The md_* columns can
--     only be written by decide_travel_request(), and only for the MD.
--     A trip the Travel Desk assigns now starts at "Pending MD approval"
--     instead of "approved". A trip the MD assigns counts as MD approved.
--  4. Tickets (documents.travel_request_id) and bookings
--     (travel_records.request_id) are refused for a request the MD has not
--     approved.
--  5. respond_to_trip(): employees can accept or decline an assigned trip
--     while it waits for the MD too (accepting never approves it).
--  6. Existing requests:
--      * approved by the Director  -> marked MD approved (same person, time).
--      * approved by the Travel Desk (or with no MD approval) and with no
--        ticket and no booking yet -> moved back to Pending MD approval.
--        The old decision stays in the approvals history.
--      * approved / booked / completed without MD approval but already
--        ticketed or booked -> left as they are, flagged
--        md_approval_skipped = true so staff can see it.
--      * rejected or cancelled requests are not touched.
--
-- Who can do what:
--  * MD (Director): approve or reject any pending request except their own.
--  * Travel Desk: sees every request, cannot approve or reject; adds tickets
--    and records bookings only after the MD has approved.
--  * Employees, site managers: unchanged (they send requests and see the
--    decision).
--
-- Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
alter table public.travel_requests
  add column if not exists md_approved_by      uuid references public.profiles (id) on delete set null,
  add column if not exists md_approved_by_name text check (md_approved_by_name is null or char_length(md_approved_by_name) <= 200),
  add column if not exists md_approved_at      timestamptz,
  add column if not exists md_approval_skipped boolean not null default false;

-- True when the request may be ticketed and booked.
create or replace function private.md_cleared(p_req public.travel_requests)
returns boolean
language sql immutable
set search_path = ''
as $$
  select p_req.md_approved_at is not null or coalesce(p_req.md_approval_skipped, false)
$$;
revoke all on function private.md_cleared(public.travel_requests) from public, anon;
grant execute on function private.md_cleared(public.travel_requests) to authenticated, service_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    grant execute on function private.md_cleared(public.travel_requests) to trapple_definer;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. The guard: nothing becomes approved without the MD
-- ---------------------------------------------------------------------------
create or replace function private.guard_md_approval()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_md_call boolean := coalesce(current_setting('trapple.md_decision', true), '') = 'on'
                       and coalesce(private.current_app_role()::text = 'admin', false);
  v_me      uuid;
  v_name    text;
begin
  -- Migrations, the SQL editor and the service role are not checked.
  if current_user not in ('authenticated', 'anon', 'trapple_definer') then
    return new;
  end if;

  -- Only decide_travel_request(), run by the MD, may write the md_* columns.
  if not v_md_call then
    if tg_op = 'INSERT' then
      new.md_approved_by := null; new.md_approved_by_name := null;
      new.md_approved_at := null; new.md_approval_skipped := false;
    else
      new.md_approved_by := old.md_approved_by; new.md_approved_by_name := old.md_approved_by_name;
      new.md_approved_at := old.md_approved_at; new.md_approval_skipped := old.md_approval_skipped;
    end if;
  end if;

  if new.status::text not in ('approved', 'booked', 'completed') or private.md_cleared(new) then
    return new;
  end if;
  -- Already approved before this rule and left alone: other edits still work.
  if tg_op = 'UPDATE' and old.status::text in ('approved', 'booked', 'completed') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    v_me := private.current_profile_id();
    if coalesce(private.current_app_role()::text = 'admin', false)
       and v_me is not null and v_me <> new.employee_id then
      -- The MD created it already approved (for example Assign a trip): that
      -- is the MD's approval.
      select full_name into v_name from public.profiles where id = v_me;
      new.md_approved_by := v_me;
      new.md_approved_by_name := left(coalesce(v_name, 'MD'), 200);
      new.md_approved_at := now();
      return new;
    end if;
    -- Anyone else (the Travel Desk assigning a trip): it waits for the MD.
    new.status := 'pending';
    new.decided_by := null; new.decided_by_name := null; new.decided_by_role := null;
    new.decided_at := null; new.decision_comment := null;
    return new;
  end if;

  raise exception 'The MD (Director) must approve this request before it can be approved, ticketed or booked'
    using errcode = '42501';
end;
$$;
revoke all on function private.guard_md_approval() from public, anon, authenticated;

drop trigger if exists travel_requests_md_guard on public.travel_requests;
create trigger travel_requests_md_guard
  before insert or update on public.travel_requests
  for each row execute function private.guard_md_approval();

-- ---------------------------------------------------------------------------
-- 3. Only the MD approves or rejects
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
begin
  if v_me is null or v_role is distinct from 'admin' then
    raise exception 'Only the MD (Director) can approve or reject travel requests' using errcode = '42501';
  end if;
  if p_decision is null then
    raise exception 'Choose approve or reject' using errcode = '22023';
  end if;

  select * into v_req from public.travel_requests where id = p_request_id for update;
  if not found then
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

  insert into public.approvals (request_id, approver_id, status, comments)
  values (p_request_id, v_me, p_decision, v_note);

  perform set_config('trapple.md_decision', 'on', true);
  update public.travel_requests
     set status = p_decision::text::public.request_status,
         approver_id = v_me,
         decided_by = v_me,
         decided_by_name = left(coalesce(v_name, 'MD'), 200),
         decided_by_role = 'CEO',          -- shown as "Director" in the app
         decided_at = now(),
         decision_comment = v_note,
         md_approved_by = case when p_decision = 'approved' then v_me end,
         md_approved_by_name = case when p_decision = 'approved' then left(coalesce(v_name, 'MD'), 200) end,
         md_approved_at = case when p_decision = 'approved' then now() end
   where id = p_request_id
  returning * into v_req;
  perform set_config('trapple.md_decision', '', true);

  perform private.write_audit(case when p_decision = 'approved' then 'md_approved_request' else 'md_rejected_request' end,
                              'travel_requests', p_request_id::text,
                              jsonb_build_object('with_comment', v_note is not null));
  return v_req;
end;
$$;
revoke all on function public.decide_travel_request(uuid, public.approval_status, text) from public, anon;
grant execute on function public.decide_travel_request(uuid, public.approval_status, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. No ticket and no booking before the MD approves
-- ---------------------------------------------------------------------------
create or replace function private.guard_document_request()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_req public.travel_requests;
begin
  if new.travel_request_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.travel_request_id is not distinct from old.travel_request_id then
    return new;
  end if;
  if current_user = 'authenticated' and not private.is_staff() then
    raise exception 'Only the CEO, an Admin or the Travel Desk can add a ticket to a request' using errcode = '42501';
  end if;
  select * into v_req from public.travel_requests r where r.id = new.travel_request_id;
  if v_req.id is null then
    raise exception 'That travel request was not found' using errcode = '22023';
  end if;
  if v_req.employee_id <> new.employee_id then
    raise exception 'The ticket must be filed under the employee who sent the request' using errcode = '22023';
  end if;
  if v_req.status::text not in ('approved', 'booked') or not private.md_cleared(v_req) then
    raise exception 'Tickets can only be added once the MD has approved the request' using errcode = '22023';
  end if;
  return new;
end;
$$;

create or replace function private.guard_record_request()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_req public.travel_requests;
begin
  if new.request_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.request_id is not distinct from old.request_id then
    return new;
  end if;
  if current_user not in ('authenticated', 'anon', 'trapple_definer') then
    return new;
  end if;
  select * into v_req from public.travel_requests r where r.id = new.request_id;
  if v_req.id is null then
    raise exception 'That travel request was not found' using errcode = '22023';
  end if;
  if v_req.status::text not in ('approved', 'booked', 'completed') or not private.md_cleared(v_req) then
    raise exception 'A request can only be booked once the MD has approved it' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_record_request() from public, anon, authenticated;

drop trigger if exists travel_records_md_guard on public.travel_records;
create trigger travel_records_md_guard
  before insert or update of request_id on public.travel_records
  for each row execute function private.guard_record_request();

-- ---------------------------------------------------------------------------
-- 5. Employees can answer an assigned trip while it waits for the MD
--    (same as 20261203190000, but 'pending' is open too)
-- ---------------------------------------------------------------------------
create or replace function public.respond_to_trip(p_request uuid, p_accept boolean, p_reply text default null)
returns public.travel_requests
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me    uuid := private.current_profile_id();
  v_req   public.travel_requests;
  v_reply text := nullif(btrim(p_reply), '');
  v_name  text;
  v_route text;
  v_tell  uuid[];
begin
  if v_me is null or p_accept is null then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select * into v_req from public.travel_requests where id = p_request for update;
  if not found or v_req.employee_id <> v_me then
    raise exception 'Trip not found' using errcode = 'P0002';
  end if;
  if v_req.assignment_status is distinct from 'awaiting' then
    raise exception 'You have already answered this trip' using errcode = '22023';
  end if;
  if v_req.status not in ('pending', 'approved', 'booked') then
    raise exception 'This trip is no longer open' using errcode = '22023';
  end if;
  if not p_accept and (v_reply is null or char_length(v_reply) < 3) then
    raise exception 'Please tell the Travel Desk why you are declining' using errcode = '22023';
  end if;
  if v_reply is not null and char_length(v_reply) > 1000 then
    raise exception 'Your note is too long (1,000 characters at most)' using errcode = '22001';
  end if;

  update public.travel_requests
     set assignment_status = case when p_accept then 'accepted' else 'declined' end,
         assignment_reply = v_reply,
         assignment_replied_at = now(),
         status = case when p_accept then status else 'cancelled'::public.request_status end
   where id = p_request
  returning * into v_req;

  perform private.write_audit(case when p_accept then 'trip_accepted' else 'trip_declined' end,
                              'travel_requests', p_request::text, '{}'::jsonb);

  -- Tell the reviewers (and whoever assigned it). A failure never blocks the answer.
  begin
    select full_name into v_name from public.profiles where id = v_me;
    v_route := private.notify_route(v_req.origin, v_req.destination, v_req.departure_date);
    v_tell := array_append(private.notify_staff_ids(v_req.company_id), v_req.assigned_by);
    if p_accept then
      perform private.notify_people(v_tell, 'trip_accepted', 'Assigned trip accepted',
        concat_ws(' · ', v_name, v_route), '/travel/approvals', 'travel_request', p_request::text);
    else
      perform private.notify_people(v_tell, 'trip_declined', 'Assigned trip declined',
        concat_ws(' · ', v_name, v_route, left(v_reply, 160)), '/travel/approvals', 'travel_request', p_request::text);
    end if;
  exception when others then
    raise warning 'notification for trip answer % not written: %', p_request, sqlerrm;
  end;

  return v_req;
end;
$$;
revoke all on function public.respond_to_trip(uuid, boolean, text) from public, anon;
grant execute on function public.respond_to_trip(uuid, boolean, text) to authenticated;

do $$
declare f text;
begin
  if not exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    return;
  end if;
  grant create on schema public, private to trapple_definer;
  foreach f in array array[
    'public.decide_travel_request(uuid, public.approval_status, text)',
    'public.respond_to_trip(uuid, boolean, text)'
  ] loop
    execute format('alter function %s owner to trapple_definer', f);
  end loop;
  revoke create on schema public, private from trapple_definer;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Existing requests (runs as the owner, so the guard above does not apply)
-- ---------------------------------------------------------------------------
-- a. Approved by the Director: that was the MD's approval.
update public.travel_requests r
   set md_approved_by = r.decided_by,
       md_approved_by_name = r.decided_by_name,
       md_approved_at = coalesce(r.decided_at, r.updated_at)
 where r.status::text in ('approved', 'booked', 'completed')
   and r.md_approved_at is null
   and not r.md_approval_skipped
   and r.decided_by is not null
   and exists (select 1 from public.profiles p where p.id = r.decided_by and p.role::text = 'admin');

-- b. Approved without the MD, nothing ticketed or booked yet: back to the MD.
update public.travel_requests r
   set status = 'pending',
       decided_by = null, decided_by_name = null, decided_by_role = null,
       decided_at = null, decision_comment = null
 where r.status::text = 'approved'
   and r.md_approved_at is null
   and not r.md_approval_skipped
   and not exists (select 1 from public.documents d where d.travel_request_id = r.id)
   and not exists (select 1 from public.travel_records t where t.request_id = r.id);

-- c. Approved without the MD but already ticketed or booked: leave, flag.
update public.travel_requests r
   set md_approval_skipped = true
 where r.status::text in ('approved', 'booked', 'completed')
   and r.md_approved_at is null
   and not r.md_approval_skipped;

notify pgrst, 'reload schema';

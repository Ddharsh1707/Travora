-- =============================================================================
-- Second sign-in step (authenticator app) for the Director and Travel Desk
--
-- What this does:
--  * The Director ('admin') and Travel Desk ('company_admin') must confirm a
--    6-digit code from an authenticator app (Supabase Auth MFA, TOTP) after
--    their password. Until they do, their session is "aal1" and the database
--    treats them as an ordinary employee: private.current_app_role() returns
--    'employee', so every rule, dashboard, upload and action that needs
--    Director or Travel Desk access is refused. Once the code is confirmed the
--    session is "aal2" and their full access comes back.
--  * Nobody is locked out: setting up the authenticator only needs the
--    password, so existing Director / Travel Desk logins are shown the set-up
--    screen (QR code) on their next sign-in.
--  * get_my_profile() returns the same (effective) role, so the Edge Functions
--    (getCaller in _shared/auth.ts) apply the same rule without any change.
--  * get_my_sign_in_step(): tells the app whether this person still needs the
--    second step.
--  * admin_reset_second_step(profile): removes someone's authenticator (lost
--    or new phone) and signs them out everywhere; they set it up again on
--    their next sign-in. Director: anyone in the company except themself.
--    Travel Desk: anyone except the Director and other Travel Desk members
--    (the same rule as resetting a password). Written to the audit log.
--  * Emergency switch, for the Supabase SQL editor only:
--      update private.sign_in_settings set second_step_for_leaders = false;
--    turns the requirement off for everyone (true turns it back on).
--
-- Employees, site managers: unchanged (no second step).
-- Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. The switch (one row, not reachable from the app)
-- ---------------------------------------------------------------------------
create table if not exists private.sign_in_settings (
  id                      boolean primary key default true check (id),
  second_step_for_leaders boolean not null default true,
  updated_at              timestamptz not null default now()
);
insert into private.sign_in_settings (id) values (true) on conflict (id) do nothing;
alter table private.sign_in_settings enable row level security;
revoke all on private.sign_in_settings from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Helpers (not security definer: they run with the rights of the
--    permission helpers that call them)
-- ---------------------------------------------------------------------------
-- The assurance level of the caller's sign-in token ('aal1' or 'aal2').
-- Read straight from the token claims, as auth.jwt() does.
create or replace function private.session_aal()
returns text
language sql stable
set search_path = ''
as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'aal', 'aal1')
$$;

create or replace function private.second_step_switched_on()
returns boolean
language sql stable
set search_path = ''
as $$
  select coalesce((select s.second_step_for_leaders from private.sign_in_settings s where s.id), true)
$$;

-- Does this role have to use the second step?
create or replace function private.role_needs_second_step(p_role public.app_role)
returns boolean
language sql stable
set search_path = ''
as $$
  select coalesce(p_role::text in ('admin', 'company_admin'), false) and private.second_step_switched_on()
$$;

-- The role every rule uses. Director / Travel Desk count as an employee until
-- the second step is done in this session.
create or replace function private.current_app_role()
returns public.app_role
language sql stable security definer
set search_path = ''
as $$
  select case
           when private.role_needs_second_step(p.role) and private.session_aal() <> 'aal2'
             then 'employee'::public.app_role
           else p.role
         end
    from public.profiles p
   where p.user_id = auth.uid() and p.active
$$;

-- ---------------------------------------------------------------------------
-- 3. What the app and the Edge Functions read
-- ---------------------------------------------------------------------------
create or replace function public.get_my_profile()
returns table (
  id uuid, employee_id text, full_name text, email text, department text,
  designation text, role public.app_role, manager_id uuid
)
language sql stable security definer
set search_path = ''
as $$
  select p.id, p.employee_id, p.full_name, p.email::text, p.department,
         p.designation, private.current_app_role(), p.manager_id
    from public.profiles p
   where p.user_id = auth.uid() and p.active
$$;

-- { "required": true when this person must use the second step,
--   "done": true when this session has already done it }
create or replace function public.get_my_sign_in_step()
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'required', private.role_needs_second_step(p.role),
           'done', private.session_aal() = 'aal2')
    from public.profiles p
   where p.user_id = auth.uid() and p.active
$$;

-- ---------------------------------------------------------------------------
-- 4. Reset someone's authenticator (lost or new phone)
-- ---------------------------------------------------------------------------
create or replace function public.admin_reset_second_step(p_profile_id uuid)
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_removed integer := 0;
begin
  if not private.is_manager() or not private.can_manage_person(p_profile_id) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  -- Only the Director resets a Director's or Travel Desk member's authenticator.
  if private.current_app_role()::text <> 'admin'
     and exists (select 1 from public.profiles p where p.id = p_profile_id and private.is_leadership_role(p.role)) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_profile_id = private.current_profile_id() then
    raise exception 'You can''t reset your own authenticator app. Ask the Director to do it.' using errcode = '22023';
  end if;
  select user_id into v_user from public.profiles where id = p_profile_id;
  if v_user is null then
    raise exception 'This employee has no login yet' using errcode = '22023';
  end if;
  if to_regclass('auth.mfa_factors') is not null then
    execute 'delete from auth.mfa_factors where user_id = $1' using v_user;
    get diagnostics v_removed = row_count;
  end if;
  -- Sign them out everywhere, so a lost phone that is still signed in stops working.
  if to_regclass('auth.sessions') is not null then
    execute 'delete from auth.sessions where user_id = $1' using v_user;
  end if;
  perform private.write_audit('reset_second_step', 'profiles', p_profile_id::text,
                              jsonb_build_object('factors_removed', v_removed));
  return v_removed;
end;
$$;

revoke all on function private.session_aal() from public, anon;
revoke all on function private.second_step_switched_on() from public, anon;
revoke all on function private.role_needs_second_step(public.app_role) from public, anon;
revoke all on function public.get_my_sign_in_step() from public, anon;
revoke all on function public.admin_reset_second_step(uuid) from public, anon;
grant execute on function private.session_aal() to authenticated, service_role;
grant execute on function private.second_step_switched_on() to authenticated, service_role;
grant execute on function private.role_needs_second_step(public.app_role) to authenticated, service_role;
grant execute on function public.get_my_sign_in_step() to authenticated;
grant execute on function public.admin_reset_second_step(uuid) to authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    grant execute on function private.session_aal() to trapple_definer;
    grant execute on function private.second_step_switched_on() to trapple_definer;
    grant execute on function private.role_needs_second_step(public.app_role) to trapple_definer;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Function owners (see 20261116120000 and 20261203170000)
--    The new helpers stay with the owner: the rules depend on them, and the
--    reset touches the sign-in tables (auth.mfa_factors, auth.sessions).
-- ---------------------------------------------------------------------------
create or replace function private.owner_kept_functions()
returns text[]
language sql immutable
set search_path = ''
as $$
  select array[
    -- the rules depend on these, or they are the company stamp / audit itself
    'private.current_app_role', 'private.current_profile_id', 'private.current_company_id',
    'private.default_company_id', 'private.has_role', 'private.is_staff', 'private.is_manager',
    'private.my_manager_id', 'private.can_view_employee', 'private.can_view_request',
    'private.can_view_bulk_booking', 'private.can_view_workforce', 'private.can_manage_person',
    'private.can_manage_workforce', 'private.approver_scope_includes',
    'private.storage_object_in_my_company', 'private.user_in_my_company',
    'private.tenant_stamp', 'private.write_audit',
    'private.audit_row_change', 'private.base_currency',
    -- sign-up, rate limits and the assistant's message saving (no company data)
    'private.link_profile_on_confirm', 'private.signup_domain_allowed',
    'public.consume_rate_limit', 'public.ai_record_exchange', 'public.get_my_profile', 'public.rls_auto_enable',
    -- touch sign-in or file storage; each checks the company itself
    'public.admin_create_login', 'public.admin_reset_password', 'private.remove_people',
    'public.import_attach_file',
    -- push delivery: reads private.push_config and calls pg_net (20261203120000)
    'private.dispatch_push',
    -- sign-in security: auth.sessions, auth.users and pg_net (20261203170000)
    'private.end_sessions_on_access_change', 'private.on_new_session',
    -- second sign-in step (20261204100000)
    'public.get_my_sign_in_step', 'public.admin_reset_second_step'
  ]
$$;

-- An older migration run again (its owner loop) could have handed these to
-- the restricted role; give them back to the owner that runs this migration.
do $$
begin
  execute format('alter function public.get_my_sign_in_step() owner to %I', current_user);
  execute format('alter function public.admin_reset_second_step(uuid) owner to %I', current_user);
end;
$$;

notify pgrst, 'reload schema';

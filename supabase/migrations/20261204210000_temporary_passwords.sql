-- =============================================================================
-- Temporary passwords: the employee chooses their own on first sign-in
--
-- What this does:
--  * When the Director or Travel Desk creates a login or resets a password
--    (admin_create_login / admin_reset_password), that password is recorded
--    as temporary: private.temporary_passwords keeps the user and the password
--    hash that was set. Nothing else changes in those two functions.
--  * my_password_is_temporary(): true while the signed-in person still uses
--    the password someone else set for them. The app then asks them to choose
--    their own. As soon as they change it (in the app or through a "Forgot
--    password" email) the stored hash no longer matches and the answer is false.
--  * Self sign-ups, Google sign-ins and a person changing their own password
--    are never marked: the trigger only acts when a signed-in person changes
--    someone else's password, which only those two admin functions can do.
--
-- Who can do what: nobody reads or writes private.temporary_passwords through
-- the API. Each signed-in person can only ask about their own password.
-- Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. The record (private schema, not reachable from the app)
-- ---------------------------------------------------------------------------
create table if not exists private.temporary_passwords (
  user_id       uuid primary key references auth.users (id) on delete cascade,
  password_hash text not null,
  set_by        uuid,
  set_at        timestamptz not null default now()
);
alter table private.temporary_passwords enable row level security;
revoke all on private.temporary_passwords from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Mark a password as temporary when someone else sets it
-- ---------------------------------------------------------------------------
create or replace function private.mark_temporary_password()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  -- Supabase Auth itself (sign-up, sign-in, the person's own password change)
  -- runs without a signed-in user, so auth.uid() is null there.
  if v_actor is null or v_actor = new.id then
    return new;
  end if;
  if coalesce(new.encrypted_password, '') = '' then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.encrypted_password is not distinct from old.encrypted_password then
    return new;
  end if;
  insert into private.temporary_passwords (user_id, password_hash, set_by, set_at)
  values (new.id, new.encrypted_password, v_actor, now())
  on conflict (user_id) do update
    set password_hash = excluded.password_hash, set_by = excluded.set_by, set_at = excluded.set_at;
  return new;
end;
$$;
revoke all on function private.mark_temporary_password() from public, anon, authenticated;

-- Runs as the restricted role (20261116120000), which may only write this table.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    grant select, insert, update on private.temporary_passwords to trapple_definer;
    drop policy if exists temporary_passwords_definer on private.temporary_passwords;
    create policy temporary_passwords_definer on private.temporary_passwords
      for all to trapple_definer using (true) with check (true);
    alter function private.mark_temporary_password() owner to trapple_definer;
  end if;
end;
$$;

drop trigger if exists users_temporary_password on auth.users;
create trigger users_temporary_password
  after insert or update of encrypted_password on auth.users
  for each row execute function private.mark_temporary_password();

-- ---------------------------------------------------------------------------
-- 3. Does the signed-in person still use a temporary password?
-- ---------------------------------------------------------------------------
create or replace function public.my_password_is_temporary()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
      from private.temporary_passwords t
      join auth.users u on u.id = t.user_id
     where t.user_id = auth.uid()
       and u.encrypted_password = t.password_hash
  );
$$;
revoke all on function public.my_password_is_temporary() from public, anon;
grant execute on function public.my_password_is_temporary() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Function owners (see 20261204100000)
--    my_password_is_temporary reads auth.users, so it stays with the owner.
--    mark_temporary_password runs as trapple_definer (section 2).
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
    'public.get_my_sign_in_step', 'public.admin_reset_second_step',
    -- temporary passwords: reads auth.users (20261204210000)
    'public.my_password_is_temporary'
  ]
$$;

-- An older migration run again (its owner loop) could have handed it to the
-- restricted role; give it back to the owner that runs this migration.
do $$
begin
  execute format('alter function public.my_password_is_temporary() owner to %I', current_user);
end;
$$;

notify pgrst, 'reload schema';

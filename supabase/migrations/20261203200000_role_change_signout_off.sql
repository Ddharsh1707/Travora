-- =============================================================================
-- Switch off "sign out when the role changes" (for now)
--
-- What this does:
--  * Changing someone's role (including adding or removing them as a site
--    manager) no longer ends their sessions. They keep working and see their
--    new screens the next time they sign in or reload.
--  * Unchanged: marking someone as left, merging their record or unlinking
--    their login still signs them out (20261203170000_sign_in_security.sql).
--  * One switch, private.security_settings.end_sessions_on_role_change, is
--    off by default. To turn sign-out on role change back on, run in the
--    Supabase SQL editor:
--      update private.security_settings set end_sessions_on_role_change = true;
--
-- Who can do what: unchanged. Nobody can read or change the switch through
-- the API (private schema).
-- Safe to run more than once.
-- =============================================================================

create table if not exists private.security_settings (
  id                          integer primary key default 1 check (id = 1),
  end_sessions_on_role_change boolean not null default false
);
alter table private.security_settings enable row level security;
revoke all on private.security_settings from public, anon, authenticated;
insert into private.security_settings (id) values (1) on conflict (id) do nothing;

create or replace function private.end_sessions_on_access_change()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user uuid := old.user_id;
  v_reason text;
  v_ended integer := 0;
begin
  if v_user is null or to_regclass('auth.sessions') is null then
    return new;
  end if;
  v_reason := case
    when new.user_id is distinct from old.user_id then 'login_unlinked'
    when old.active and not new.active then 'left'
    when new.merged_into is not null and old.merged_into is null then 'merged'
    when new.role is distinct from old.role then 'role_changed'
  end;
  if v_reason is null then
    return new;
  end if;
  -- Role changes only sign people out when the switch is on.
  if v_reason = 'role_changed'
     and not coalesce((select s.end_sessions_on_role_change from private.security_settings s where s.id = 1), false) then
    return new;
  end if;

  execute 'delete from auth.sessions where user_id = $1' using v_user;
  get diagnostics v_ended = row_count;
  if v_ended > 0 then
    perform private.write_audit('end_sessions', 'profiles', new.id::text,
                                jsonb_build_object('reason', v_reason, 'sessions', v_ended));
  end if;
  return new;
exception when others then
  raise warning 'sessions for profile % not ended: %', new.id, sqlerrm;
  return new;
end;
$$;
revoke all on function private.end_sessions_on_access_change() from public, anon, authenticated;

-- Stays with the owner (it changes auth.sessions); see 20261203170000.
do $$
begin
  execute format('alter function private.end_sessions_on_access_change() owner to %I', current_user);
end;
$$;

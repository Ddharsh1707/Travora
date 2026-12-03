-- =============================================================================
-- Sign-in security: Google sign-in, ending sessions on access changes, and
-- "new sign-in" email alerts
--
-- What this does:
--  1. Sign in with Google (the company's Google Workspace account).
--     A Google login is linked to the employee record with the same email, as
--     before. When there is no record yet, one is created with the lowest role
--     ('employee'), exactly like a self sign-up, and only for email domains on
--     the sign-up allowlist (private.signup_allowed_domains). Google has
--     already confirmed the address, so no confirmation email is needed.
--  2. Sign out when someone leaves or their role changes.
--     When a person is marked as left, merged into another record, has their
--     role changed or their login unlinked, every session of that login is
--     ended. Their data access already stopped at once (the rules read the
--     profile on every call); now the app also signs them out within about a
--     minute, and they must sign in again to get their new role.
--  3. Email alert for a sign-in from a new device.
--     Each sign-in records the browser and system it came from ("Chrome on
--     Windows"). The first time a login is used from a new one, a row is added
--     to private.sign_in_alerts and the sign-in-alert Edge Function is asked
--     (through pg_net) to email the person. The very first device a login ever
--     uses is just recorded, without an email. Nothing is sent until the
--     function address and its shared secret are saved in
--     private.sign_in_alert_config (docs/SIGNIN_SECURITY.md).
--
-- Leaked-password protection and the CAPTCHA are Supabase Auth settings, not
-- database changes; the app handles both (docs/SIGNIN_SECURITY.md).
--
-- Who can do what:
--  * Nobody can read or change the new tables through the API: they live in
--    the private schema. Only the triggers below write to them.
--  * Employees, Travel Desk and Director: unchanged.
--
-- A failure in any of this never blocks a sign-in or a profile change.
-- Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Google sign-ins get an employee record (allowed domains only)
-- ---------------------------------------------------------------------------
create or replace function private.link_profile_on_confirm()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_meta jsonb := coalesce(to_jsonb(new) -> 'raw_user_meta_data', '{}'::jsonb);
  v_app jsonb := coalesce(to_jsonb(new) -> 'raw_app_meta_data', '{}'::jsonb);
  v_google boolean;
  v_profile_id uuid;
begin
  if new.email_confirmed_at is null
     or not (tg_op = 'INSERT' or old.email_confirmed_at is null) then
    return new;
  end if;

  -- 1. An admin-created permanent employee with this email: link it.
  update public.profiles
     set user_id = new.id
   where user_id is null
     and lower(email::text) = lower(new.email)
     and workforce_type = 'permanent_employee'
     and merged_into is null;
  if found then
    perform private.write_audit('link_login', 'profiles', new.id::text,
                                jsonb_build_object('source', 'auth'));
    return new;
  end if;

  -- 2. A self sign-up or a Google sign-in with no matching profile: create a
  --    basic employee one, only for allowed email domains.
  v_google := v_app ->> 'provider' = 'google'
              or coalesce(v_app -> 'providers', '[]'::jsonb) ? 'google';
  if (v_meta ->> 'signup_source' = 'self' or v_google)
     and new.email is not null
     and private.signup_domain_allowed(new.email)
     and not exists (select 1 from public.profiles p
                      where p.user_id = new.id
                         or lower(p.email::text) = lower(new.email)) then
    insert into public.profiles (user_id, employee_id, full_name, email, role,
                                 workforce_type, verification_status, source)
    values (
      new.id,
      'SELF-' || upper(right(replace(new.id::text, '-', ''), 12)),
      private.clean_signup_name(coalesce(v_meta ->> 'full_name', v_meta ->> 'name'), new.email),
      lower(new.email),
      'employee',                     -- always the lowest role
      'permanent_employee', 'verified', 'signup'
    )
    returning id into v_profile_id;
    perform private.write_audit('self_signup', 'profiles', v_profile_id::text,
                                jsonb_build_object('source', case when v_google then 'google' else 'signup' end,
                                                   'role', 'employee'));
  end if;
  return new;
end;
$$;
revoke all on function private.link_profile_on_confirm() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. End a login's sessions when its access changes
-- ---------------------------------------------------------------------------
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

drop trigger if exists profiles_end_sessions on public.profiles;
create trigger profiles_end_sessions
  after update of role, active, user_id, merged_into on public.profiles
  for each row execute function private.end_sessions_on_access_change();

-- ---------------------------------------------------------------------------
-- 3. New-device sign-in alerts
-- ---------------------------------------------------------------------------
-- Browsers and systems a login has signed in from. "Chrome on Windows" stays
-- the same across browser updates, so updates do not trigger an alert.
create table if not exists private.sign_in_devices (
  user_id    uuid not null,
  device     text not null check (char_length(device) <= 80),
  first_seen timestamptz not null default now(),
  last_seen  timestamptz not null default now(),
  last_ip    text,
  primary key (user_id, device)
);
alter table private.sign_in_devices enable row level security;
revoke all on private.sign_in_devices from public, anon, authenticated;

-- One row per alert, kept as a record of what was sent.
create table if not exists private.sign_in_alerts (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null,
  device     text not null,
  ip         text,
  created_at timestamptz not null default now(),
  queued     boolean not null default false
);
create index if not exists sign_in_alerts_user_idx on private.sign_in_alerts (user_id, created_at desc);
alter table private.sign_in_alerts enable row level security;
revoke all on private.sign_in_alerts from public, anon, authenticated;

-- Where the sign-in-alert function lives and the secret it expects. One row,
-- filled in by hand on the live database (docs/SIGNIN_SECURITY.md).
create table if not exists private.sign_in_alert_config (
  id             integer primary key default 1 check (id = 1),
  function_url   text not null check (function_url ~ '^https://'),
  webhook_secret text not null check (char_length(webhook_secret) >= 32)
);
alter table private.sign_in_alert_config enable row level security;
revoke all on private.sign_in_alert_config from public, anon, authenticated;

-- "Chrome on Windows", "Safari on iPhone" … from a browser's user agent.
create or replace function private.device_label(p_user_agent text)
returns text
language sql immutable
set search_path = ''
as $$
  select case
           when p_user_agent is null or btrim(p_user_agent) = '' then 'Unknown browser'
           when p_user_agent ~* 'edg(e|a|ios)?/' then 'Edge'
           when p_user_agent ~* '(opr|opera)/' then 'Opera'
           when p_user_agent ~* 'samsungbrowser' then 'Samsung Internet'
           when p_user_agent ~* '(firefox|fxios)/' then 'Firefox'
           when p_user_agent ~* '(chrome|crios|chromium)/' then 'Chrome'
           when p_user_agent ~* 'safari/' then 'Safari'
           when p_user_agent ~* '^(node|deno|python|curl|go-http|okhttp|java)' then 'App or script'
           else 'Unknown browser'
         end
      || ' on '
      || case
           when p_user_agent ~* 'iphone' then 'iPhone'
           when p_user_agent ~* 'ipad' then 'iPad'
           when p_user_agent ~* 'android' then 'Android'
           when p_user_agent ~* 'windows' then 'Windows'
           when p_user_agent ~* 'cros' then 'Chromebook'
           when p_user_agent ~* '(macintosh|mac os x)' then 'Mac'
           when p_user_agent ~* 'linux' then 'Linux'
           else 'an unknown device'
         end
$$;

create or replace function private.on_new_session()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_user uuid := (v_row ->> 'user_id')::uuid;
  v_device text := private.device_label(v_row ->> 'user_agent');
  v_ip text := left(nullif(v_row ->> 'ip', ''), 64);
  v_known_before boolean;
  v_inserted boolean;
  v_alert uuid;
  v_cfg private.sign_in_alert_config;
  v_email text;
  v_name text;
begin
  if v_user is null then
    return new;
  end if;
  v_known_before := exists (select 1 from private.sign_in_devices d where d.user_id = v_user);

  insert into private.sign_in_devices as d (user_id, device, last_ip)
  values (v_user, v_device, v_ip)
  on conflict (user_id, device) do update
     set last_seen = now(), last_ip = excluded.last_ip
  returning (xmax = 0) into v_inserted;

  -- Only a device that is new for a login that has signed in before.
  if not v_inserted or not v_known_before then
    return new;
  end if;

  insert into private.sign_in_alerts (user_id, device, ip)
  values (v_user, v_device, v_ip)
  returning id into v_alert;

  if to_regnamespace('net') is null then
    return new;
  end if;
  select * into v_cfg from private.sign_in_alert_config where id = 1;
  if v_cfg.function_url is null then
    return new;
  end if;
  execute 'select email::text from auth.users where id = $1' into v_email using v_user;
  if v_email is null then
    return new;
  end if;
  select p.full_name into v_name from public.profiles p where p.user_id = v_user limit 1;

  perform net.http_post(
    url := v_cfg.function_url,
    body := jsonb_build_object(
      'alert_id', v_alert, 'email', v_email, 'name', coalesce(v_name, ''),
      'device', v_device, 'ip', coalesce(v_ip, ''), 'at', now()),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-alert-secret', v_cfg.webhook_secret),
    timeout_milliseconds := 5000);
  update private.sign_in_alerts set queued = true where id = v_alert;
  return new;
exception when others then
  raise warning 'sign-in alert not queued: %', sqlerrm;
  return new;
end;
$$;
revoke all on function private.on_new_session() from public, anon, authenticated;

-- Supabase keeps one auth.sessions row per sign-in. The trigger is only added
-- where that table exists (not in the local test database stand-ins unless
-- they add it), and a missing permission is reported, not fatal.
do $$
begin
  if to_regclass('auth.sessions') is null then
    raise notice 'auth.sessions not found: new-device alerts are not switched on here';
    return;
  end if;
  execute 'drop trigger if exists sessions_new_device_alert on auth.sessions';
  execute 'create trigger sessions_new_device_alert
             after insert on auth.sessions
             for each row execute function private.on_new_session()';
exception when insufficient_privilege then
  raise warning 'could not add the new-device alert trigger to auth.sessions: %', sqlerrm;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Function owners (see 20261116120000 and 20261116140000)
--    The new functions stay with the owner: they read or change the sign-in
--    tables (auth.sessions, auth.users), which the restricted role cannot reach.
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
    'private.end_sessions_on_access_change', 'private.on_new_session'
  ]
$$;

-- An older migration run again (its owner loop) could have handed these two to
-- the restricted role; give them back to the owner that runs this migration.
do $$
begin
  execute format('alter function private.end_sessions_on_access_change() owner to %I', current_user);
  execute format('alter function private.on_new_session() owner to %I', current_user);
end;
$$;

notify pgrst, 'reload schema';

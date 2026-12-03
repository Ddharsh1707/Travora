-- =============================================================================
-- Notifications: an inbox for every person, plus phone / browser push
--
-- What this does:
--  * public.notifications: one row per person per event. People see only their
--    own rows (and only inside their company). Rows are written by triggers,
--    never by the app directly.
--  * Triggers on the business tables write the notifications:
--      travel request raised          -> Travel Desk + Director
--      request raised for someone     -> that employee
--      request approved / rejected    -> the employee (approved also -> Travel Desk + Director, "ready to book")
--      request booked                 -> the employee
--      request cancelled              -> the employee and the Travel Desk + Director
--      ticket attached to a request   -> the employee
--      employee uploads a document    -> Travel Desk + Director
--      ticket filed in someone's folder by the desk -> that employee
--      trip added by hand / from a scanned ticket   -> that employee
--      expense claim submitted / withdrawn -> Travel Desk + Director
--      expense approved / rejected / reimbursed, or added for someone -> the employee
--      added to a group booking       -> that employee
--    The person who did the action is never notified about it. Spreadsheet
--    uploads do not notify anyone (they would flood the inbox).
--    A failure while writing a notification never blocks the action itself.
--  * public.push_subscriptions: the phones and browsers a person turned
--    notifications on for (Web Push). Managed through push_subscribe() and
--    push_unsubscribe().
--  * Each new notification asks the send-push Edge Function (through pg_net)
--    to deliver it to the person's devices. That only happens once the
--    function address and its shared secret are saved in private.push_config
--    (see docs/NOTIFICATIONS.md); until then the inbox still works.
--
-- Who can do what:
--  * Everyone: read their own notifications, mark them read, turn push on or
--    off for their own devices.
--  * Nobody can write, change or read another person's notifications.
--
-- Safe to run more than once.
-- =============================================================================

-- pg_net lets the database call the Edge Function. It exists on Supabase;
-- the local test database does not have it, and nothing below needs it.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
create table if not exists public.notifications (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  kind        text not null check (kind ~ '^[a-z_]{3,40}$'),
  title       text not null check (char_length(title) between 1 and 200),
  body        text not null default '' check (char_length(body) <= 500),
  link        text check (link is null or (link ~ '^/[A-Za-z0-9/_?=&.-]*$' and char_length(link) <= 200)),
  entity_type text check (entity_type is null or char_length(entity_type) <= 40),
  entity_id   text check (entity_id is null or char_length(entity_id) <= 80),
  actor_id    uuid references public.profiles (id) on delete set null,
  read_at     timestamptz,
  pushed_at   timestamptz,
  created_at  timestamptz not null default now()
);

create index if not exists notifications_recipient_idx
  on public.notifications (recipient_id, created_at desc);
create index if not exists notifications_unread_idx
  on public.notifications (recipient_id) where read_at is null;

create table if not exists public.push_subscriptions (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies (id) on delete cascade,
  profile_id   uuid not null references public.profiles (id) on delete cascade,
  endpoint     text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  p256dh       text not null check (char_length(p256dh) between 20 and 200),
  auth_key     text not null check (char_length(auth_key) between 8 and 100),
  user_agent   text check (user_agent is null or char_length(user_agent) <= 300),
  created_at   timestamptz not null default now(),
  last_used_at timestamptz not null default now()
);

create index if not exists push_subscriptions_profile_idx on public.push_subscriptions (profile_id);

-- Where the send-push function lives and the secret it expects. One row,
-- filled in by hand on the live database (docs/NOTIFICATIONS.md). The private
-- schema is not reachable through the API.
create table if not exists private.push_config (
  id             integer primary key default 1 check (id = 1),
  function_url   text not null check (function_url ~ '^https://'),
  webhook_secret text not null check (char_length(webhook_secret) >= 32)
);
alter table private.push_config enable row level security;
revoke all on private.push_config from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Rules
-- ---------------------------------------------------------------------------
alter table public.notifications enable row level security;
alter table public.push_subscriptions enable row level security;

revoke all on public.notifications from anon;
revoke all on public.push_subscriptions from anon;
revoke insert, update, delete, truncate on public.notifications from authenticated;
revoke insert, update, delete, truncate on public.push_subscriptions from authenticated;
grant select on public.notifications to authenticated;
grant select on public.push_subscriptions to authenticated;
grant select, insert, update, delete on public.notifications, public.push_subscriptions to trapple_definer;

drop policy if exists notifications_select_own on public.notifications;
create policy notifications_select_own on public.notifications
  for select to authenticated
  using (recipient_id = (select private.current_profile_id()));

drop policy if exists push_subscriptions_select_own on public.push_subscriptions;
create policy push_subscriptions_select_own on public.push_subscriptions
  for select to authenticated
  using (profile_id = (select private.current_profile_id()));

-- Same pattern as every other company table (20261116120000).
do $$
declare t text;
begin
  foreach t in array array['notifications', 'push_subscriptions'] loop
    execute format('drop policy if exists definer_access on public.%I', t);
    execute format(
      'create policy definer_access on public.%I for all to trapple_definer using (true) with check (true)', t);
    execute format('drop policy if exists tenant_isolation on public.%I', t);
    execute format(
      'create policy tenant_isolation on public.%I as restrictive for all to authenticated
         using (company_id = (select private.current_company_id())
                or ((select auth.uid()) is null and current_user = ''trapple_definer''))
         with check (company_id = (select private.current_company_id())
                or ((select auth.uid()) is null and current_user = ''trapple_definer''))', t);
  end loop;
end;
$$;

-- Live updates for the bell (only on Supabase, where the publication exists).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Helpers
-- ---------------------------------------------------------------------------

-- Travel Desk and Director logins of a company.
create or replace function private.notify_staff_ids(p_company uuid)
returns uuid[]
language sql stable
set search_path = ''
as $$
  select coalesce(array_agg(p.id), '{}')
    from public.profiles p
   where p.company_id = p_company
     and p.active
     and p.user_id is not null
     and p.role::text in ('company_admin', 'admin')
$$;

create or replace function private.notify_route(p_origin text, p_destination text, p_date date)
returns text
language sql immutable
set search_path = ''
as $$
  select concat_ws(', ',
           nullif(concat_ws(' → ', nullif(btrim(p_origin), ''), nullif(btrim(p_destination), '')), ''),
           to_char(p_date, 'DD Mon YYYY'))
$$;

-- Writes one notification per recipient. Skips the person doing the action,
-- people who left and people without a login.
create or replace function private.notify_people(
  p_recipients uuid[], p_kind text, p_title text, p_body text, p_link text,
  p_entity_type text, p_entity_id text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me uuid := private.current_profile_id();
begin
  insert into public.notifications
    (company_id, recipient_id, kind, title, body, link, entity_type, entity_id, actor_id)
  select p.company_id, p.id, p_kind, left(p_title, 200), left(coalesce(p_body, ''), 500), p_link,
         p_entity_type, p_entity_id, v_me
    from public.profiles p
   where p.id = any (coalesce(p_recipients, '{}'))
     and p.id is distinct from v_me
     and p.active
     and p.user_id is not null;
end;
$$;

revoke all on function private.notify_staff_ids(uuid) from public, anon;
revoke all on function private.notify_route(text, text, date) from public, anon;
revoke all on function private.notify_people(uuid[], text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function private.notify_staff_ids(uuid) to trapple_definer;
grant execute on function private.notify_route(text, text, date) to trapple_definer;
grant execute on function private.notify_people(uuid[], text, text, text, text, text, text) to trapple_definer;

-- ---------------------------------------------------------------------------
-- 4. What triggers a notification
-- ---------------------------------------------------------------------------

-- Travel requests
create or replace function private.notify_on_request()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_name  text;
  v_route text := private.notify_route(new.origin, new.destination, new.departure_date);
  v_staff uuid[] := private.notify_staff_ids(new.company_id);
  v_id    text := new.id::text;
begin
  select full_name into v_name from public.profiles where id = new.employee_id;

  if tg_op = 'INSERT' then
    perform private.notify_people(v_staff, 'request_submitted', 'New travel request',
      concat_ws(' · ', v_name, v_route), '/travel/approvals', 'travel_request', v_id);
    perform private.notify_people(array[new.employee_id], 'request_submitted',
      'A travel request was raised for you', v_route, '/travel/requests', 'travel_request', v_id);
    return new;
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  case new.status::text
    when 'approved' then
      perform private.notify_people(array[new.employee_id], 'request_approved',
        'Your travel request was approved',
        concat_ws(' · ', v_route, 'approved by ' || nullif(new.decided_by_name, '')),
        '/travel/requests', 'travel_request', v_id);
      perform private.notify_people(v_staff, 'request_approved', 'Request approved: ready to book',
        concat_ws(' · ', v_name, v_route), '/travel/approvals', 'travel_request', v_id);
    when 'rejected' then
      perform private.notify_people(array[new.employee_id], 'request_rejected',
        'Your travel request was rejected',
        concat_ws(' · ', v_route, left(nullif(btrim(new.decision_comment), ''), 160)),
        '/travel/requests', 'travel_request', v_id);
    when 'booked' then
      perform private.notify_people(array[new.employee_id], 'booking_created', 'Your trip is booked',
        v_route, '/travel/requests', 'travel_request', v_id);
    when 'cancelled' then
      perform private.notify_people(array[new.employee_id], 'booking_cancelled',
        'Your travel request was cancelled', v_route, '/travel/requests', 'travel_request', v_id);
      perform private.notify_people(v_staff, 'booking_cancelled', 'Travel request cancelled',
        concat_ws(' · ', v_name, v_route), '/travel/approvals', 'travel_request', v_id);
    else
      null;
  end case;
  return new;
exception when others then
  raise warning 'notification for travel request % not written: %', new.id, sqlerrm;
  return new;
end;
$$;

-- Tickets and documents
create or replace function private.notify_on_document()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_req   public.travel_requests;
  v_name  text;
  v_label text := initcap(replace(new.document_type::text, '_', ' '));
  v_me    uuid := private.current_profile_id();
begin
  if new.document_type::text in ('spreadsheet', 'bulk_booking') then
    return new;
  end if;

  -- A ticket attached to a travel request: tell the employee it has arrived.
  if new.travel_request_id is not null
     and (tg_op = 'INSERT' or new.travel_request_id is distinct from old.travel_request_id) then
    select * into v_req from public.travel_requests where id = new.travel_request_id;
    perform private.notify_people(array[new.employee_id], 'ticket_sent', 'Your ticket is ready',
      concat_ws(' · ', v_label, private.notify_route(v_req.origin, v_req.destination, v_req.departure_date)),
      '/travel/requests', 'document', new.id::text);
    return new;
  end if;

  if tg_op <> 'INSERT' then
    return new;
  end if;

  if v_me is not null and v_me = new.employee_id then
    -- The employee uploaded it: the desk has received a document.
    select full_name into v_name from public.profiles where id = new.employee_id;
    perform private.notify_people(private.notify_staff_ids(new.company_id), 'document_received',
      'New document uploaded', concat_ws(' · ', v_name, v_label),
      '/travel/documents', 'document', new.id::text);
  elsif new.document_type::text in ('flight_ticket', 'train_ticket', 'bus_ticket', 'hotel_voucher', 'boarding_pass') then
    -- The desk filed a ticket in the employee's folder.
    perform private.notify_people(array[new.employee_id], 'ticket_sent', 'A new ticket was added for you',
      v_label, '/travel/documents', 'document', new.id::text);
  end if;
  return new;
exception when others then
  raise warning 'notification for document % not written: %', new.id, sqlerrm;
  return new;
end;
$$;

-- Trips added by hand or from a scanned ticket (not from spreadsheets or group
-- bookings, and not when they book a request: the request trigger covers that).
create or replace function private.notify_on_trip()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.request_id is null and new.source in ('manual', 'document') then
    perform private.notify_people(array[new.employee_id], 'booking_created',
      'A trip was added to your travel history',
      concat_ws(' · ', nullif(new.airline_or_provider, ''),
                private.notify_route(new.origin, new.destination, new.departure_date)),
      '/travel/my', 'travel_record', new.id::text);
  end if;
  return new;
exception when others then
  raise warning 'notification for trip % not written: %', new.id, sqlerrm;
  return new;
end;
$$;

-- Expense claims
create or replace function private.notify_on_expense()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me   uuid := private.current_profile_id();
  v_name text;
  v_what text := concat_ws(' · ', initcap(replace(new.category, '_', ' ')), to_char(new.expense_date, 'DD Mon YYYY'));
  v_id   text := new.id::text;
begin
  if tg_op = 'INSERT' then
    if v_me is not null and v_me = new.employee_id then
      select full_name into v_name from public.profiles where id = new.employee_id;
      perform private.notify_people(private.notify_staff_ids(new.company_id), 'expense_submitted',
        'New expense claim', concat_ws(' · ', v_name, v_what), '/travel/expenses/all', 'expense', v_id);
    elsif v_me is not null and new.source = 'manual' then
      perform private.notify_people(array[new.employee_id], 'expense_submitted',
        'An expense was added for you', v_what, '/travel/expenses', 'expense', v_id);
    end if;
    return new;
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  case new.status
    when 'approved' then
      perform private.notify_people(array[new.employee_id], 'expense_approved',
        'Your expense claim was approved', v_what, '/travel/expenses', 'expense', v_id);
    when 'rejected' then
      perform private.notify_people(array[new.employee_id], 'expense_rejected',
        'Your expense claim was rejected',
        concat_ws(' · ', v_what, left(nullif(btrim(new.review_note), ''), 160)),
        '/travel/expenses', 'expense', v_id);
    when 'reimbursed' then
      perform private.notify_people(array[new.employee_id], 'expense_reimbursed',
        'Your expense was reimbursed', v_what, '/travel/expenses', 'expense', v_id);
    when 'withdrawn' then
      select full_name into v_name from public.profiles where id = new.employee_id;
      perform private.notify_people(private.notify_staff_ids(new.company_id), 'expense_withdrawn',
        'Expense claim withdrawn', concat_ws(' · ', v_name, v_what), '/travel/expenses/all', 'expense', v_id);
    else
      null;
  end case;
  return new;
exception when others then
  raise warning 'notification for expense % not written: %', new.id, sqlerrm;
  return new;
end;
$$;

-- Group bookings
create or replace function private.notify_on_bulk_member()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_b public.bulk_bookings;
begin
  select * into v_b from public.bulk_bookings where id = new.bulk_booking_id;
  if v_b.status = 'cancelled' then
    return new;
  end if;
  perform private.notify_people(array[new.employee_id], 'booking_created',
    'You were added to a group booking',
    concat_ws(' · ', v_b.title, private.notify_route(v_b.origin, v_b.destination, v_b.departure_date)),
    '/travel/my', 'bulk_booking', v_b.id::text);
  return new;
exception when others then
  raise warning 'notification for group booking member % not written: %', new.id, sqlerrm;
  return new;
end;
$$;

drop trigger if exists notify_travel_requests on public.travel_requests;
create trigger notify_travel_requests
  after insert or update of status on public.travel_requests
  for each row execute function private.notify_on_request();

drop trigger if exists notify_documents on public.documents;
create trigger notify_documents
  after insert or update of travel_request_id on public.documents
  for each row execute function private.notify_on_document();

drop trigger if exists notify_travel_records on public.travel_records;
create trigger notify_travel_records
  after insert on public.travel_records
  for each row execute function private.notify_on_trip();

drop trigger if exists notify_expenses on public.expenses;
create trigger notify_expenses
  after insert or update of status on public.expenses
  for each row execute function private.notify_on_expense();

drop trigger if exists notify_bulk_booking_members on public.bulk_booking_members;
create trigger notify_bulk_booking_members
  after insert on public.bulk_booking_members
  for each row execute function private.notify_on_bulk_member();

-- ---------------------------------------------------------------------------
-- 5. Push delivery: ask the send-push Edge Function to deliver each new row
-- ---------------------------------------------------------------------------
create or replace function private.dispatch_push()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_cfg private.push_config;
begin
  if to_regnamespace('net') is null then
    return new;
  end if;
  select * into v_cfg from private.push_config where id = 1;
  if v_cfg.function_url is null then
    return new;
  end if;
  if not exists (select 1 from public.push_subscriptions s where s.profile_id = new.recipient_id) then
    return new;
  end if;
  perform net.http_post(
    url := v_cfg.function_url,
    body := jsonb_build_object('notification_id', new.id),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_cfg.webhook_secret),
    timeout_milliseconds := 5000);
  return new;
exception when others then
  raise warning 'push for notification % not queued: %', new.id, sqlerrm;
  return new;
end;
$$;

drop trigger if exists notifications_dispatch_push on public.notifications;
create trigger notifications_dispatch_push
  after insert on public.notifications
  for each row execute function private.dispatch_push();

-- ---------------------------------------------------------------------------
-- 6. What the app calls
-- ---------------------------------------------------------------------------

-- Mark some (or, with no ids, all) of my notifications as read.
create or replace function public.notifications_mark_read(p_ids uuid[] default null)
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me uuid := private.current_profile_id();
  v_n  integer;
begin
  if v_me is null then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.notifications
     set read_at = now()
   where recipient_id = v_me
     and read_at is null
     and (p_ids is null or id = any (p_ids));
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- Turn push on for this phone or browser (or move it to me if someone else
-- used it before on the same device).
create or replace function public.push_subscribe(
  p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me      uuid := private.current_profile_id();
  v_company uuid := private.current_company_id();
begin
  if v_me is null or v_company is null then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_endpoint is null or p_endpoint !~ '^https://' or char_length(p_endpoint) > 1000
     or char_length(coalesce(p_p256dh, '')) not between 20 and 200
     or char_length(coalesce(p_auth, '')) not between 8 and 100 then
    raise exception 'That device could not be registered for notifications' using errcode = '22023';
  end if;

  delete from public.push_subscriptions where endpoint = p_endpoint and company_id = v_company;
  insert into public.push_subscriptions (company_id, profile_id, endpoint, p256dh, auth_key, user_agent)
  values (v_company, v_me, p_endpoint, p_p256dh, p_auth, left(nullif(btrim(p_user_agent), ''), 300));

  -- Keep the ten most recent devices per person.
  delete from public.push_subscriptions
   where profile_id = v_me
     and id not in (select id from public.push_subscriptions
                     where profile_id = v_me order by last_used_at desc, created_at desc limit 10);
end;
$$;

create or replace function public.push_unsubscribe(p_endpoint text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me uuid := private.current_profile_id();
begin
  if v_me is null then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  delete from public.push_subscriptions where endpoint = p_endpoint and profile_id = v_me;
end;
$$;

revoke all on function public.notifications_mark_read(uuid[]) from public, anon;
revoke all on function public.push_subscribe(text, text, text, text) from public, anon;
revoke all on function public.push_unsubscribe(text) from public, anon;
grant execute on function public.notifications_mark_read(uuid[]) to authenticated;
grant execute on function public.push_subscribe(text, text, text, text) to authenticated;
grant execute on function public.push_unsubscribe(text) to authenticated;

revoke all on function private.notify_on_request() from public, anon, authenticated;
revoke all on function private.notify_on_document() from public, anon, authenticated;
revoke all on function private.notify_on_trip() from public, anon, authenticated;
revoke all on function private.notify_on_expense() from public, anon, authenticated;
revoke all on function private.notify_on_bulk_member() from public, anon, authenticated;
revoke all on function private.dispatch_push() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Function owners (see 20261116120000 and 20261116140000)
--    dispatch_push stays with the owner: it reads private.push_config and calls
--    pg_net, which the restricted role cannot reach. Everything else runs as
--    trapple_definer so the "same company only" rule applies.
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
    'private.dispatch_push'
  ]
$$;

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

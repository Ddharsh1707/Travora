-- =============================================================================
-- Expense saved, typed next to each employee and each project
--
-- What this does:
--  * public.expense_savings: money the company saved, typed by the Travel Desk
--    or the Director next to an employee (Employees list) or a project
--    (Project Intelligence), with the reason in their own words. Each save is
--    a new entry, so savings add up over time and every entry keeps who typed
--    it and when. An entry belongs to exactly one employee or one project.
--      amount   more than 0, up to 1,00,00,000 (INR)
--      reason   1 to 500 characters, required
--    Projects are matched the same way Project Intelligence groups them:
--    lower case, letters and numbers only ("Kakinada-Port" = "kakinada port").
--  * public.expense_saving_add(employee, project, amount, reason) adds one entry.
--  * public.expense_saving_remove(entry) removes an entry typed by mistake.
--    Both are written to the audit log.
--  * Nothing else changes. The trip savings on travel_records stay as they are.
--
-- Who can do what:
--  * Travel Desk and Director: see, add and remove entries in their own company.
--  * Everyone else (employees, site managers): nothing; they cannot see them.
--  The table has a read rule only; every change goes through the functions.
--
-- Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Table
-- ---------------------------------------------------------------------------
create table if not exists public.expense_savings (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null default private.default_company_id() references public.companies (id) on delete restrict,
  employee_id      uuid references public.profiles (id) on delete cascade,
  project_key      text check (project_key is null or char_length(project_key) between 1 and 200),
  project_name     text check (project_name is null or char_length(project_name) between 1 and 200),
  amount           numeric(12, 2) not null check (amount > 0 and amount <= 10000000),
  reason           text not null check (char_length(btrim(reason)) between 1 and 500),
  entered_by       uuid references public.profiles (id) on delete set null,
  entered_by_name  text,
  created_at       timestamptz not null default now(),
  constraint expense_savings_one_target check ((employee_id is null) <> (project_key is null))
);
create index if not exists expense_savings_company_idx on public.expense_savings (company_id, created_at desc);
create index if not exists expense_savings_employee_idx on public.expense_savings (employee_id) where employee_id is not null;
create index if not exists expense_savings_project_idx on public.expense_savings (company_id, project_key) where project_key is not null;

comment on table public.expense_savings is 'Money saved per employee or per project, typed by the Travel Desk or Director, with the reason.';

-- ---------------------------------------------------------------------------
-- 2. Read rule (no write rules: every change goes through a function)
-- ---------------------------------------------------------------------------
alter table public.expense_savings enable row level security;

revoke insert, update, delete, truncate on public.expense_savings from anon, authenticated;
revoke select on public.expense_savings from anon;
grant select on public.expense_savings to authenticated;

drop policy if exists expense_savings_select on public.expense_savings;
create policy expense_savings_select on public.expense_savings
  for select to authenticated
  using (private.is_manager());

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    return;
  end if;
  execute 'grant select, insert, update, delete on public.expense_savings to trapple_definer';
  execute 'drop policy if exists definer_access on public.expense_savings';
  execute 'create policy definer_access on public.expense_savings for all to trapple_definer using (true) with check (true)';
end;
$$;

-- "Same company only" on top of the read rule, and the company stamp.
drop policy if exists tenant_isolation on public.expense_savings;
create policy tenant_isolation on public.expense_savings as restrictive for all to authenticated
  using (company_id = (select private.current_company_id())
         or ((select auth.uid()) is null and current_user = 'trapple_definer'))
  with check (company_id = (select private.current_company_id())
         or ((select auth.uid()) is null and current_user = 'trapple_definer'));
drop trigger if exists tenant_stamp on public.expense_savings;
create trigger tenant_stamp before insert or update on public.expense_savings
  for each row execute function private.tenant_stamp();

-- ---------------------------------------------------------------------------
-- 3. Add and remove
-- ---------------------------------------------------------------------------
create or replace function public.expense_saving_add(
  p_employee uuid, p_project text, p_amount numeric, p_reason text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me      uuid := private.current_profile_id();
  v_company uuid := private.current_company_id();
  v_reason  text := btrim(coalesce(p_reason, ''));
  v_name    text := nullif(regexp_replace(btrim(coalesce(p_project, '')), '\s+', ' ', 'g'), '');
  v_key     text := nullif(btrim(regexp_replace(lower(coalesce(p_project, '')), '[^a-z0-9]+', ' ', 'g')), '');
  v_id      uuid;
begin
  if v_me is null or v_company is null or not private.is_manager() then
    raise exception 'Only the Travel Desk or the Director can record a saving' using errcode = '42501';
  end if;
  if (p_employee is null) = (v_key is null) then
    raise exception 'Choose one employee or one project for the saving' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter how much was saved' using errcode = '22023';
  end if;
  if p_amount > 10000000 then
    raise exception 'The saved amount looks too large' using errcode = '22023';
  end if;
  if v_reason = '' then
    raise exception 'Say what was saved' using errcode = '22023';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'Keep the reason under 500 characters' using errcode = '22001';
  end if;
  if v_name is not null and char_length(v_name) > 200 then
    raise exception 'The project name is too long' using errcode = '22001';
  end if;
  if p_employee is not null and not exists (
       select 1 from public.profiles p where p.id = p_employee and p.company_id = v_company) then
    raise exception 'That employee was not found' using errcode = 'P0002';
  end if;

  insert into public.expense_savings
    (company_id, employee_id, project_key, project_name, amount, reason, entered_by, entered_by_name)
  values
    (v_company, p_employee, v_key, case when v_key is null then null else v_name end, round(p_amount, 2), v_reason,
     v_me, (select p.full_name from public.profiles p where p.id = v_me))
  returning id into v_id;

  perform private.write_audit('expense_saving_added', 'expense_savings', v_id::text,
    jsonb_build_object('employee', p_employee, 'project', v_key, 'amount', round(p_amount, 2)));
  return v_id;
end;
$$;

create or replace function public.expense_saving_remove(p_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.expense_savings;
begin
  if private.current_profile_id() is null or not private.is_manager() then
    raise exception 'Only the Travel Desk or the Director can remove a saving' using errcode = '42501';
  end if;
  delete from public.expense_savings s
   where s.id = p_id and s.company_id = private.current_company_id()
  returning * into v_row;
  if v_row.id is null then
    raise exception 'That saving was not found' using errcode = 'P0002';
  end if;
  perform private.write_audit('expense_saving_removed', 'expense_savings', p_id::text,
    jsonb_build_object('employee', v_row.employee_id, 'project', v_row.project_key, 'amount', v_row.amount,
                       'reason', v_row.reason, 'entered_by', v_row.entered_by_name, 'entered_at', v_row.created_at));
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Rights, and hand the functions to the restricted role
-- ---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array['public.expense_saving_add(uuid, text, numeric, text)', 'public.expense_saving_remove(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  if not exists (select 1 from pg_roles where rolname = 'trapple_definer') then
    return;
  end if;
  grant create on schema public, private to trapple_definer;
  foreach f in array array['public.expense_saving_add(uuid, text, numeric, text)', 'public.expense_saving_remove(uuid)'] loop
    execute format('alter function %s owner to trapple_definer', f);
  end loop;
  revoke create on schema public, private from trapple_definer;
end;
$$;

-- Live updates on the Employees and Project Intelligence pages.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'expense_savings') then
    alter publication supabase_realtime add table public.expense_savings;
  end if;
end;
$$;

notify pgrst, 'reload schema';

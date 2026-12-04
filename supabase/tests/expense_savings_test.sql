-- =============================================================================
-- Expense saved per employee and per project (20261205120000_expense_savings.sql)
-- Runs in a transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
begin;

create schema xs;
grant usage on schema xs to authenticated, anon;
create function xs.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function xs.throws(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok - % (blocked: %)', label, sqlerrm; return; end;
  raise exception 'FAIL: % (statement succeeded)', label;
end $$;
create function xs.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
create function xs.rows() returns bigint language sql security definer set search_path = '' as $$
  select count(*) from public.expense_savings
$$;
grant execute on all functions in schema xs to authenticated, anon;

insert into public.profiles (id, employee_id, full_name, email, role) values
  ('88000000-0000-0000-0000-0000000000a1', 'XDIR', 'Xavier Director', 'xdir@x.example', 'admin'),
  ('88000000-0000-0000-0000-0000000000c1', 'XDSK', 'Xena Desk',       'xdsk@x.example', 'company_admin'),
  ('88000000-0000-0000-0000-0000000000e1', 'XE01', 'Ravi Fitter',     'xe01@x.example', 'employee');
insert into auth.users (id, email, email_confirmed_at) values
  ('98000000-0000-0000-0000-0000000000a1', 'xdir@x.example', now()),
  ('98000000-0000-0000-0000-0000000000c1', 'xdsk@x.example', now()),
  ('98000000-0000-0000-0000-0000000000e1', 'xe01@x.example', now());

set local role authenticated;

-- The Travel Desk records a saving for an employee and for a project
select xs.login('98000000-0000-0000-0000-0000000000c1');
select xs.ok(public.expense_saving_add('88000000-0000-0000-0000-0000000000e1', null, 1500, 'Negotiated hotel rate') is not null,
  'desk: saving for an employee is recorded');
select xs.ok(public.expense_saving_add(null, '  Kakinada-Port ', 3000.456, 'Bus instead of cabs') is not null,
  'desk: saving for a project is recorded');
select xs.ok((select project_key from public.expense_savings where project_key is not null) = 'kakinada port',
  'project is matched like Project Intelligence groups it');
select xs.ok((select amount from public.expense_savings where project_key = 'kakinada port') = 3000.46, 'amount is kept to 2 decimals');
select xs.ok((select entered_by_name from public.expense_savings where employee_id is not null) = 'Xena Desk', 'who typed it is kept');
select xs.throws($$select public.expense_saving_add('88000000-0000-0000-0000-0000000000e1', null, 500, '  ')$$, 'a saving without a reason is refused');
select xs.throws($$select public.expense_saving_add('88000000-0000-0000-0000-0000000000e1', null, 0, 'x')$$, 'a zero saving is refused');
select xs.throws($$select public.expense_saving_add('88000000-0000-0000-0000-0000000000e1', null, -5, 'x')$$, 'a negative saving is refused');
select xs.throws($$select public.expense_saving_add(null, null, 5, 'x')$$, 'a saving needs an employee or a project');
select xs.throws($$select public.expense_saving_add('88000000-0000-0000-0000-0000000000e1', 'Kakinada', 5, 'x')$$, 'not both an employee and a project');
select xs.throws($$insert into public.expense_savings (employee_id, amount, reason) values ('88000000-0000-0000-0000-0000000000e1', 5, 'x')$$,
  'desk: cannot write to the table directly');

-- The Director sees both and can remove one
select xs.login('98000000-0000-0000-0000-0000000000a1');
select xs.ok((select count(*) from public.expense_savings) = 2, 'director: sees all savings');
select public.expense_saving_remove((select id from public.expense_savings where project_key = 'kakinada port'));
select xs.ok(xs.rows() = 1, 'director: can remove a saving');

-- An employee cannot see, add or remove savings
select xs.login('98000000-0000-0000-0000-0000000000e1');
select xs.ok((select count(*) from public.expense_savings) = 0, 'employee: sees no savings');
select xs.throws($$select public.expense_saving_add('88000000-0000-0000-0000-0000000000e1', null, 100, 'mine')$$, 'employee: cannot add a saving');
select xs.throws(format('select public.expense_saving_remove(%L)', (select s.id from public.expense_savings s limit 1)), 'employee: cannot remove a saving');
select xs.ok(xs.rows() = 1, 'employee: nothing changed');

rollback;

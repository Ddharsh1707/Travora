-- =============================================================================
-- Temporary passwords (20261204210000_temporary_passwords.sql)
--  * A password the Director / Travel Desk sets (create login, reset) is
--    temporary for that employee until they choose their own.
--  * Changing it themself (in the app or by a reset email) clears it.
--  * Self sign-ups and Google sign-ins are never temporary.
--  * Nobody can read the record through the API; each person only asks
--    about their own password.
-- Runs in a transaction that is rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
begin;

create schema tp;
grant usage on schema tp to authenticated, anon;
create function tp.ok(cond boolean, label text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function tp.throws(stmt text, label text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok - % (blocked: %)', label, sqlerrm; return; end;
  raise exception 'FAIL: % (statement succeeded)', label;
end $$;
create function tp.login(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
create function tp.logout() returns void language sql as $$
  select set_config('request.jwt.claims', '', true);
$$;
grant execute on all functions in schema tp to authenticated, anon;

-- The second sign-in step is switched off live (20261204120000); keep it off here.
update private.sign_in_settings set second_step_for_leaders = false;

insert into public.profiles (id, employee_id, full_name, email, role) values
  ('86000000-0000-0000-0000-0000000000a1', 'TPDR', 'Tara Director', 'tara@tp.example',  'admin'),
  ('86000000-0000-0000-0000-0000000000e1', 'TPEM', 'Uma Kumar',     'uma@tp.example',   'employee'),
  ('86000000-0000-0000-0000-0000000000e2', 'TPE2', 'Vijay Nair',    'vijay@tp.example', 'employee');
insert into auth.users (id, email, email_confirmed_at, encrypted_password) values
  ('96000000-0000-0000-0000-0000000000a1', 'tara@tp.example', now(),
   extensions.crypt('DirectorOwn2026', extensions.gen_salt('bf')));
update public.profiles set user_id = '96000000-0000-0000-0000-0000000000a1'
 where id = '86000000-0000-0000-0000-0000000000a1';

-- ---------------------------------------------------------------------------
-- 1. Create login: the new password is temporary
-- ---------------------------------------------------------------------------
set local role authenticated;
select tp.login('96000000-0000-0000-0000-0000000000a1');
select public.admin_create_login('86000000-0000-0000-0000-0000000000e1', 'Welcome2026Pass');
select tp.ok(not public.my_password_is_temporary(), 'the Director''s own password is not temporary');
reset role;

select tp.ok(exists (select 1 from private.temporary_passwords t join public.profiles p on p.user_id = t.user_id
                      where p.id = '86000000-0000-0000-0000-0000000000e1'
                        and t.set_by = '96000000-0000-0000-0000-0000000000a1'),
  'create login: recorded as temporary, with who set it');

set local role authenticated;
select tp.login((select user_id from public.profiles where id = '86000000-0000-0000-0000-0000000000e1'));
select tp.ok(public.my_password_is_temporary(), 'create login: the employee is asked to choose their own password');
select tp.throws($$select * from private.temporary_passwords$$, 'the record cannot be read through the API');
select tp.logout();
reset role;
set local role anon;
select tp.throws($$select public.my_password_is_temporary()$$, 'signed-out visitors cannot ask');
reset role;

-- ---------------------------------------------------------------------------
-- 2. The employee changes it themself (Supabase Auth runs without a user)
-- ---------------------------------------------------------------------------
update auth.users set encrypted_password = extensions.crypt('MyOwnPassword9', extensions.gen_salt('bf'))
 where id = (select user_id from public.profiles where id = '86000000-0000-0000-0000-0000000000e1');

set local role authenticated;
select tp.login((select user_id from public.profiles where id = '86000000-0000-0000-0000-0000000000e1'));
select tp.ok(not public.my_password_is_temporary(), 'after choosing their own password: no longer temporary');
reset role;

-- ---------------------------------------------------------------------------
-- 3. Reset password by the Director: temporary again
-- ---------------------------------------------------------------------------
set local role authenticated;
select tp.login('96000000-0000-0000-0000-0000000000a1');
select public.admin_reset_password('86000000-0000-0000-0000-0000000000e1', 'NewPassword2026');
select tp.login((select user_id from public.profiles where id = '86000000-0000-0000-0000-0000000000e1'));
select tp.ok(public.my_password_is_temporary(), 'reset password: temporary again until the employee changes it');
reset role;

-- ---------------------------------------------------------------------------
-- 4. Self sign-ups and Google sign-ins are never temporary
-- ---------------------------------------------------------------------------
select tp.logout();   -- Supabase Auth creates these without a signed-in user
insert into auth.users (id, email, email_confirmed_at, encrypted_password) values
  ('96000000-0000-0000-0000-0000000000e2', 'vijay@tp.example', now(),
   extensions.crypt('SelfChosen2026', extensions.gen_salt('bf')));
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data) values
  ('96000000-0000-0000-0000-0000000000e3', 'google@tp.example', now(),
   '{"provider": "google", "providers": ["google"]}');
select tp.ok(not exists (select 1 from private.temporary_passwords
                          where user_id in ('96000000-0000-0000-0000-0000000000e2', '96000000-0000-0000-0000-0000000000e3')),
  'self sign-up and Google sign-in: not temporary');

-- A person changing their own password while signed in is not marked either
set local role authenticated;
select tp.login('96000000-0000-0000-0000-0000000000e2');
reset role;
select tp.login('96000000-0000-0000-0000-0000000000e2');
update auth.users set encrypted_password = extensions.crypt('SelfChosen2027', extensions.gen_salt('bf'))
 where id = '96000000-0000-0000-0000-0000000000e2';
select tp.ok(not exists (select 1 from private.temporary_passwords where user_id = '96000000-0000-0000-0000-0000000000e2'),
  'changing your own password is not marked temporary');
select tp.logout();

rollback;

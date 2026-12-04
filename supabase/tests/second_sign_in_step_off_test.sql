-- Second sign-in step switched off for now (20261204120000_second_sign_in_step_off.sql).
\set ON_ERROR_STOP 1
begin;
select set_config('request.jwt.claims', '', true);
do $$ begin if (select second_step_for_leaders from private.sign_in_settings) then raise exception 'FAIL: switch still on'; end if; raise notice 'ok - second step is switched off after 20261204120000'; end $$;
rollback;

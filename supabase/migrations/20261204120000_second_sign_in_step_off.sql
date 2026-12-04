-- =============================================================================
-- Second sign-in step: switched OFF for now
--
-- What this does:
--  * Turns off the authenticator-app code for the Director and Travel Desk
--    (20261204100000_second_sign_in_step.sql). They sign in with their
--    password only and get their full access, as before.
--  * Everything else stays in place, so it can be switched back on later:
--      update private.sign_in_settings set second_step_for_leaders = true;
--    (Supabase SQL editor, or a new migration). Authenticator apps already
--    set up are kept and are simply not asked for while it is off.
--
-- Who can do what: unchanged from before 20261204100000.
-- Safe to run more than once.
-- =============================================================================

insert into private.sign_in_settings (id, second_step_for_leaders) values (true, false)
on conflict (id) do update set second_step_for_leaders = false, updated_at = now();

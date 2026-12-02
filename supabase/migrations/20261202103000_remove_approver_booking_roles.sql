-- =============================================================================
-- Remove the "Manager (approver)" and "Booking assistant" portals
--
-- The app now has three roles: Employee, Travel Desk (company_admin) and
-- Director (admin). Anyone who still holds the old `approver` or `travel_desk`
-- role becomes an Employee. They keep their login, their own requests, trips
-- and expenses; they lose the extra screens and the team-level read access
-- those roles gave. Every travel request can still be decided by the Travel
-- Desk or the Director, so nothing waits on a former manager.
--
-- The enum values stay in public.app_role (Postgres cannot drop enum values
-- safely), but the app no longer offers them. The role change is written to
-- the audit log by the existing profiles trigger.
--
-- Who can do what: Employees, Travel Desk and Director are unchanged.
-- Safe to run more than once.
-- =============================================================================

update public.profiles
   set role = 'employee'
 where role::text in ('approver', 'travel_desk');

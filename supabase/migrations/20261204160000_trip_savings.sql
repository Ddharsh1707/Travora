-- =============================================================================
-- Savings on a trip, typed by the Travel Desk next to the ticket cost
--
-- What this does:
--  * travel_records.savings_amount: how much money was saved on this booking
--    (for example against the first quote or the usual fare). Optional, never
--    negative, in the trip's own currency.
--  * travel_records.savings_reason: how the money was saved, in the Travel
--    Desk's own words (for example "Booked 3 weeks early", "Train instead of
--    flight"). Up to 500 characters. Required whenever a saving is entered.
--  * Nothing else changes. Project Intelligence reads these columns from
--    travel_records, so a saving shows there as soon as it is saved, and the
--    page refreshes on its own (travel_records is already in realtime).
--
-- Who can do what:
--  * Unchanged rules on travel_records: the Travel Desk and the Director can
--    add or edit trips (and so their savings); employees can only read their
--    own trips.
--
-- Safe to run more than once.
-- =============================================================================

alter table public.travel_records add column if not exists savings_amount numeric(12, 2);
alter table public.travel_records add column if not exists savings_reason text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'travel_records_savings_amount_check'
                   and conrelid = 'public.travel_records'::regclass) then
    alter table public.travel_records add constraint travel_records_savings_amount_check
      check (savings_amount is null or (savings_amount >= 0 and savings_amount <= 10000000));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'travel_records_savings_reason_check'
                   and conrelid = 'public.travel_records'::regclass) then
    alter table public.travel_records add constraint travel_records_savings_reason_check
      check (savings_reason is null or char_length(btrim(savings_reason)) between 1 and 500);
  end if;
  -- A saving needs its reason.
  if not exists (select 1 from pg_constraint where conname = 'travel_records_savings_reason_needed'
                   and conrelid = 'public.travel_records'::regclass) then
    alter table public.travel_records add constraint travel_records_savings_reason_needed
      check (coalesce(savings_amount, 0) = 0 or savings_reason is not null);
  end if;
end;
$$;

comment on column public.travel_records.savings_amount is 'Money saved on this booking, typed by the Travel Desk (trip currency).';
comment on column public.travel_records.savings_reason is 'How the money was saved, in the Travel Desk''s words.';

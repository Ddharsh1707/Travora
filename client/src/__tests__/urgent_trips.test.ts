import { describe, test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { canDecideRequest, indiaToday, isUrgentDate, urgentFirst, urgentSlotFor, urgentWaitingFor, daysToTrip, tripStartsIn, waitingUrgent } from "../lib/data/urgentTrips.ts";
import { ticketingAllowed } from "../lib/data/travel.ts";

// Urgent trips need the MD and a Director (20261204230000_urgent_trip_approvals.sql).
// These are the screen-side rules; supabase/tests/urgent_trips_test.sql checks the database.

const MD = "11111111-1111-4111-8111-111111111111";
const DIR = "22222222-2222-4222-8222-222222222222";
const DIR2 = "33333333-3333-4333-8333-333333333333";
const EMP = "44444444-4444-4444-8444-444444444444";

const urgent = (extra: Record<string, unknown> = {}) => ({
  status: "pending" as const, employee_id: EMP, is_urgent: true,
  urgent_md_decision: null, urgent_md_by: null, urgent_dir_decision: null, urgent_dir_by: null,
  ...extra,
});

describe("urgent by date", () => {
  test("within 7 calendar days is urgent, the 8th day is not", () => {
    assert.equal(isUrgentDate("2026-12-04", "2026-12-04"), true);
    assert.equal(isUrgentDate("2026-12-11", "2026-12-04"), true);
    assert.equal(isUrgentDate("2026-12-12", "2026-12-04"), false);
  });
  test("across a month end", () => {
    assert.equal(isUrgentDate("2027-01-02", "2026-12-28"), true);
    assert.equal(isUrgentDate("2027-01-05", "2026-12-28"), false);
  });
  test("a missing or broken date is not urgent (the form asks for the date)", () => {
    assert.equal(isUrgentDate("", "2026-12-04"), false);
    assert.equal(isUrgentDate(null, "2026-12-04"), false);
    assert.equal(isUrgentDate("04/12/2026", "2026-12-04"), false);
  });
  test("today is counted in India time", () => {
    // 20:00 UTC on 4 Dec is already 5 Dec in India
    assert.equal(indiaToday(new Date("2026-12-04T20:00:00Z")), "2026-12-05");
  });
});

describe("who approves an urgent trip", () => {
  test("with an MD set: the MD gives the MD approval, other Directors the Director approval", () => {
    assert.equal(urgentSlotFor(urgent(), { profileId: MD, isDirector: true }, MD), "md");
    assert.equal(urgentSlotFor(urgent(), { profileId: DIR, isDirector: true }, MD), "dir");
  });
  test("each approval is given once, never twice by the same person", () => {
    const r = urgent({ urgent_dir_decision: "approved", urgent_dir_by: DIR });
    assert.equal(urgentSlotFor(r, { profileId: DIR, isDirector: true }, MD), null);
    assert.equal(urgentSlotFor(r, { profileId: DIR2, isDirector: true }, MD), null);
    assert.equal(urgentSlotFor(r, { profileId: MD, isDirector: true }, MD), "md");
  });
  test("no MD set: any two different Directors", () => {
    assert.equal(urgentSlotFor(urgent(), { profileId: DIR, isDirector: true }, null), "md");
    const r = urgent({ urgent_md_decision: "approved", urgent_md_by: DIR });
    assert.equal(urgentSlotFor(r, { profileId: DIR, isDirector: true }, null), null);
    assert.equal(urgentSlotFor(r, { profileId: DIR2, isDirector: true }, null), "dir");
  });
  test("the Travel Desk and the traveller cannot approve", () => {
    assert.equal(canDecideRequest(urgent(), { profileId: DIR, isDirector: false }, MD), false);
    assert.equal(canDecideRequest(urgent({ employee_id: DIR }), { profileId: DIR, isDirector: true }, MD), false);
  });
  test("a decided request is closed", () => {
    assert.equal(canDecideRequest(urgent({ status: "rejected" }), { profileId: MD, isDirector: true }, MD), false);
  });
  test("normal requests keep the one-approval rule", () => {
    const r = { ...urgent(), is_urgent: false };
    assert.equal(canDecideRequest(r, { profileId: DIR, isDirector: true }, MD), true);
    assert.equal(canDecideRequest(r, { profileId: DIR, isDirector: false }, MD), false);
  });
});

describe("waiting and ticketing", () => {
  test("says who is still needed", () => {
    assert.deepEqual(urgentWaitingFor(urgent()), ["the MD", "a Director"]);
    assert.deepEqual(urgentWaitingFor(urgent({ urgent_md_decision: "approved" })), ["a Director"]);
    assert.deepEqual(urgentWaitingFor({ ...urgent(), is_urgent: false }), []);
  });
  test("one approval does not open ticketing", () => {
    assert.equal(ticketingAllowed({ status: "pending", md_approved_at: null }), false);
  });
  test("urgent requests come first in the waiting list", () => {
    const rows = [
      { is_urgent: false, departure_date: "2026-12-05" },
      { is_urgent: true, departure_date: "2026-12-09" },
      { is_urgent: true, departure_date: "2026-12-06" },
    ].sort(urgentFirst);
    assert.deepEqual(rows.map((r) => r.departure_date), ["2026-12-06", "2026-12-09", "2026-12-05"]);
  });
});

describe("the database enforces it", () => {
  const sql = readFileSync(new URL("../../../supabase/migrations/20261204230000_urgent_trip_approvals.sql", import.meta.url), "utf8");
  test("guard, two-approval decision and MD choice are in the migration", () => {
    assert.match(sql, /create trigger travel_requests_urgent_guard/);
    assert.match(sql, /needs both the MD and a Director/);
    assert.match(sql, /Only a Director can choose the MD/);
    assert.match(sql, /set search_path = ''/);
  });
});

describe("urgent trips on the Director dashboard", () => {
  test("days to the trip and how it reads", () => {
    assert.equal(daysToTrip("2026-12-04", "2026-12-04"), 0);
    assert.equal(daysToTrip("2027-01-02", "2026-12-28"), 5);
    assert.ok(Number.isNaN(daysToTrip("soon", "2026-12-04")));
    assert.equal(tripStartsIn("2026-12-04", "2026-12-04"), "today");
    assert.equal(tripStartsIn("2026-12-05", "2026-12-04"), "tomorrow");
    assert.equal(tripStartsIn("2026-12-10", "2026-12-04"), "in 6 days");
    assert.equal(tripStartsIn("2026-12-03", "2026-12-04"), "started yesterday");
    assert.equal(tripStartsIn("2026-12-01", "2026-12-04"), "started 3 days ago");
  });
  test("only urgent requests still waiting, soonest first", () => {
    const rows = [
      { id: "a", is_urgent: true, status: "pending" as const, departure_date: "2026-12-09" },
      { id: "b", is_urgent: false, status: "pending" as const, departure_date: "2026-12-05" },
      { id: "c", is_urgent: true, status: "approved" as const, departure_date: "2026-12-05" },
      { id: "d", is_urgent: true, status: "pending" as const, departure_date: "2026-12-06" },
    ];
    assert.deepEqual(waitingUrgent(rows).map((r) => r.id), ["d", "a"]);
  });
});

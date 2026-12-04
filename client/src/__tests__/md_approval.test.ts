import { describe, test } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { canMdDecide, mdApproved, ticketingAllowed } from "../lib/data/travel.ts";

// The MD must approve before ticketing (20261204210000_md_approval_before_ticketing.sql).
// These are the screen-side rules; supabase/tests/md_approval_test.sql checks the database.

const ME = "3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const OTHER = "4a2b3c4d-5e6f-4a7b-9c9d-0e1f2a3b4c5e";

describe("MD approval", () => {
  test("a pending request cannot be ticketed or booked", () => {
    assert.equal(ticketingAllowed({ status: "pending", md_approved_at: null, md_approval_skipped: false }), false);
  });

  test("an approved request without the MD's approval stays locked", () => {
    assert.equal(ticketingAllowed({ status: "approved", md_approved_at: null, md_approval_skipped: false }), false);
    assert.equal(ticketingAllowed({ status: "approved" }), false);
  });

  test("after the MD approves, ticketing opens", () => {
    const r = { status: "approved" as const, md_approved_at: "2026-12-04T09:00:00Z", md_approval_skipped: false };
    assert.equal(mdApproved(r), true);
    assert.equal(ticketingAllowed(r), true);
    assert.equal(ticketingAllowed({ ...r, status: "booked" }), true);
  });

  test("rejected and cancelled requests are never ticketed", () => {
    for (const status of ["rejected", "cancelled"] as const) {
      assert.equal(ticketingAllowed({ status, md_approved_at: "2026-12-04T09:00:00Z" }), false, status);
    }
  });

  test("old requests ticketed before the rule keep working", () => {
    assert.equal(ticketingAllowed({ status: "booked", md_approved_at: null, md_approval_skipped: true }), true);
  });

  test("only the MD decides, only pending requests, never their own", () => {
    const pending = { status: "pending" as const, employee_id: OTHER };
    assert.equal(canMdDecide(pending, { profileId: ME, isMd: true }), true);
    assert.equal(canMdDecide(pending, { profileId: ME, isMd: false }), false, "Travel Desk cannot decide");
    assert.equal(canMdDecide({ ...pending, employee_id: ME }, { profileId: ME, isMd: true }), false, "own request");
    assert.equal(canMdDecide({ ...pending, status: "approved" }, { profileId: ME, isMd: true }), false, "already decided");
  });

  test("the database enforces it, not only the screens", () => {
    const sql = readFileSync(new URL("../../../supabase/migrations/20261204210000_md_approval_before_ticketing.sql", import.meta.url), "utf8");
    // The MD check uses the real role, not has_role(), which lets the Travel Desk through as the Director.
    assert.match(sql, /v_role is distinct from 'admin'/);
    assert.doesNotMatch(sql, /private\.has_role\(/);
    assert.match(sql, /create trigger travel_requests_md_guard/);
    assert.match(sql, /create trigger travel_records_md_guard/);
    assert.match(sql, /Tickets can only be added once the MD has approved the request/);
  });
});

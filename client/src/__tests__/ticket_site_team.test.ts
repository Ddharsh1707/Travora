import { describe, test } from "node:test";
import assert from "node:assert";
import {
  HISTORY_UPLOAD_TYPES, groupTicketsByTrip, historyTypeLabel, needsHistoryCheck, sortChronological, ticketRequestSchema, tripActionState, tripLabel, uploaderLabel,
  type SiteTicket,
} from "../lib/data/ticketSiteTeam.ts";

const E1 = "3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const T1 = "4a2b3c4d-5e6f-4a7b-9c9d-0e1f2a3b4c5e";
const T2 = "5b3c4d5e-6f70-4b8c-ad0e-1f2a3b4c5d6f";

function ticket(over: Partial<SiteTicket>): SiteTicket {
  return {
    document_id: crypto.randomUUID(), employee_id: E1, employee_name: "Ravi Fitter", employee_code: "E01",
    document_type: "flight_ticket", original_filename: "ticket.pdf", storage_path: `${E1}/x.pdf`, mime_type: "application/pdf",
    uploaded_at: "2026-12-01T10:00:00Z", travel_request_id: T1, trip_origin: "Kakinada", trip_destination: "Chennai",
    trip_date: "2026-12-05", trip_return_date: null, trip_status: "approved",
    site_request_id: null, site_request_type: null, site_request_label: null, site_request_status: null, site_request_route: null,
    open_request_id: null, ...over,
  };
}

describe("Site team tickets", () => {
  test("one card per trip, newest first, tickets inside oldest first", () => {
    const trips = groupTicketsByTrip([
      ticket({ travel_request_id: T1, original_filename: "boarding.pdf", uploaded_at: "2026-12-02T09:00:00Z" }),
      ticket({ travel_request_id: T2, original_filename: "train.pdf", uploaded_at: "2026-11-20T09:00:00Z" }),
      ticket({ travel_request_id: T1, original_filename: "flight.pdf", uploaded_at: "2026-12-01T09:00:00Z" }),
    ]);
    assert.deepEqual(trips.map((t) => t.travel_request_id), [T1, T2]);
    assert.deepEqual(trips[0].tickets.map((d) => d.original_filename), ["flight.pdf", "boarding.pdf"]);
    assert.equal(trips[0].latest_upload, "2026-12-02T09:00:00Z");
  });

  test("Demobilize and Other are offered only when nothing is open for the employee", () => {
    assert.equal(tripActionState({ site_request_status: null, open_request_id: null }), "ready");
    assert.equal(tripActionState({ site_request_status: null, open_request_id: T2 }), "busy");
    assert.equal(tripActionState({ site_request_status: "pending", open_request_id: T2 }), "done");
    assert.equal(tripActionState({ site_request_status: "withdrawn", open_request_id: null }), "ready");
  });

  test("a request from a ticket needs the trip, a reason and a destination", () => {
    const item = { employee_id: E1, travel_request_id: T1, reason: "Scope finished" };
    assert.equal(ticketRequestSchema.safeParse({ type: "demobilization", route: "director", items: [item] }).success, true);
    assert.equal(ticketRequestSchema.safeParse({ type: "demobilization", route: "both", items: [item] }).success, false);
    assert.equal(ticketRequestSchema.safeParse({ type: "demobilization", route: "director", items: [{ ...item, travel_request_id: "x" }] }).success, false);
    assert.equal(ticketRequestSchema.safeParse({ type: "other", route: "admin_desk", items: [item] }).success, false);
    assert.equal(ticketRequestSchema.safeParse({ type: "other", label: "Leave", route: "admin_desk", items: [item] }).success, true);
    const parsed = ticketRequestSchema.parse({ type: "demobilization", route: "director", items: [item] });
    assert.equal(parsed.items[0].travel_request_id, T1, "the trip is sent to the database");
  });
});

describe("Travel History", () => {
  test("oldest first, whatever order the rows arrive in", () => {
    const rows = sortChronological([
      { id: "b", uploaded_at: "2026-12-02T00:00:00Z" },
      { id: "a", uploaded_at: "2026-01-15T00:00:00Z" },
      { id: "c", uploaded_at: "2026-12-02T00:00:00Z" },
    ]);
    assert.deepEqual(rows.map((r) => r.id), ["a", "b", "c"]);
  });

  test("shows passports and tickets by name, and who uploaded them", () => {
    assert.equal(historyTypeLabel("passport"), "Passport");
    assert.equal(historyTypeLabel("flight_ticket"), "Flight ticket");
    assert.equal(historyTypeLabel("something_new"), "Document");
    assert.ok(HISTORY_UPLOAD_TYPES.includes("passport") && HISTORY_UPLOAD_TYPES.includes("visa"));
    assert.equal(uploaderLabel("Hist Desk", "company_admin"), "Hist Desk (Travel Desk)");
    assert.equal(uploaderLabel("Dir", "admin"), "Dir (MD/Director)");
    assert.equal(uploaderLabel("Ravi", "employee"), "Ravi (Employee)");
    assert.equal(uploaderLabel(null, null), "Added by an upload or import");
    assert.equal(tripLabel("Kakinada", "Chennai"), "Kakinada → Chennai");
    assert.equal(tripLabel(null, " "), "");
  });

  test("Demobilize or Other from the site team means: check the history before booking", () => {
    assert.equal(needsHistoryCheck({ site_request_type: "demobilization", site_request_status: "pending" }), true);
    assert.equal(needsHistoryCheck({ site_request_type: "other", site_request_status: "approved" }), true);
    assert.equal(needsHistoryCheck({ site_request_type: "demobilization", site_request_status: "withdrawn" }), false);
    assert.equal(needsHistoryCheck({ site_request_type: null, site_request_status: null }), false);
    assert.equal(needsHistoryCheck(undefined), false);
  });
});

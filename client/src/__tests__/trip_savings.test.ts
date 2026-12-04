import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { travelRecordInput } from "../lib/data/travel.ts";
import { buildProjectTeamReport, groupSheetProjects, type SheetTrip } from "../lib/projectTeamReport.ts";

const base = { employee_id: "11111111-1111-4111-8111-111111111111", origin: "Hyderabad", destination: "Paradip", departure_date: "2026-12-20", amount: "6200" };

describe("Savings on a trip: checks on the Travel Desk form", () => {
  test("a saving needs a reason", () => {
    const r = travelRecordInput.safeParse({ ...base, savings_amount: "1800", savings_reason: "  " });
    assert.equal(r.success, false);
    assert.match(r.error!.issues[0].message, /how the money was saved/);
  });
  test("a saving with its reason is kept, trimmed", () => {
    const r = travelRecordInput.parse({ ...base, savings_amount: "1800", savings_reason: " Train instead of flight " });
    assert.equal(r.savings_amount, 1800);
    assert.equal(r.savings_reason, "Train instead of flight");
  });
  test("empty boxes clear the saving", () => {
    const r = travelRecordInput.parse({ ...base, savings_amount: "", savings_reason: "" });
    assert.equal(r.savings_amount, null);
    assert.equal(r.savings_reason, null);
  });
  test("left out means unchanged", () => {
    const r = travelRecordInput.parse(base);
    assert.equal(r.savings_amount, undefined);
    assert.equal(r.savings_reason, undefined);
  });
  test("negative or very long values are refused", () => {
    assert.match(travelRecordInput.safeParse({ ...base, savings_amount: "-5", savings_reason: "x" }).error!.issues[0].message, /negative/);
    assert.match(travelRecordInput.safeParse({ ...base, savings_amount: "5", savings_reason: "x".repeat(501) }).error!.issues[0].message, /500/);
  });
});

const trip = (id: string, emp: string, extra: Partial<SheetTrip>): SheetTrip => ({
  id, employee_id: emp, departure_date: "2026-12-01", return_date: null, origin: "HYD", destination: "PARADIP", booking_type: "train",
  airline_or_provider: null, booking_reference: null, status: "confirmed", project_raw: "Paradip Terminal", purpose: null,
  amount: 5000, currency: "INR", source_sheet: null, profile: { full_name: emp, employee_id: emp, department: "Civil" }, ...extra,
});

describe("Savings in Project Intelligence", () => {
  const trips = [
    trip("t1", "E1", { savings_amount: "1800", savings_reason: "Train instead of flight" }),
    trip("t2", "E1", { savings_amount: 700, savings_reason: "Booked early" }),
    trip("t3", "E2", { savings_amount: 400, savings_reason: "Group fare", status: "cancelled" }),
    trip("t4", "E2", { savings_amount: 50, savings_reason: "Promo", currency: "USD" }),
    trip("t5", "E2", {}),
  ];
  const [p] = groupSheetProjects(trips);
  test("adds up savings, leaving out cancelled trips and other currencies", () => {
    assert.equal(p.savings, 2500);
    assert.equal(p.detail.kpis.savings, 2500);
    assert.equal(p.detail.kpis.saved_bookings, 2);
  });
  test("each person gets their own savings", () => {
    const byId = Object.fromEntries(p.detail.employees.map((e) => [e.employee_id, e.savings]));
    assert.deepEqual(byId, { E1: 2500, E2: 0 });
  });
  test("each booking keeps its saving and how it was saved", () => {
    const t1 = p.detail.ledger.find((r) => r.id === "t1")!;
    assert.equal(t1.savings_amount, 1800);
    assert.equal(t1.savings_reason, "Train instead of flight");
    assert.equal(p.detail.ledger.find((r) => r.id === "t5")!.savings_amount, null);
  });
  test("the team report carries the savings", () => {
    const doc = buildProjectTeamReport(p.detail, { projectName: p.name, filters: [] });
    for (const s of doc.sections) for (const r of s.rows) assert.equal(r.length, s.columns.length, s.title);
    assert.equal(doc.sections[0].total?.[11], 2500);
    assert.ok(doc.highlights.some((h) => h.label === "Savings"));
  });
});

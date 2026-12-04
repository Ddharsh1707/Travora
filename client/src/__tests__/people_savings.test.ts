import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { prepareTripSaving, sumSavingsByPerson } from "../lib/data/tripSavings.ts";

describe("Saved on a trip: what the Travel Desk types", () => {
  test("an amount with how it was saved is kept", () => {
    assert.deepEqual(prepareTripSaving(" 1,500 ", "  Booked 3 weeks early "), { savings_amount: 1500, savings_reason: "Booked 3 weeks early" });
  });
  test("a saving needs to say how it was saved", () => {
    assert.throws(() => prepareTripSaving("1500", "  "), /how the money was saved/);
  });
  test("both boxes empty removes the saving", () => {
    assert.deepEqual(prepareTripSaving("", ""), { savings_amount: null, savings_reason: null });
  });
  test("a reason with no amount asks for the amount", () => {
    assert.throws(() => prepareTripSaving("", "Train instead of flight"), /how much was saved/);
  });
  test("wrong amounts are refused", () => {
    assert.throws(() => prepareTripSaving("-5", "x"), /negative/);
    assert.throws(() => prepareTripSaving("abc", "x"), /number/);
    assert.throws(() => prepareTripSaving("20000000", "x"), /too large/);
    assert.throws(() => prepareTripSaving("10", "x".repeat(501)), /500/);
  });
});

describe("Saved per person on Spend & history", () => {
  test("adds up each person's savings, leaving out cancelled trips and other currencies", () => {
    const m = sumSavingsByPerson([
      { employee_id: "A", savings_amount: "1500", status: "confirmed", currency: "INR" },
      { employee_id: "A", savings_amount: 700.5, status: "completed", currency: "INR" },
      { employee_id: "A", savings_amount: 400, status: "cancelled", currency: "INR" },
      { employee_id: "B", savings_amount: 50, status: "confirmed", currency: "USD" },
      { employee_id: "B", savings_amount: 0, status: "confirmed", currency: "INR" },
      { employee_id: "C", savings_amount: 300, status: "confirmed", currency: "INR" },
    ]);
    assert.deepEqual(m.get("A"), { saved: 2200.5, trips: 2 });
    assert.equal(m.get("B"), undefined);
    assert.deepEqual(m.get("C"), { saved: 300, trips: 1 });
  });
});

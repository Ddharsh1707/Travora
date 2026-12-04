import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { numbersOnly, prepareExpenseSaving, sumExpenseSavings } from "../lib/data/expenseSavings.ts";

describe("Expense saved box: numbers only", () => {
  test("letters, commas and symbols are dropped as you type", () => {
    assert.equal(numbersOnly("₹1,500abc"), "1500");
    assert.equal(numbersOnly("-250"), "250");
    assert.equal(numbersOnly("12.345"), "12.34");
    assert.equal(numbersOnly("1.2.3"), "1.23");
    assert.equal(numbersOnly(""), "");
  });
});

describe("Expense saved: what the Travel Desk types", () => {
  test("an amount with a reason is kept", () => {
    assert.deepEqual(prepareExpenseSaving(" 1500 ", "  Negotiated hotel rate "), { amount: 1500, reason: "Negotiated hotel rate" });
    assert.deepEqual(prepareExpenseSaving("99.5", "Bus instead of cab"), { amount: 99.5, reason: "Bus instead of cab" });
  });
  test("the reason is required", () => {
    assert.throws(() => prepareExpenseSaving("1500", "   "), /Say what was saved/);
  });
  test("the amount is required, must be a number and more than 0", () => {
    assert.throws(() => prepareExpenseSaving("", "x"), /how much was saved/);
    assert.throws(() => prepareExpenseSaving("1,500", "x"), /numbers only/);
    assert.throws(() => prepareExpenseSaving("abc", "x"), /numbers only/);
    assert.throws(() => prepareExpenseSaving("0", "x"), /more than 0/);
    assert.throws(() => prepareExpenseSaving("20000000", "x"), /too large/);
    assert.throws(() => prepareExpenseSaving("10", "x".repeat(501)), /500/);
  });
});

describe("Expense saved: totals", () => {
  test("adds up per employee and per project", () => {
    const s = sumExpenseSavings([
      { employee_id: "A", project_key: null, amount: 1500 },
      { employee_id: "A", project_key: null, amount: 700.5 },
      { employee_id: null, project_key: "kakinada port", amount: 3000 },
      { employee_id: null, project_key: "kakinada port", amount: 0 },
      { employee_id: "B", project_key: null, amount: 200 },
    ]);
    assert.deepEqual(s.byEmployee.get("A"), { saved: 2200.5, entries: 2 });
    assert.deepEqual(s.byEmployee.get("B"), { saved: 200, entries: 1 });
    assert.deepEqual(s.byProject.get("kakinada port"), { saved: 3000, entries: 1 });
    assert.equal(s.total, 5400.5);
  });
});

import { test } from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { approvalSteps, approvalSummary } from "../lib/approvalSteps";

// QuickSearch and the route table build icons with JSX; the runner compiles JSX to React.createElement.
(globalThis as { React?: unknown }).React = React;
const { quickSearchItems, filterQuickSearch } = await import("../components/QuickSearch");
const { travelRail } = await import("../pages/travel/routes");

const base = {
  status: "pending", created_at: "2026-12-01T10:00:00Z", decided_by_name: null, decided_at: null,
  md_approved_by_name: null, md_approved_at: null, md_approval_skipped: false,
  is_urgent: false, urgent_md_decision: null, urgent_md_name: null, urgent_md_at: null,
  urgent_dir_decision: null, urgent_dir_name: null, urgent_dir_at: null, assignment_status: null,
} as unknown as Parameters<typeof approvalSteps>[0];
const states = (r: Partial<typeof base>) => approvalSteps({ ...base, ...r } as typeof base)?.map((s) => `${s.key}:${s.state}`).join(" ");

test("normal trip: sent, MD approval, ticket", () => {
  assert.equal(states({}), "sent:done md:current ticket:upcoming");
  assert.equal(states({ status: "approved", md_approved_at: "2026-12-02T10:00:00Z" }), "sent:done md:done ticket:current");
  assert.equal(states({ status: "booked", md_approved_at: "2026-12-02T10:00:00Z" }), "sent:done md:done ticket:done");
  assert.equal(states({ status: "rejected" }), "sent:done md:rejected ticket:upcoming");
  assert.equal(states({ status: "cancelled" }), "sent:done md:skipped ticket:skipped");
});

test("urgent trip needs the MD and a Director", () => {
  assert.equal(states({ is_urgent: true }), "sent:done md:current director:current ticket:upcoming");
  assert.equal(states({ is_urgent: true, urgent_md_decision: "approved" }), "sent:done md:done director:current ticket:upcoming");
  assert.equal(states({ is_urgent: true, status: "rejected", urgent_dir_decision: "rejected" }), "sent:done md:upcoming director:rejected ticket:upcoming");
  assert.equal(states({ is_urgent: true, status: "approved", urgent_md_decision: "approved", urgent_dir_decision: "approved" }), "sent:done md:done director:done ticket:current");
});

test("assigned trips have no tracker, and the summary reads plainly", () => {
  assert.equal(approvalSteps({ ...base, assignment_status: "pending" } as typeof base), null);
  assert.equal(approvalSummary(approvalSteps(base)!), "Sent: done, MD approval: waiting, Ticket booked: not yet");
});

test("quick search lists only this person's menu pages, once each", () => {
  for (const role of ["EMPLOYEE", "COMPANY_ADMIN", "ADMIN"] as const) {
    const items = quickSearchItems(travelRail(role));
    assert.ok(items.length > 0, `${role} has pages`);
    assert.equal(new Set(items.map((i) => i.href)).size, items.length, `${role} has a repeated page`);
  }
  const emp = quickSearchItems(travelRail("EMPLOYEE")).map((i) => i.href);
  assert.ok(!emp.includes("/travel/approvals") && !emp.includes("/travel/people"), "employees never see staff pages");
});

test("quick search matches every typed word, any order or case", () => {
  const items = [
    { label: "Travel requests", href: "/a", group: "Travel" },
    { label: "Tickets", href: "/b", group: "Site team" },
  ];
  assert.deepEqual(filterQuickSearch(items, "").length, 2);
  assert.deepEqual(filterQuickSearch(items, "REQ travel").map((i) => i.href), ["/a"]);
  assert.deepEqual(filterQuickSearch(items, "team tick").map((i) => i.href), ["/b"]);
  assert.deepEqual(filterQuickSearch(items, "nothing"), []);
});

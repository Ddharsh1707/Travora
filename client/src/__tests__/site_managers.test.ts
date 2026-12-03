import { describe, test } from "node:test";
import assert from "node:assert";
import {
  assignSchema, canDecide, decideSchema, describeActivity, filterRequests, groupTeams, submitSchema,
  type DemobRequest, type SitePerson,
} from "../lib/data/siteManagers.ts";

const A = "3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const B = "4a2b3c4d-5e6f-4a7b-9c9d-0e1f2a3b4c5e";
const C = "5b3c4d5e-6f70-4b8c-ad0e-1f2a3b4c5d6f";

describe("Site managers: who decides", () => {
  test("Admin Desk requests: Travel Desk or Director; MD/Director requests: Director only", () => {
    assert.equal(canDecide("admin_desk", false), true);
    assert.equal(canDecide("admin_desk", true), true);
    assert.equal(canDecide("director", false), false);
    assert.equal(canDecide("director", true), true);
  });
});

describe("Site managers: what people type", () => {
  test("every employee needs a reason, and only the two routes exist", () => {
    assert.equal(submitSchema.safeParse({ route: "director", items: [{ employee_id: A, reason: "Scope finished" }] }).success, true);
    assert.equal(submitSchema.safeParse({ route: "director", items: [{ employee_id: A, reason: "   " }] }).success, false);
    assert.equal(submitSchema.safeParse({ route: "somewhere", items: [{ employee_id: A, reason: "Scope finished" }] }).success, false);
    assert.equal(submitSchema.safeParse({ route: "admin_desk", items: [] }).success, false);
    assert.equal(submitSchema.safeParse({ route: "admin_desk", items: [{ employee_id: "not-an-id", reason: "Scope finished" }] }).success, false);
  });
  test("a site manager is never on their own team", () => {
    assert.equal(assignSchema.safeParse({ siteManagerId: A, employeeIds: [B, C] }).success, true);
    assert.equal(assignSchema.safeParse({ siteManagerId: A, employeeIds: [A, B] }).success, false);
    assert.equal(assignSchema.safeParse({ siteManagerId: A, employeeIds: [] }).success, false);
  });
  test("rejecting and asking for more information need a note; approving does not", () => {
    assert.equal(decideSchema.safeParse({ decision: "approved", note: "" }).success, true);
    assert.equal(decideSchema.safeParse({ decision: "rejected", note: " " }).success, false);
    assert.equal(decideSchema.safeParse({ decision: "rejected", note: "Needed next phase" }).success, true);
    assert.equal(decideSchema.safeParse({ decision: "more_info", note: "" }).success, false);
    assert.equal(decideSchema.safeParse({ decision: "removed", note: "x" }).success, false);
  });
});

const person = (id: string, name: string, extra: Partial<SitePerson> = {}): SitePerson => ({
  id, employee_code: name.slice(0, 3).toUpperCase(), full_name: name, department: null, designation: null,
  has_login: true, is_site_manager: false, site_manager_id: null, site_manager_name: null, assigned_at: null,
  team_size: 0, open_request_status: null, ...extra,
});

describe("Site managers: teams", () => {
  test("each site manager is listed with their team, even an empty one", () => {
    const teams = groupTeams([
      person(A, "Suresh", { is_site_manager: true }),
      person(B, "Arun", { site_manager_id: A }),
      person(C, "Zara", { is_site_manager: true }),
    ]);
    assert.deepEqual(teams.map((t) => [t.manager.full_name, t.members.map((m) => m.full_name)]), [["Suresh", ["Arun"]], ["Zara", []]]);
  });
});

const req = (over: Partial<DemobRequest>): DemobRequest => ({
  id: A, employee_id: B, employee_name: "Arun Fitter", employee_code: "SE01", site_manager_id: A, site_manager_name: "Suresh",
  route: "admin_desk", reason: "Piping finished", status: "pending", submitted_by_name: "Suresh", submitted_at: "2026-12-03T05:00:00Z",
  info_request: null, info_reply: null, decided_by_name: null, decided_by_role: null, decided_at: null, decision_note: null,
  updated_at: "2026-12-03T05:00:00Z", ...over,
});

describe("Site managers: request filters", () => {
  const rows = [
    req({ id: "1" }),
    req({ id: "2", route: "director", status: "more_info", employee_name: "Bala Welder" }),
    req({ id: "3", route: "director", status: "approved", employee_name: "Chitra" }),
  ];
  test("open means waiting or needing more information", () => {
    assert.deepEqual(filterRequests(rows, { status: "open" }).map((r) => r.id), ["1", "2"]);
  });
  test("route and search narrow the list", () => {
    assert.deepEqual(filterRequests(rows, { route: "director" }).map((r) => r.id), ["2", "3"]);
    assert.deepEqual(filterRequests(rows, { q: "bala" }).map((r) => r.id), ["2"]);
    assert.deepEqual(filterRequests(rows, { q: "piping", status: "approved" }).map((r) => r.id), ["3"]);
  });
});

describe("Site managers: history", () => {
  test("each step reads as a short line", () => {
    assert.equal(describeActivity({ id: 1, action: "request_submitted", actor_name: "Suresh", site_manager_id: A, site_manager_name: "Suresh",
      employee_name: "Arun", request_id: B, route: "director", note: null, created_at: "" }), "Demobilization requested · Arun (MD/Director)");
    assert.equal(describeActivity({ id: 2, action: "site_manager_added", actor_name: "Desk", site_manager_id: A, site_manager_name: "Suresh",
      employee_name: null, request_id: null, route: null, note: null, created_at: "" }), "Made a site manager · Suresh");
  });
});

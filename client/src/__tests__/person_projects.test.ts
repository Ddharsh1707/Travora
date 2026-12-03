import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { membersOf, type ProjectMember } from "../lib/data/personProjects.ts";

const root = path.resolve(process.cwd());
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");
const member = (id: string, project_id: string, project_name: string): ProjectMember => ({
  id, full_name: `Person ${id}`, employee_id: `E${id}`, department: null, designation: null, active: true, project_id, project_name,
});

describe("People under a project", () => {
  const all = [member("1", "p1", "Paradip Terminal"), member("2", "p2", "Kakinada Jetty"), member("3", "p3", "PARADIP-terminal")];
  test("matched by the project key the project pages use (capitals, spaces and dashes ignored)", () => {
    assert.deepEqual(membersOf(all, { key: "paradip terminal" }).map((m) => m.id), ["1", "3"]);
    assert.deepEqual(membersOf(all, { name: "Kakinada  Jetty" }).map((m) => m.id), ["2"]);
  });
  test("a saved project page also matches by id", () => {
    assert.deepEqual(membersOf(all, { id: "p2" }).map((m) => m.id), ["2"]);
  });
  test("nothing for a blank project", () => {
    assert.deepEqual(membersOf(all, { name: "" }), []);
  });
});

describe("Setting a project on Manage & logins", () => {
  test("the table has a Project column between Manager and Role, typed in a plain box with no drop-down", () => {
    const src = read("client/src/pages/travel/PeopleManager.tsx");
    assert.match(src, /<th>Manager<\/th><th>Project<\/th><th>Role<\/th>/);
    assert.match(src, /<ProjectCell/);
    assert.ok(!src.includes("project-options") && !src.includes("<datalist id=\"project"), "plain type box, no drop-down list");
    assert.match(src, /autoComplete="off"/);
    assert.match(src, /setPersonProject\(person\.id, next\)/);
  });
  test("the Add / Edit form no longer has a project box", () => {
    const src = read("client/src/pages/travel/PeopleManager.tsx");
    const dialog = src.slice(src.indexOf("function PersonDialog"));
    assert.ok(!dialog.includes("project-options"));
    assert.ok(!dialog.includes("saveProject"));
    assert.ok(!src.includes("Project: {projectOf"), "no Project line under the department");
  });
  test("the people show under the project in Project Intelligence and on its page", () => {
    assert.match(read("client/src/pages/travel/BiProjects.tsx"), /People on this project:/);
    assert.match(read("client/src/pages/travel/BiProjectDetail.tsx"), /<ProjectPeople members=\{team\} \/>/);
  });
  test("the database finds or creates the project; only the Travel Desk and the Director may", () => {
    const sql = read("supabase/migrations/20261203240000_person_project.sql");
    assert.match(sql, /v_role not in \('admin', 'company_admin'\)/);
    assert.match(sql, /insert into public\.projects \(name, kind, status\) values \(v_name, 'project', 'active'\)/);
    assert.match(sql, /private\.alias_key\(v_name\)/);
  });
});

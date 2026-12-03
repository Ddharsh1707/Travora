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
  test("the employee form has a typeable project box with suggestions, saved after the employee", () => {
    const src = read("client/src/pages/travel/PeopleManager.tsx");
    assert.match(src, /list="project-options"/);
    assert.match(src, /await saveProject\(person\.id\)/);
    assert.match(src, /await saveProject\(id\)/);
    assert.match(src, /Project: \{projectOf\.get\(p\.id\)\}/);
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

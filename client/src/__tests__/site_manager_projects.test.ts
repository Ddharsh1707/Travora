import { describe, test } from "node:test";
import assert from "node:assert";
import { parseSiteManagerProjects, projectDetail } from "../lib/data/siteManagerProjects.ts";

describe("Site manager projects on the home page", () => {
  test("keeps every project, in the order the database sends them", () => {
    const r = parseSiteManagerProjects({
      name: "Ravi Site",
      projects: [
        { name: "Paradip Terminal", is_mine: true, records: 2, team: 3 },
        { name: "Kakinada Jetty", is_mine: false, records: 0, team: 1 },
        { name: "Vizag Tank Farm", is_mine: false, records: 4, team: 0 },
      ],
    });
    assert.equal(r.name, "Ravi Site");
    assert.deepEqual(r.projects.map((p) => p.name), ["Paradip Terminal", "Kakinada Jetty", "Vizag Tank Farm"]);
  });

  test("drops blanks and repeats, tidies spaces, and falls back to the signed-in name", () => {
    const r = parseSiteManagerProjects({
      name: null,
      projects: [{ name: "  Paradip   Terminal " }, { name: "paradip terminal", team: 2 }, { name: "   " }, { team: 1 }, "junk"],
    }, "Meena Site");
    assert.equal(r.name, "Meena Site");
    assert.equal(r.projects.length, 1);
    assert.deepEqual(r.projects[0], { name: "Paradip Terminal", is_mine: false, records: 0, team: 0 });
  });

  test("nothing back means no projects, never a crash", () => {
    assert.deepEqual(parseSiteManagerProjects(null, "Ravi"), { name: "Ravi", projects: [] });
    assert.deepEqual(parseSiteManagerProjects({ projects: "x" }), { name: "", projects: [] });
  });

  test("says in plain words how each project is linked", () => {
    assert.equal(projectDetail({ name: "A", is_mine: true, records: 1, team: 3 }), "Your project · 3 on your team · 1 trip or claim");
    assert.equal(projectDetail({ name: "B", is_mine: false, records: 2, team: 0 }), "2 trips or claims");
    assert.equal(projectDetail({ name: "C", is_mine: false, records: 0, team: 0 }), "");
  });
});

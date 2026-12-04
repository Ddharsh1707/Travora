import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), "utf8");

describe("Site managers send their own trip requests", () => {
  test("the site dashboard has the same New travel request button and form as the employee portal", () => {
    const site = read("client/src/pages/travel/SiteTeam.tsx");
    const mine = read("client/src/pages/travel/MyRequests.tsx");
    assert.match(site, /New travel request/);
    assert.match(site, /<NewTripRequestDialog profileId=\{profileId\}/);
    assert.match(mine, /<NewTripRequestDialog profileId=\{profileId\}/);
  });

  test("every site manager page gets the signed-in person's profile", () => {
    const routes = read("client/src/pages/travel/routes.tsx");
    const siteTeams = routes.match(/<SiteTeam [^>]*>/g) ?? [];
    assert.equal(siteTeams.length, 4);
    for (const tag of siteTeams) assert.match(tag, /profileId=\{profileId\}/);
  });

  test("the shared form sends the person's own trip with the urgent warning", () => {
    const form = read("client/src/pages/travel/NewTripRequestDialog.tsx");
    assert.match(form, /createMyRequest\(profileId/);
    assert.match(form, /isUrgentDate\(form\.departure_date\)/);
    assert.match(form, /Send request/);
  });
});

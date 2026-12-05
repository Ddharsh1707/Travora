import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { formatInr, isOutOfPolicy, missingPolicy, policyFlagText, policyReasonMissing } from "../lib/data/travelPolicy.ts";

const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), "utf8");

describe("travel policy words and rules", () => {
  test("each flag has a plain-English line", () => {
    assert.match(policyFlagText("short_notice", 7), /less than 7 days' notice/);
    assert.match(policyFlagText("short_notice"), /5 days for train or bus, 7 days for a flight or hotel/);
    assert.equal(policyFlagText("flight_not_allowed"), "A flight is not part of this traveller's entitlement");
  });
  test("a request is out of policy only when the stored check found something", () => {
    assert.equal(isOutOfPolicy({ policy_flags: ["short_notice"] }), true);
    assert.equal(isOutOfPolicy({ policy_flags: [] }), false);
    assert.equal(isOutOfPolicy({ policy_flags: null }), false, "requests sent before the check are not flagged");
    assert.equal(isOutOfPolicy({}), false);
  });
  test("an out-of-policy trip needs a reason; a trip within the policy does not", () => {
    assert.equal(policyReasonMissing(["flight_not_allowed"], "  "), true);
    assert.equal(policyReasonMissing(["flight_not_allowed"], "Client meeting"), false);
    assert.equal(policyReasonMissing([], ""), false);
    assert.equal(policyReasonMissing(null, ""), false);
  });
  test("a site deployed before the database change shows no policy box", () => {
    assert.equal(missingPolicy({ code: "PGRST202" }), true);
    assert.equal(missingPolicy({ message: "Could not find the function public.travel_policy_preview" }), true);
    assert.equal(missingPolicy({ code: "42501", message: "Not allowed" }), false);
  });
  test("money is shown in rupees, Indian style", () => {
    assert.equal(formatInr(2500), "₹2,500");
    assert.equal(formatInr(150000), "₹1,50,000");
    assert.equal(formatInr(null), "");
  });
});

describe("travel policy on the screens", () => {
  test("the request form shows the policy and asks for a reason when outside it", () => {
    const src = read("client/src/pages/travel/NewTripRequestDialog.tsx");
    assert.match(src, /<PolicyBox preview=\{policy\}/);
    assert.match(src, /Why do you need this trip outside the travel policy\? \(required\)/);
    assert.match(src, /policyReasonMissing\(policy\?\.flags, form\.policy_reason\)/);
  });
  test("request cards show the flag and the reason", () => {
    for (const f of ["RequestsDesk.tsx", "MyRequests.tsx"]) {
      const src = read(`client/src/pages/travel/${f}`);
      assert.match(src, /<PolicyBadge r=\{r\} \/>/, f);
      assert.match(src, /<PolicyNotice r=\{r\} \/>/, f);
    }
    assert.match(read("client/src/pages/travel/CeoDashboard.tsx"), /<PolicyBadge r=\{r\} \/>/);
  });
  test("the database holds the policy values from Rev 02 (Tables 6, 8, 9)", () => {
    const sql = read("supabase/migrations/20261205140000_travel_policy.sql");
    assert.match(sql, /'functional_head', 'Functional Heads',\s+2::smallint, true,\s+'Economy flight \/ 1st AC train',\s+5000, 4000, 3000, 150, 1500, 1000, 1000, 50, 750, 30/);
    assert.match(sql, /'managerial',\s+'Managerial Functions', 3::smallint, false, '2nd AC train \/ AC bus',\s+4000, 2500, 2000, 100, 1000, 750, 750, 40, 500, 20/);
    assert.match(sql, /'executive',\s+'Executive Level',\s+4::smallint, false, '3rd AC train \/ AC bus',\s+2500, 1500, 1000, null, 700, 500, 500, 30, 300, 20/);
    assert.match(sql, /notice_days_flight\s+smallint not null default 7/);
    assert.match(sql, /notice_days_other\s+smallint not null default 5/);
  });
});

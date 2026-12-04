import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { MAX_PEOPLE_PER_ASSIGNMENT, assignmentLabel, cleanGuests, lettersOnlyPlace, prepareAssignment } from "../lib/data/assignedTrips.ts";

const root = path.resolve(process.cwd());
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const trip = { origin: "Hyderabad", destination: "Paradip", departure_date: "2026-12-20", purpose: "Shutdown support", travel_type: "train" as const };

describe("Assigning a trip: checks before it is sent", () => {
  test("one trip, several people, each id once", () => {
    const out = prepareAssignment([A, B, A], trip);
    assert.deepEqual(out.p_employees, [A, B]);
    assert.equal(out.p_trip.destination, "Paradip");
    assert.equal(out.p_trip.estimated_cost, null);
  });
  test("someone has to be chosen, and not too many at once", () => {
    assert.throws(() => prepareAssignment([], trip), /Choose at least one employee/);
    const many = Array.from({ length: MAX_PEOPLE_PER_ASSIGNMENT + 1 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    assert.throws(() => prepareAssignment(many, trip), /at most 200/);
  });
  test("the trip is checked like an employee's own request", () => {
    assert.throws(() => prepareAssignment([A], { ...trip, purpose: "" }), /purpose/);
    assert.throws(() => prepareAssignment([A], { ...trip, return_date: "2026-12-10" }), /Return date is before/);
  });
  test("a cab is sent with its details; details are dropped when no cab is needed", () => {
    const withCab = prepareAssignment([A], { ...trip, cab_required: true, cab_details: " Airport to site, 7 am " });
    assert.equal(withCab.p_trip.cab_required, true);
    assert.equal(withCab.p_trip.cab_details, "Airport to site, 7 am");
    const noCab = prepareAssignment([A], { ...trip, cab_required: false, cab_details: "Airport to site" });
    assert.equal(noCab.p_trip.cab_required, false);
    assert.equal(noCab.p_trip.cab_details, null);
    assert.throws(() => prepareAssignment([A], { ...trip, cab_required: true, cab_details: "x".repeat(501) }), /under 500/);
  });
  test("hotel details are dropped when no hotel is needed", () => {
    const out = prepareAssignment([A], { ...trip, hotel_required: false, hotel_city: "Paradip" });
    assert.equal(out.p_trip.hotel_city, null);
  });
});

describe("One-time travellers (people not in the employee list)", () => {
  test("names are tidied, repeats dropped, phone kept when given", () => {
    assert.deepEqual(cleanGuests([{ name: "  Ramesh   Gupta " , phone: "+91 98480 11111" }, { name: "ramesh gupta" }, { name: "Lakshmi Rao", phone: "" }]), [
      { name: "Ramesh Gupta", phone: "+91 98480 11111" },
      { name: "Lakshmi Rao" },
    ]);
  });
  test("a name that is too short or a bad phone is refused", () => {
    assert.throws(() => cleanGuests([{ name: "R" }]), /full name/);
    assert.throws(() => cleanGuests([{ name: "Kiran", phone: "call me" }]), /valid phone/);
  });
  test("a trip can go to one-time travellers only, and they count towards the limit", () => {
    const out = prepareAssignment([], trip, [{ name: "Ramesh Gupta" }]);
    assert.deepEqual(out.p_employees, []);
    assert.deepEqual(out.p_trip.guests, [{ name: "Ramesh Gupta" }]);
    assert.equal("guests" in prepareAssignment([A], trip).p_trip, false);
    const many = Array.from({ length: MAX_PEOPLE_PER_ASSIGNMENT }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    assert.throws(() => prepareAssignment(many, trip, [{ name: "One More" }]), /at most 200/);
  });
  test("a name typed but not added still counts when the trip is assigned", () => {
    const src = read("client/src/pages/travel/AssignTripDialog.tsx");
    assert.match(src, /const allGuests = typedName \? \[\.\.\.guests, \{ name: guestName, phone: guestPhone \}\] : guests;/);
    assert.match(src, /disabled=\{saving \|\| travellers === 0\}/);
  });
  test("an old database says what to do instead of a vague error", () => {
    assert.match(read("client/src/lib/data/assignedTrips.ts"), /throw new Error\(OLD_DATABASE\)/);
  });
  test("the database makes them temporary workers with no login, not asked to accept", () => {
    const sql = read("supabase/migrations/20261203220000_one_time_travellers.sql");
    assert.match(sql, /'temporary_worker', 'verified', 'manual'/);
    assert.match(sql, /case when v_has_login then 'awaiting' else 'not_asked' end/);
    assert.match(sql, /p\.workforce_type <> 'permanent_employee'/);
    assert.equal(assignmentLabel("not_asked"), "One-time traveller");
  });
});

describe("A cab on the employee's own request", () => {
  test("the request form offers it under the hotel, and sends it with the request", async () => {
    const { travelRequestInput } = await import("../lib/data/travel.ts");
    const withCab = travelRequestInput.parse({ ...trip, cab_required: true, cab_details: " Airport to site, 7 am " });
    assert.equal(withCab.cab_required, true);
    assert.equal(withCab.cab_details, "Airport to site, 7 am");
    const noCab = travelRequestInput.parse({ ...trip, cab_details: "Airport to site" });
    assert.equal(noCab.cab_required, false);
    assert.equal(noCab.cab_details, null);
    const src = read("client/src/pages/travel/NewTripRequestDialog.tsx");
    assert.match(src, /I need a cab/);
    assert.ok(src.indexOf("I need a hotel") < src.indexOf("I need a cab"), "the cab comes after the hotel");
  });
});

describe("Assigned trip words", () => {
  test("each state has a plain label", () => {
    assert.equal(assignmentLabel("awaiting"), "Waiting for the employee");
    assert.equal(assignmentLabel("accepted"), "Accepted by the employee");
    assert.equal(assignmentLabel("declined"), "Declined by the employee");
    assert.equal(assignmentLabel(null), "");
  });
});

describe("Assigned trips in the database", () => {
  const sql = read("supabase/migrations/20261203190000_assigned_trips.sql");
  test("only the Travel Desk or the Director can assign, and never to themselves", () => {
    assert.match(sql, /v_role not in \('admin', 'company_admin'\)/);
    assert.match(sql, /You cannot assign a trip to yourself/);
    assert.match(sql, /private\.can_manage_person\(v_emp\)/);
  });
  test("an employee answers only their own trip, and a decline needs a reason", () => {
    assert.match(sql, /v_req\.employee_id <> v_me/);
    assert.match(sql, /Please tell the Travel Desk why you are declining/);
  });
  test("nobody writes the assignment columns directly", () => {
    assert.match(sql, /create trigger travel_requests_assignment_guard/);
  });
  test("the employee is asked, the reviewers are told", () => {
    for (const kind of ["trip_assigned", "trip_accepted", "trip_declined"]) assert.ok(sql.includes(`'${kind}'`), kind);
  });
  test("the screens offer it", () => {
    assert.match(read("client/src/pages/travel/RequestsDesk.tsx"), /Assign a trip/);
    assert.match(read("client/src/pages/travel/MyRequests.tsx"), /respondToTrip/);
  });
});

describe("Assigning a trip: From and To take letters only", () => {
  test("digits and symbols are dropped as they are typed", () => {
    assert.equal(lettersOnlyPlace("Hyderabad123"), "Hyderabad");
    assert.equal(lettersOnlyPlace("New Delhi"), "New Delhi");
    assert.equal(lettersOnlyPlace("Chennai Central (MAS)"), "Chennai Central (MAS)");
    assert.equal(lettersOnlyPlace("St. Thomas Mount-1#"), "St. Thomas Mount-");
    assert.equal(lettersOnlyPlace("4567"), "");
  });
  test("a place with numbers is refused before it is sent", () => {
    assert.throws(() => prepareAssignment([A], { ...trip, origin: "Hyd 9" }), /From can only have letters/);
    assert.throws(() => prepareAssignment([A], { ...trip, destination: "Paradip2" }), /To can only have letters/);
  });
});

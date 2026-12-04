import { z } from "zod";
import { getSupabase } from "../supabase";
import { friendlyError, travelRequestInput, type TravelRequestInput } from "./travel";

/**
 * Trips the Travel Desk or the Director assign to employees
 * (20261203190000_assigned_trips.sql). Each person gets their own request,
 * already approved, and accepts or declines it from My travel requests.
 */

export const MAX_PEOPLE_PER_ASSIGNMENT = 200;

export const OLD_DATABASE =
  "One-time travellers can't be saved yet: the database needs its latest update. Run supabase db push (migration 20261203220000_one_time_travellers.sql), then try again.";

const peopleInput = z
  .array(z.string().uuid())
  .max(MAX_PEOPLE_PER_ASSIGNMENT, `Choose at most ${MAX_PEOPLE_PER_ASSIGNMENT} people at a time`)
  .transform((ids) => Array.from(new Set(ids)));

/**
 * Someone who is not in the employee list and travels once (a visitor, a
 * consultant). The database makes them a temporary worker with no login
 * (20261203220000_one_time_travellers.sql).
 */
export type OneTimeTraveller = { name: string; phone?: string };

const guestInput = z.object({
  name: z
    .string()
    .transform((v) => v.trim().replace(/\s+/g, " "))
    .pipe(z.string().min(2, "Type the full name of each one-time traveller").max(120, "That name is too long")),
  phone: z.string().trim().regex(/^[0-9+() -]{6,20}$/, "Enter a valid phone number").optional().or(z.literal("")).transform((v) => (v ? v : undefined)),
});

/** Cleans one-time travellers and drops repeated names (case does not matter). */
export function cleanGuests(guests: OneTimeTraveller[]): OneTimeTraveller[] {
  const seen = new Set<string>();
  const out: OneTimeTraveller[] = [];
  for (const g of guests) {
    const parsed = guestInput.safeParse(g);
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Check the one-time travellers.");
    const key = parsed.data.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(parsed.data.phone ? { name: parsed.data.name, phone: parsed.data.phone } : { name: parsed.data.name });
  }
  return out;
}

const replyInput = (accept: boolean) =>
  z
    .string()
    .trim()
    .max(1000, "Keep your note under 1,000 characters")
    .refine((v) => accept || v.length >= 3, "Please tell the Travel Desk why you are declining");

/** A cab with a short note of where and when (20261203210000_assign_trip_cab.sql). */
const cabInput = z
  .object({
    cab_required: z.boolean().default(false),
    cab_details: z.string().trim().max(500, "Keep the cab details under 500 characters").optional(),
  })
  .transform((c) => ({ cab_required: c.cab_required, cab_details: c.cab_required && c.cab_details ? c.cab_details : null }));

export type AssignedTripInput = TravelRequestInput & { cab_required?: boolean; cab_details?: string };

/** Checks the people and the trip. Returns what assign_trip() is sent, or throws a readable error. */
/** From / To on an assigned trip: letters only (any language), with spaces and the . - ' ( ) found in place names. No digits. */
const PLACE_NOT_ALLOWED = new RegExp("[^\\p{L}\\p{M} .'()-]", "gu");
export function lettersOnlyPlace(value: string): string {
  return value.replace(PLACE_NOT_ALLOWED, "");
}

export function prepareAssignment(employeeIds: string[], trip: AssignedTripInput, guests: OneTimeTraveller[] = []): { p_employees: string[]; p_trip: Record<string, unknown> } {
  const people = peopleInput.safeParse(employeeIds);
  if (!people.success) throw new Error(people.error.issues[0]?.message ?? "Choose at least one employee");
  const oneTime = cleanGuests(guests);
  if (people.data.length + oneTime.length === 0) throw new Error("Choose at least one employee, or type the name of a one-time traveller");
  if (people.data.length + oneTime.length > MAX_PEOPLE_PER_ASSIGNMENT) throw new Error(`Choose at most ${MAX_PEOPLE_PER_ASSIGNMENT} people at a time`);
  if (lettersOnlyPlace(trip.origin ?? "") !== (trip.origin ?? "")) throw new Error("From can only have letters, not numbers.");
  if (lettersOnlyPlace(trip.destination ?? "") !== (trip.destination ?? "")) throw new Error("To can only have letters, not numbers.");
  const parsed = travelRequestInput.safeParse(trip);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Some trip details are not valid.");
  const cab = cabInput.safeParse({ cab_required: trip.cab_required ?? false, cab_details: trip.cab_details });
  if (!cab.success) throw new Error(cab.error.issues[0]?.message ?? "Please check the cab details.");
  const t = parsed.data;
  return {
    p_employees: people.data,
    p_trip: { ...t, estimated_cost: t.estimated_cost ?? null, ...cab.data, ...(oneTime.length ? { guests: oneTime } : {}) },
  };
}

export async function assignTrip(employeeIds: string[], trip: AssignedTripInput, guests: OneTimeTraveller[] = []): Promise<number> {
  const args = prepareAssignment(employeeIds, trip, guests);
  const { data, error } = await getSupabase().rpc("assign_trip", args);
  if (error) {
    // The database from before 20261203220000 does not know one-time travellers yet.
    if (args.p_employees.length === 0 && /Choose at least one employee/.test(error.message ?? "")) throw new Error(OLD_DATABASE);
    throw friendlyError(error, "Could not assign the trip. Has the latest SQL been run in Supabase?");
  }
  return Number(data ?? 0);
}

export async function respondToTrip(requestId: string, accept: boolean, reply?: string): Promise<void> {
  const note = replyInput(accept).safeParse(reply ?? "");
  if (!note.success) throw new Error(note.error.issues[0]?.message ?? "Please check your note.");
  const { error } = await getSupabase().rpc("respond_to_trip", { p_request: requestId, p_accept: accept, p_reply: note.data || null });
  if (error) throw friendlyError(error, accept ? "Could not accept the trip." : "Could not decline the trip.");
}

/** Words for the assignment state, for badges and lists. */
export function assignmentLabel(status: string | null | undefined): string {
  if (status === "awaiting") return "Waiting for the employee";
  if (status === "accepted") return "Accepted by the employee";
  if (status === "declined") return "Declined by the employee";
  if (status === "not_asked") return "One-time traveller";
  return "";
}

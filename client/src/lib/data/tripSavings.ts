import { z } from "zod";
import { getSupabase } from "../supabase";
import { friendlyError } from "./travel";

/**
 * Money saved on a trip, typed by the Travel Desk on Employees → Spend &
 * history, with how it was saved. Stored on the trip itself
 * (travel_records.savings_amount / savings_reason, 20261204160000_trip_savings.sql).
 * Row Level Security decides who can see or change it: the Travel Desk and the
 * Director can change it; an employee can only read their own.
 */

export type TripSaving = { savings_amount: number | null; savings_reason: string | null };
export type PersonSavings = { saved: number; trips: number };

const MAX_AMOUNT = 10_000_000;

const savingInput = z
  .object({
    amount: z.string().trim(),
    reason: z.string().trim().max(500, "Keep how it was saved under 500 characters"),
  })
  .transform((v, ctx) => {
    if (v.amount === "") {
      if (v.reason) ctx.addIssue({ code: "custom", message: "Enter how much was saved", path: ["amount"] });
      return { savings_amount: null, savings_reason: null } as TripSaving;
    }
    const n = Number(v.amount.replace(/,/g, ""));
    if (!Number.isFinite(n)) ctx.addIssue({ code: "custom", message: "Saved amount must be a number", path: ["amount"] });
    else if (n < 0) ctx.addIssue({ code: "custom", message: "Saved amount cannot be negative", path: ["amount"] });
    else if (n > MAX_AMOUNT) ctx.addIssue({ code: "custom", message: "Saved amount looks too large", path: ["amount"] });
    else if (n > 0 && !v.reason) ctx.addIssue({ code: "custom", message: "Tell us how the money was saved", path: ["reason"] });
    return { savings_amount: Math.round(n * 100) / 100, savings_reason: v.reason || null } as TripSaving;
  });

/** Checks the two boxes and returns what is stored. Both empty means "no saving". */
export function prepareTripSaving(amount: string, reason: string): TripSaving {
  const parsed = savingInput.safeParse({ amount, reason });
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Please check the saving.");
  return parsed.data;
}

export async function saveTripSaving(tripId: string, amount: string, reason: string): Promise<TripSaving> {
  const row = prepareTripSaving(amount, reason);
  const { data, error } = await getSupabase().from("travel_records").update(row).eq("id", tripId).select("id");
  if (error) throw friendlyError(error, "Could not save the saving. Has the latest database update been run?");
  if (!data || data.length === 0) throw new Error("You don't have permission to change this trip.");
  return row;
}

/** True when the database does not have the savings columns yet. */
function notInDatabaseYet(error: { code?: string; message?: string } | null): boolean {
  return !!error && error.code === "42703" && /savings_/.test(error.message ?? "");
}

/** The saving on each of these trips. Null when the database has no savings yet. */
export async function getTripSavings(tripIds: string[]): Promise<Map<string, TripSaving> | null> {
  const out = new Map<string, TripSaving>();
  const ids = Array.from(new Set(tripIds.filter(Boolean)));
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await getSupabase().from("travel_records").select("id, savings_amount, savings_reason").in("id", ids.slice(i, i + 200));
    if (notInDatabaseYet(error)) return null;
    if (error) throw friendlyError(error, "Could not load the savings.");
    for (const r of (data ?? []) as { id: string; savings_amount: number | string | null; savings_reason: string | null }[]) {
      out.set(r.id, { savings_amount: r.savings_amount == null ? null : Number(r.savings_amount), savings_reason: r.savings_reason });
    }
  }
  return out;
}

type SavedRow = { employee_id: string; savings_amount: number | string | null; status: string; currency: string };

/** Adds up savings per person. Cancelled trips and other currencies are left out, like spend. */
export function sumSavingsByPerson(rows: SavedRow[], currency = "INR"): Map<string, PersonSavings> {
  const out = new Map<string, PersonSavings>();
  for (const r of rows) {
    const n = Number(r.savings_amount ?? 0);
    if (!(n > 0) || r.status === "cancelled" || r.currency !== currency) continue;
    const p = out.get(r.employee_id) ?? { saved: 0, trips: 0 };
    p.saved = Math.round((p.saved + n) * 100) / 100;
    p.trips += 1;
    out.set(r.employee_id, p);
  }
  return out;
}

/** Savings for each of these people. Null when the database has no savings yet. */
export async function getSavingsByPerson(employeeIds: string[]): Promise<Map<string, PersonSavings> | null> {
  const ids = Array.from(new Set(employeeIds.filter(Boolean)));
  const rows: SavedRow[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await getSupabase().from("travel_records").select("employee_id, savings_amount, status, currency")
      .in("employee_id", ids.slice(i, i + 200)).gt("savings_amount", 0).limit(5000);
    if (notInDatabaseYet(error)) return null;
    if (error) throw friendlyError(error, "Could not load the savings.");
    rows.push(...((data ?? []) as SavedRow[]));
  }
  return sumSavingsByPerson(rows);
}

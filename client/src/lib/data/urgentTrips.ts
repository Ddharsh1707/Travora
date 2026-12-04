import { z } from "zod";
import { getSupabase } from "../supabase";
import { canMdDecide, friendlyError, type TravelRequest } from "./travel";

/**
 * Urgent trips (20261204230000_urgent_trip_approvals.sql).
 *
 * A request an employee or site manager sends for a trip that starts within
 * 7 days goes straight to the MD and the Directors, and needs both the MD and
 * a Director (a different person) to approve. Either can reject with a reason.
 * The database decides who counts as which and enforces all of it; these
 * helpers only decide what the screens show.
 */

export const URGENT_DAYS = 7;

type Urgent = Pick<TravelRequest,
  "status" | "employee_id" | "is_urgent"
  | "urgent_md_decision" | "urgent_md_by" | "urgent_dir_decision" | "urgent_dir_by">;

/** Today in India as YYYY-MM-DD (the database uses India time too). */
export function indiaToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Whole days from `from` to `to` (both YYYY-MM-DD). */
function daysBetween(from: string, to: string): number {
  const a = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10));
  const b = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** True when a trip on `departure` would be urgent if sent on `today`. No date means not known yet. */
export function isUrgentDate(departure: string | null | undefined, today: string = indiaToday()): boolean {
  if (!departure || !isoDate.safeParse(departure).success || !isoDate.safeParse(today).success) return false;
  return daysBetween(today, departure) <= URGENT_DAYS;
}

/** Which of the two approvals the signed-in Director would give: "md", "dir", or null if none is open to them. */
export function urgentSlotFor(r: Urgent, me: { profileId: string; isDirector: boolean }, mdProfileId: string | null): "md" | "dir" | null {
  if (!r.is_urgent || !me.isDirector || r.status !== "pending" || r.employee_id === me.profileId) return null;
  if (r.urgent_md_by === me.profileId || r.urgent_dir_by === me.profileId) return null;
  const md = mdProfileId && mdProfileId !== r.employee_id ? mdProfileId : null;
  const slot = md ? (md === me.profileId ? "md" : "dir") : (r.urgent_md_decision ? "dir" : "md");
  if (slot === "md" && r.urgent_md_decision) return null;
  if (slot === "dir" && r.urgent_dir_decision) return null;
  return slot;
}

/** Can the signed-in person approve or reject this request now? Urgent and normal requests alike. */
export function canDecideRequest(r: Urgent, me: { profileId: string; isDirector: boolean }, mdProfileId: string | null): boolean {
  if (r.is_urgent) return urgentSlotFor(r, me, mdProfileId) !== null;
  return canMdDecide(r, { profileId: me.profileId, isMd: me.isDirector });
}

/** Who still has to approve an urgent request, in words. Empty when nobody. */
export function urgentWaitingFor(r: Urgent): string[] {
  if (!r.is_urgent || r.status !== "pending") return [];
  const out: string[] = [];
  if (!r.urgent_md_decision) out.push("the MD");
  if (!r.urgent_dir_decision) out.push("a Director");
  return out;
}

/** Urgent requests first, then by travel date (for the waiting list). */
export function urgentFirst<T extends Pick<TravelRequest, "is_urgent" | "departure_date">>(a: T, b: T): number {
  if (!!a.is_urgent !== !!b.is_urgent) return a.is_urgent ? -1 : 1;
  return a.departure_date.localeCompare(b.departure_date);
}

export type CompanyMd = { md_profile_id: string | null; md_name: string | null; directors: Array<{ id: string; full_name: string }> };

/** The MD and the Director logins that could be the MD. Directors and the Travel Desk only. */
export async function getCompanyMd(): Promise<CompanyMd> {
  const { data, error } = await getSupabase().rpc("company_md_info");
  if (error) throw friendlyError(error, "Could not load who the MD is.");
  const d = (data ?? {}) as Partial<CompanyMd>;
  return { md_profile_id: d.md_profile_id ?? null, md_name: d.md_name ?? null, directors: d.directors ?? [] };
}

/** A Director marks which Director login is the MD (null clears it). */
export async function setCompanyMd(profileId: string | null): Promise<CompanyMd> {
  const parsed = z.string().uuid("Choose a Director").nullable().safeParse(profileId);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Choose a Director");
  const { error } = await getSupabase().rpc("set_company_md", { p_profile: parsed.data });
  if (error) throw friendlyError(error, "Could not save the MD.");
  return getCompanyMd();
}

/** Days from `today` (India) until the trip starts: 0 is today, 1 tomorrow. Negative once it has passed. */
export function daysToTrip(departure: string, today: string = indiaToday()): number {
  if (!isoDate.safeParse(departure).success || !isoDate.safeParse(today).success) return Number.NaN;
  return daysBetween(today, departure);
}

/** "today", "tomorrow", "in 3 days", or "started 2 days ago". */
export function tripStartsIn(departure: string, today: string = indiaToday()): string {
  const d = daysToTrip(departure, today);
  if (Number.isNaN(d)) return "";
  if (d === 0) return "today";
  if (d === 1) return "tomorrow";
  if (d > 1) return `in ${d} days`;
  return d === -1 ? "started yesterday" : `started ${-d} days ago`;
}

/** Urgent requests still waiting for a decision, soonest trip first (the Director dashboard alert). */
export function waitingUrgent<T extends Pick<TravelRequest, "is_urgent" | "status" | "departure_date">>(rows: T[]): T[] {
  return rows.filter((r) => r.is_urgent && r.status === "pending").sort((a, b) => a.departure_date.localeCompare(b.departure_date));
}

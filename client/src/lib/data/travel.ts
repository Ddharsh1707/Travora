import { z } from "zod";
import { getSupabase } from "../supabase";
import { applyFilterOps, buildRecordFilterOps, sanitizeTerm, type BookingType, type TravelFilters } from "./travelQuery";

/**
 * Supabase data access for employees, travel requests and travel records.
 * Every call runs as the signed-in user; Row Level Security decides which rows
 * come back. Inputs are validated here only to give clear error messages.
 */

export type TravelRecord = {
  id: string;
  employee_id: string;
  employee_code: string;
  employee_name: string;
  department: string | null;
  request_id: string | null;
  booking_reference: string | null;
  origin: string | null;
  destination: string;
  departure_date: string;
  return_date: string | null;
  airline_or_provider: string | null;
  ticket_number: string | null;
  amount: number | null;
  currency: string;
  booking_type: BookingType;
  status: "confirmed" | "cancelled" | "completed";
  source: string;
  created_at: string;
  /** Typed by the Travel Desk: money saved on this booking, and how. */
  savings_amount?: number | null;
  savings_reason?: string | null;
};

export type EmployeeSummary = {
  employee_id: string;
  employee_code: string;
  employee_name: string;
  department: string | null;
  designation: string | null;
  active: boolean;
  total_trips: number;
  total_spend: number;
  last_trip_date: string | null;
  next_trip_date: string | null;
  upcoming_trips: number;
};

export type RequestStatus = "pending" | "approved" | "rejected" | "cancelled" | "booked" | "completed";

export type TravelRequest = {
  id: string;
  employee_id: string;
  origin: string;
  destination: string;
  departure_date: string;
  return_date: string | null;
  purpose: string;
  travel_type: BookingType;
  estimated_cost: number | null;
  currency: string;
  status: RequestStatus;
  approver_id: string | null;
  created_at: string;
  project_name?: string | null;
  preferred_time?: TimeOfDay | null;
  return_preferred_time?: TimeOfDay | null;
  hotel_required?: boolean;
  hotel_city?: string | null;
  hotel_check_in?: string | null;
  hotel_check_out?: string | null;
  contact_phone?: string | null;
  notes?: string | null;
  decided_by_name?: string | null;
  decided_by_role?: "CEO" | "Admin" | "Manager" | null;
  decided_at?: string | null;
  decision_comment?: string | null;
  // Trips the Travel Desk or Director assigned (lib/data/assignedTrips.ts)
  assigned_by?: string | null;
  assigned_by_name?: string | null;
  assignment_group?: string | null;
  assignment_status?: "awaiting" | "accepted" | "declined" | "not_asked" | null;
  assignment_reply?: string | null;
  assignment_replied_at?: string | null;
  cab_required?: boolean;
  cab_details?: string | null;
  // The MD's approval (20261204220000_md_approval_before_ticketing.sql)
  md_approved_by?: string | null;
  md_approved_by_name?: string | null;
  md_approved_at?: string | null;
  md_approval_skipped?: boolean;
  // Travel policy check (20261205140000_travel_policy.sql); null flags = sent before the check existed
  policy_band?: string | null;
  policy_flags?: string[] | null;
  policy_reason?: string | null;
  policy_checked_at?: string | null;
  // Urgent trips: the MD and a Director both approve (20261204230000_urgent_trip_approvals.sql)
  is_urgent?: boolean;
  urgent_since?: string | null;
  urgent_md_decision?: "approved" | "rejected" | null;
  urgent_md_by?: string | null;
  urgent_md_name?: string | null;
  urgent_md_at?: string | null;
  urgent_md_comment?: string | null;
  urgent_dir_decision?: "approved" | "rejected" | null;
  urgent_dir_by?: string | null;
  urgent_dir_name?: string | null;
  urgent_dir_at?: string | null;
  urgent_dir_comment?: string | null;
  employee?: { full_name: string; employee_id: string; department: string | null; role?: string | null } | null;
  approver?: { full_name: string } | null;
};

export const TIMES_OF_DAY = [
  { key: "any", label: "Any time" },
  { key: "early_morning", label: "Early morning (before 8 am)" },
  { key: "morning", label: "Morning (8 am to 12 pm)" },
  { key: "afternoon", label: "Afternoon (12 to 5 pm)" },
  { key: "evening", label: "Evening (5 to 9 pm)" },
  { key: "night", label: "Night (after 9 pm)" },
] as const;
export type TimeOfDay = (typeof TIMES_OF_DAY)[number]["key"];
export const TIME_LABEL: Record<string, string> = Object.fromEntries(TIMES_OF_DAY.map((t) => [t.key, t.label]));

/** Turns database errors into messages that are safe to show. */
export function friendlyError(error: { code?: string; message?: string } | null | undefined, fallback = "Something went wrong. Please try again."): Error {
  if (!error) return new Error(fallback);
  switch (error.code) {
    case "42501":
      return new Error("You don't have permission to do that.");
    case "23505":
      return new Error("This looks like a duplicate of an existing record.");
    case "23514":
    case "22023":
    case "22001":
      // Messages from our own checks are written for users; constraint names are not.
      return new Error(error.message && !/constraint|violates/i.test(error.message) ? error.message : "Some details are not valid. Please check the form.");
    case "P0002":
      return new Error("That record could not be found.");
    default:
      return new Error(fallback);
  }
}

// ---------------------------------------------------------------------------
// Employees
// ---------------------------------------------------------------------------

export async function listEmployees(opts: { q?: string; department?: string; status?: "current" | "past" | ""; limit?: number; offset?: number } = {}) {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);
  let query = getSupabase()
    .from("employee_travel_summary")
    .select("*", { count: "exact" })
    .order("employee_name", { ascending: true })
    .range(offset, offset + limit - 1);
  const term = sanitizeTerm(opts.q);
  if (term) query = query.or(`employee_name.ilike.*${term}*,employee_code.ilike.*${term}*`);
  const dept = sanitizeTerm(opts.department);
  if (dept) query = query.ilike("department", `%${dept}%`);
  if (opts.status === "current") query = query.eq("active", true);
  if (opts.status === "past") query = query.eq("active", false);
  const { data, error, count } = await query;
  if (error) throw friendlyError(error, "Could not load employees.");
  return { rows: (data ?? []) as EmployeeSummary[], count: count ?? (data?.length ?? 0) };
}

export async function getEmployeeSummary(employeeId: string): Promise<EmployeeSummary | null> {
  const { data, error } = await getSupabase().from("employee_travel_summary").select("*").eq("employee_id", employeeId).maybeSingle();
  if (error) throw friendlyError(error, "Could not load this employee.");
  return (data as EmployeeSummary) ?? null;
}

export async function listDepartments(): Promise<string[]> {
  const { data, error } = await getSupabase().from("profiles").select("department").not("department", "is", null).limit(1000);
  if (error) return [];
  return Array.from(new Set((data ?? []).map((r: { department: string }) => r.department))).sort();
}

// ---------------------------------------------------------------------------
// Travel records
// ---------------------------------------------------------------------------

export async function searchTravelRecords(filters: TravelFilters, opts: { limit?: number; offset?: number; ascending?: boolean } = {}) {
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
  const offset = Math.max(opts.offset ?? 0, 0);
  const base = getSupabase()
    .from("travel_records_search")
    .select("*", { count: "exact" })
    .order("departure_date", { ascending: opts.ascending ?? false })
    .range(offset, offset + limit - 1);
  const { data, error, count } = await applyFilterOps(base, buildRecordFilterOps(filters));
  if (error) throw friendlyError(error, "Could not search travel records.");
  return { rows: (data ?? []) as TravelRecord[], count: count ?? (data?.length ?? 0) };
}

export async function getEmployeeHistory(employeeId: string): Promise<TravelRecord[]> {
  const { rows } = await searchTravelRecords({ employeeId }, { limit: 500, ascending: true });
  return rows;
}

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().transform((v) => (v ? v : null));

export const travelRecordInput = z
  .object({
    employee_id: z.string().uuid("Choose an employee"),
    request_id: z.string().uuid().optional().nullable(),
    // A hotel stay or a cab has a place, not a route.
    origin: z.string().trim().max(120).optional().nullable().transform((v) => (v ? v : null)),
    destination: z.string().trim().min(1, "To is required").max(120),
    departure_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a travel date"),
    return_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")).transform((v) => (v ? v : null)),
    airline_or_provider: optionalText(120),
    booking_reference: optionalText(64),
    ticket_number: optionalText(64),
    amount: z.coerce.number().min(0, "Amount cannot be negative").max(10_000_000).optional(),
    currency: z.string().regex(/^[A-Z]{3}$/).default("INR"),
    booking_type: z.enum(["flight", "train", "bus", "cab", "hotel", "multi_modal", "other"]).default("flight"),
    status: z.enum(["confirmed", "cancelled", "completed", "no_show", "reissued", "refunded"]).default("confirmed"),
    // Savings: left out (undefined) means "do not change"; empty means "no saving".
    savings_amount: z.preprocess((v) => (v === "" ? null : v),
      z.coerce.number({ message: "Savings must be a number" }).min(0, "Savings cannot be negative").max(10_000_000, "Savings look too large").nullable()).optional(),
    savings_reason: z.string().trim().max(500, "Keep how it was saved under 500 characters").nullable().optional()
      .transform((v) => (v === undefined ? undefined : v ? v : null)),
    // The project named on the request, when a request is booked.
    project_raw: z.string().trim().max(200).optional().transform((v) => (v ? v : undefined)),
  })
  .refine((v) => !v.savings_amount || !!v.savings_reason, { message: "Tell us how the money was saved", path: ["savings_reason"] })
  .refine((v) => v.origin || v.booking_type === "hotel" || v.booking_type === "cab" || v.booking_type === "other", { message: "From is required", path: ["origin"] })
  .refine((v) => !v.return_date || v.return_date >= v.departure_date, { message: "Return date is before the travel date", path: ["return_date"] });

export type TravelRecordInput = z.input<typeof travelRecordInput>;

function firstIssue(err: z.ZodError): Error {
  return new Error(err.issues[0]?.message ?? "Some details are not valid.");
}

export async function createTravelRecord(input: TravelRecordInput): Promise<void> {
  const parsed = travelRecordInput.safeParse(input);
  if (!parsed.success) throw firstIssue(parsed.error);
  // No saving typed: leave the columns out, so a new trip saves even before the savings update reaches the database.
  const { savings_amount, savings_reason, ...rest } = parsed.data;
  const row = savings_amount == null && savings_reason == null ? rest : { ...rest, savings_amount, savings_reason };
  const { error } = await getSupabase().from("travel_records").insert({ ...row, source: "manual" });
  if (error) throw friendlyError(error, "Could not save the trip.");
}

/** The saving on one trip, for the edit form (the trip lists do not carry it). */
export async function getTripSavings(id: string): Promise<{ savings_amount: number | null; savings_reason: string | null }> {
  const { data, error } = await getSupabase().from("travel_records").select("savings_amount, savings_reason").eq("id", id).maybeSingle();
  if (error) throw friendlyError(error, "Could not load the savings for this trip.");
  const row = (data ?? {}) as { savings_amount?: number | string | null; savings_reason?: string | null };
  return { savings_amount: row.savings_amount == null ? null : Number(row.savings_amount), savings_reason: row.savings_reason ?? null };
}

export async function updateTravelRecord(id: string, input: TravelRecordInput): Promise<void> {
  const parsed = travelRecordInput.safeParse(input);
  if (!parsed.success) throw firstIssue(parsed.error);
  const { error } = await getSupabase().from("travel_records").update(parsed.data).eq("id", id);
  if (error) throw friendlyError(error, "Could not update the trip.");
}

// ---------------------------------------------------------------------------
// Travel requests and approvals
// ---------------------------------------------------------------------------

const REQUEST_SELECT =
  "*, employee:profiles!travel_requests_employee_id_fkey(full_name, employee_id, department, role), approver:profiles!travel_requests_approver_id_fkey(full_name)";

export const travelRequestInput = z
  .object({
    origin: z.string().trim().min(1, "From is required").max(120),
    destination: z.string().trim().min(1, "To is required").max(120),
    departure_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a travel date"),
    return_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")).transform((v) => (v ? v : null)),
    purpose: z.string().trim().min(3, "Tell us the purpose of the trip").max(2000),
    travel_type: z.enum(["flight", "train", "bus", "cab", "hotel", "multi_modal", "other"]).default("flight"),
    estimated_cost: z.coerce.number().min(0).max(10_000_000).optional(),
    project_name: optionalText(200),
    preferred_time: z.enum(["any", "early_morning", "morning", "afternoon", "evening", "night"]).optional().or(z.literal("")).transform((v) => (v ? v : null)),
    return_preferred_time: z.enum(["any", "early_morning", "morning", "afternoon", "evening", "night"]).optional().or(z.literal("")).transform((v) => (v ? v : null)),
    hotel_required: z.boolean().default(false),
    hotel_city: optionalText(120),
    hotel_check_in: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")).transform((v) => (v ? v : null)),
    hotel_check_out: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")).transform((v) => (v ? v : null)),
    contact_phone: z.string().trim().regex(/^[0-9+() -]{6,20}$/, "Enter a valid phone number").optional().or(z.literal("")).transform((v) => (v ? v : null)),
    notes: optionalText(2000),
    // A cab, with a short note of where and when (20261203210000_assign_trip_cab.sql)
    cab_required: z.boolean().default(false),
    cab_details: z.string().trim().max(500, "Keep the cab details under 500 characters").optional().transform((v) => (v ? v : null)),
    // Why the trip is outside the travel policy (20261205140000_travel_policy.sql)
    policy_reason: z.string().trim().max(1000, "Keep the reason under 1000 characters").optional().transform((v) => (v ? v : null)),
  })
  .refine((v) => !v.return_date || v.return_date >= v.departure_date, { message: "Return date is before the travel date", path: ["return_date"] })
  .refine((v) => !v.hotel_check_in || !v.hotel_check_out || v.hotel_check_out >= v.hotel_check_in, { message: "Hotel check-out is before check-in", path: ["hotel_check_out"] })
  .transform((v) => (v.hotel_required ? v : { ...v, hotel_city: null, hotel_check_in: null, hotel_check_out: null }))
  .transform((v) => (v.cab_required ? v : { ...v, cab_details: null }));

export type TravelRequestInput = z.input<typeof travelRequestInput>;

export async function listMyRequests(myProfileId: string): Promise<TravelRequest[]> {
  const { data, error } = await getSupabase()
    .from("travel_requests")
    .select(REQUEST_SELECT)
    .eq("employee_id", myProfileId)
    .order("departure_date", { ascending: false })
    .limit(200);
  if (error) throw friendlyError(error, "Could not load your requests.");
  return (data ?? []) as TravelRequest[];
}

export async function createMyRequest(myProfileId: string, input: TravelRequestInput): Promise<void> {
  const parsed = travelRequestInput.safeParse(input);
  if (!parsed.success) throw firstIssue(parsed.error);
  // employee_id is checked by RLS; status and approver are set by the database.
  const { error } = await getSupabase().from("travel_requests").insert({ ...parsed.data, employee_id: myProfileId });
  if (error) throw friendlyError(error, "Could not submit the request.");
}

export async function cancelMyRequest(id: string): Promise<void> {
  const { error } = await getSupabase().from("travel_requests").update({ status: "cancelled" }).eq("id", id);
  if (error) throw friendlyError(error, "Could not cancel the request.");
}

export async function listPendingApprovals(myProfileId: string): Promise<TravelRequest[]> {
  const { data, error } = await getSupabase()
    .from("travel_requests")
    .select(REQUEST_SELECT)
    .eq("status", "pending")
    .neq("employee_id", myProfileId)
    .order("departure_date", { ascending: true })
    .limit(200);
  if (error) throw friendlyError(error, "Could not load approvals.");
  return (data ?? []) as TravelRequest[];
}

/** Every request the Director or the Travel Desk can see, newest first. RLS limits the rows. */
export async function listAllRequests(opts: { status?: RequestStatus | "all"; employeeId?: string; limit?: number } = {}): Promise<TravelRequest[]> {
  let q = getSupabase().from("travel_requests").select(REQUEST_SELECT).order("created_at", { ascending: false }).limit(Math.min(opts.limit ?? 300, 500));
  if (opts.status && opts.status !== "all") q = q.eq("status", opts.status);
  if (opts.employeeId) q = q.eq("employee_id", opts.employeeId);
  const { data, error } = await q;
  if (error) throw friendlyError(error, "Could not load travel requests. Has the latest SQL been run in Supabase?");
  return (data ?? []) as TravelRequest[];
}

export async function decideRequest(id: string, decision: "approved" | "rejected", comments?: string): Promise<void> {
  const note = comments?.trim().slice(0, 2000) || null;
  const { error } = await getSupabase().rpc("decide_travel_request", { p_request_id: id, p_decision: decision, p_comments: note });
  if (error) throw friendlyError(error, "Could not record the decision.");
}

export async function recordReportGenerated(report: "employee_travel_history" | "travel_search" | "travel_report" | "upload_report" | "project_intelligence" | "project_detail" | "employee_intelligence" | "financial_intelligence" | "management_summary" | "period_report" | "project_report" | "employee_report" | "travel_report_bi" | "financial_report" | "data_completeness", employeeId?: string): Promise<void> {
  await getSupabase().rpc("record_report_generated", { p_report: report, p_employee: employeeId ?? null });
}

/**
 * Only the MD (Director) approves a request. Until then nothing can be ticketed
 * or booked; the database enforces the same rule.
 */
export function mdApproved(r: Pick<TravelRequest, "md_approved_at" | "md_approval_skipped">): boolean {
  return !!r.md_approved_at || !!r.md_approval_skipped;
}

/** True when the Travel Desk may add a ticket or record a booking for the request. */
export function ticketingAllowed(r: Pick<TravelRequest, "status" | "md_approved_at" | "md_approval_skipped">): boolean {
  return (r.status === "approved" || r.status === "booked") && mdApproved(r);
}

/** Only the MD decides, and never their own request. */
export function canMdDecide(r: Pick<TravelRequest, "status" | "employee_id">, me: { profileId: string; isMd: boolean }): boolean {
  return me.isMd && r.status === "pending" && r.employee_id !== me.profileId;
}

/** The database stores who decided as "CEO" / "Admin"; the screens call them Director / Travel Desk. */
export function decidedByLabel(role: string | null | undefined): string {
  if (role === "CEO") return "Director";
  if (role === "Admin") return "Travel Desk";
  return role ?? "";
}

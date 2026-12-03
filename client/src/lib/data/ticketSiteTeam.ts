import { z } from "zod";
import { getSupabase } from "../supabase";
import { friendlyError } from "./travel";
import { DOCUMENT_BUCKET, uploadDocument, type DocumentType } from "./documents";
import type { DemobRoute, DemobStatus, RequestType } from "./siteManagers";

/**
 * Tickets that reach the site manager, and the Travel History
 * (20261203230000_ticket_site_team_travel_history.sql).
 *
 * When the Travel Desk attaches a ticket to an approved request, the
 * employee's site manager is told and sees it on their Site team portal, where
 * they can send a Demobilize or Other request from it. The Travel Desk and the
 * MD/Director then see the employee's Travel History (every earlier upload,
 * oldest first) before booking. The database decides who sees what; the checks
 * here only give clear messages.
 */

/** Every document type a Travel History can hold, with the words shown for it. */
export const HISTORY_TYPE_LABELS: Record<string, string> = {
  flight_ticket: "Flight ticket",
  train_ticket: "Train ticket",
  bus_ticket: "Bus ticket",
  boarding_pass: "Boarding pass",
  hotel_voucher: "Hotel voucher",
  passport: "Passport",
  visa: "Visa",
  invoice: "Invoice",
  bulk_booking: "Group booking",
  other: "Other",
};

/** Types the Travel Desk can add from the Travel History, in the order shown. */
export const HISTORY_UPLOAD_TYPES = ["passport", "visa", "flight_ticket", "train_ticket", "bus_ticket", "boarding_pass", "hotel_voucher", "invoice", "other"] as const;
export type HistoryUploadType = (typeof HISTORY_UPLOAD_TYPES)[number];

export function historyTypeLabel(type: string | null | undefined): string {
  return (type && HISTORY_TYPE_LABELS[type]) || "Document";
}

/** Who uploaded a file, as the app names the roles. */
export function uploaderLabel(name: string | null | undefined, role: string | null | undefined): string {
  if (!name) return "Added by an upload or import";
  const r = role === "admin" ? "MD/Director"
    : role === "company_admin" ? "Travel Desk"
    : role === "site_manager" ? "Site manager"
    : role ? "Employee" : "";
  return r ? `${name} (${r})` : name;
}

export function tripLabel(origin: string | null | undefined, destination: string | null | undefined): string {
  const parts = [origin, destination].map((v) => (v ?? "").trim()).filter(Boolean);
  return parts.join(" → ");
}

// ---------------------------------------------------------------------------
// Travel History (Travel Desk and MD/Director)
// ---------------------------------------------------------------------------

export type HistoryEntry = {
  id: string;
  document_type: string;
  original_filename: string;
  storage_path: string;
  mime_type: string;
  size_bytes: number | null;
  uploaded_at: string;
  uploaded_by_name: string | null;
  uploaded_by_role: string | null;
  travel_request_id: string | null;
  trip_origin: string | null;
  trip_destination: string | null;
  trip_date: string | null;
};

const uuid = z.string().uuid("Choose an employee.");

/** Oldest first, whatever order the rows came in (ties: by id, as the database does). */
export function sortChronological<T extends { uploaded_at: string; id: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.uploaded_at.localeCompare(b.uploaded_at) || a.id.localeCompare(b.id));
}

export async function getTravelHistory(employeeId: string): Promise<HistoryEntry[]> {
  const id = uuid.parse(employeeId);
  const { data, error } = await getSupabase().rpc("employee_travel_history", { p_employee: id });
  if (error) throw friendlyError(error, "Could not load the travel history. Has the latest SQL been run in Supabase?");
  return sortChronological((data ?? []) as HistoryEntry[]);
}

/** Adds a passport, visa or ticket to the employee's folder. Earlier files are never replaced. */
export async function addHistoryDocument(employeeId: string, file: File, type: HistoryUploadType): Promise<void> {
  const id = uuid.parse(employeeId);
  if (!HISTORY_UPLOAD_TYPES.includes(type)) throw new Error("Choose the type of document.");
  // passport and visa are new values of the same document_type list (20261203230000).
  await uploadDocument(id, file, type as DocumentType);
}

// ---------------------------------------------------------------------------
// Travel Desk and MD/Director: site status of approved requests
// ---------------------------------------------------------------------------

export type TicketSiteStatus = {
  travel_request_id: string;
  site_manager_id: string | null;
  site_manager_name: string | null;
  site_request_id: string | null;
  site_request_type: RequestType | null;
  site_request_label: string | null;
  site_request_status: DemobStatus | null;
  site_request_route: DemobRoute | null;
  site_request_submitted_at: string | null;
};

export async function getTicketSiteStatus(requestIds: string[]): Promise<Record<string, TicketSiteStatus>> {
  const ids = z.array(uuid).max(1000).parse(requestIds);
  if (!ids.length) return {};
  const { data, error } = await getSupabase().rpc("ticket_site_status", { p_requests: ids });
  if (error) throw friendlyError(error, "Could not load the site team status.");
  const out: Record<string, TicketSiteStatus> = {};
  for (const row of (data ?? []) as TicketSiteStatus[]) out[row.travel_request_id] = row;
  return out;
}

/** A Demobilize or Other action from the site team means: check the travel history before booking. */
export function needsHistoryCheck(s: Pick<TicketSiteStatus, "site_request_type" | "site_request_status"> | null | undefined): boolean {
  return !!s?.site_request_type && s.site_request_status !== "withdrawn" && s.site_request_status !== "rejected";
}

// ---------------------------------------------------------------------------
// Site manager: tickets for their team
// ---------------------------------------------------------------------------

export type SiteTicket = {
  document_id: string;
  employee_id: string;
  employee_name: string;
  employee_code: string | null;
  document_type: string;
  original_filename: string;
  storage_path: string;
  mime_type: string;
  uploaded_at: string;
  travel_request_id: string;
  trip_origin: string | null;
  trip_destination: string | null;
  trip_date: string | null;
  trip_return_date: string | null;
  trip_status: string;
  site_request_id: string | null;
  site_request_type: RequestType | null;
  site_request_label: string | null;
  site_request_status: DemobStatus | null;
  site_request_route: DemobRoute | null;
  open_request_id: string | null;
};

export type SiteTrip = {
  travel_request_id: string;
  employee_id: string;
  employee_name: string;
  employee_code: string | null;
  trip_origin: string | null;
  trip_destination: string | null;
  trip_date: string | null;
  trip_return_date: string | null;
  latest_upload: string;
  tickets: SiteTicket[];
  site_request_type: RequestType | null;
  site_request_label: string | null;
  site_request_status: DemobStatus | null;
  site_request_route: DemobRoute | null;
  open_request_id: string | null;
};

/** One card per trip, newest ticket first; the tickets inside a trip oldest first. */
export function groupTicketsByTrip(rows: SiteTicket[]): SiteTrip[] {
  const map = new Map<string, SiteTrip>();
  for (const t of rows) {
    let trip = map.get(t.travel_request_id);
    if (!trip) {
      trip = {
        travel_request_id: t.travel_request_id, employee_id: t.employee_id, employee_name: t.employee_name, employee_code: t.employee_code,
        trip_origin: t.trip_origin, trip_destination: t.trip_destination, trip_date: t.trip_date, trip_return_date: t.trip_return_date,
        latest_upload: t.uploaded_at, tickets: [],
        site_request_type: t.site_request_type, site_request_label: t.site_request_label, site_request_status: t.site_request_status,
        site_request_route: t.site_request_route, open_request_id: t.open_request_id,
      };
      map.set(t.travel_request_id, trip);
    }
    trip.tickets.push(t);
    if (t.uploaded_at > trip.latest_upload) trip.latest_upload = t.uploaded_at;
  }
  const trips = Array.from(map.values());
  for (const trip of trips) trip.tickets.sort((a, b) => a.uploaded_at.localeCompare(b.uploaded_at));
  return trips.sort((a, b) => b.latest_upload.localeCompare(a.latest_upload));
}

/** What the site manager can do with a trip now. */
export function tripActionState(trip: Pick<SiteTrip, "site_request_status" | "open_request_id">): "done" | "busy" | "ready" {
  if (trip.site_request_status && trip.site_request_status !== "withdrawn") return "done";
  if (trip.open_request_id) return "busy";
  return "ready";
}

export async function listSiteTeamTickets(): Promise<SiteTicket[]> {
  const { data, error } = await getSupabase().rpc("site_team_tickets");
  if (error) throw friendlyError(error, "Could not load the tickets for your team. Has the latest SQL been run in Supabase?");
  return (data ?? []) as SiteTicket[];
}

export const ticketRequestSchema = z.object({
  type: z.enum(["demobilization", "other"], { message: "Choose the type of request." }),
  label: z.string().trim().max(120, "Please keep the request type under 120 characters.").optional(),
  route: z.enum(["director", "admin_desk"], { message: "Choose where to send it: MD/Director or Travel Desk." }),
  items: z.array(z.object({
    employee_id: uuid,
    travel_request_id: uuid,
    reason: z.string().trim().min(5, "Please give a reason (at least 5 characters) for each employee.").max(2000, "Please keep each reason under 2,000 characters."),
  })).min(1, "Choose at least one employee.").max(200, "Send at most 200 requests at a time."),
})
  .refine((v) => v.type !== "other" || (v.label ?? "").length >= 2, { message: "Type what the request is about.", path: ["label"] });

/** A Demobilize or Other request sent from a ticket; it remembers the trip it came from. */
export async function submitTicketSiteRequest(
  type: RequestType, label: string, items: Array<{ employee_id: string; reason: string }>, route: "director" | "admin_desk", travelRequestId: string,
): Promise<number> {
  const parsed = ticketRequestSchema.safeParse({ type, label, route, items: items.map((i) => ({ ...i, travel_request_id: travelRequestId })) });
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Please check the request.");
  const input = parsed.data;
  const { data, error } = await getSupabase().rpc("site_request_submit", {
    p_type: input.type,
    p_label: input.type === "other" ? input.label : null,
    p_items: input.items,
    p_route: input.route,
  });
  if (error) throw friendlyError(error, "Could not send the request. Has the latest SQL been run in Supabase?");
  return Number(data) || 0;
}

/**
 * A short-lived link to a file (60 seconds). With `downloadAs` the browser
 * saves the file under that name instead of showing it.
 */
export async function getFileLink(storagePath: string, downloadAs?: string): Promise<string> {
  const { data, error } = await getSupabase().storage
    .from(DOCUMENT_BUCKET)
    .createSignedUrl(storagePath, 60, downloadAs ? { download: downloadAs } : undefined);
  if (error || !data?.signedUrl) throw new Error("The file could not be opened. You may not have access to it.");
  return data.signedUrl;
}

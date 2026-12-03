import { z } from "zod";
import { getSupabase } from "../supabase";
import { friendlyError } from "./travel";

/**
 * Site managers (20261203060000_site_managers.sql).
 *
 * The Travel Desk and the Director put employees on a site manager's team. A
 * site manager sees only their own team and sends demobilization requests,
 * each with a reason, to either the Admin Desk (Travel Desk) or the MD/Director.
 * A request is only a request: nobody is switched off by it. Every check is
 * done again in the database; the checks here only give clear messages.
 *
 * Since 20261203140100 "Site manager" is also a role with its own portal.
 * Since 20261203180000 a demobilization goes to the team the site manager
 * picks (MD/Director or Travel Desk); an "Other" request goes to both.
 */

export type DemobRoute = "admin_desk" | "director" | "both";
export type RequestType = "demobilization" | "other";
export type DemobStatus = "pending" | "more_info" | "approved" | "rejected" | "withdrawn";
export type DemobDecision = "approved" | "rejected" | "more_info";

export const ROUTE_LABEL: Record<DemobRoute, string> = {
  admin_desk: "Travel Desk",
  director: "MD/Director",
  both: "Travel Desk and MD/Director",
};

export const REQUEST_TYPE_LABEL: Record<RequestType, string> = {
  demobilization: "Demobilization",
  other: "Other",
};

export const STATUS_LABEL: Record<DemobStatus, string> = {
  pending: "Waiting for review",
  more_info: "More information needed",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

/** Tone for the shared status-badge classes. */
export const STATUS_TONE: Record<DemobStatus, string> = {
  pending: "pending-approval",
  more_info: "pending-approval",
  approved: "approved",
  rejected: "rejected",
  withdrawn: "cancelled",
};

export const ACTIVITY_LABEL: Record<string, string> = {
  site_manager_added: "Made a site manager",
  site_manager_removed: "No longer a site manager",
  assigned: "Assigned to site manager",
  moved: "Moved to another site manager",
  unassigned: "Removed from site team",
  request_submitted: "Request sent",
  request_approved: "Request approved",
  request_rejected: "Request rejected",
  request_more_info: "More information asked",
  request_replied: "Site manager answered",
  request_withdrawn: "Request withdrawn",
};

export type SitePerson = {
  id: string;
  employee_code: string;
  full_name: string;
  department: string | null;
  designation: string | null;
  has_login: boolean;
  is_site_manager: boolean;
  site_manager_id: string | null;
  site_manager_name: string | null;
  assigned_at: string | null;
  team_size: number;
  open_request_status: DemobStatus | null;
};

/** One person on the permanent Site managers list (site_manager_list()). */
export type SiteManagerEntry = {
  id: string;
  employee_code: string;
  full_name: string;
  email: string | null;
  department: string | null;
  designation: string | null;
  has_login: boolean;
  active: boolean;
  team_size: number;
  open_requests: number;
  added_at: string;
  added_by_name: string | null;
};

export type TeamMember = {
  id: string;
  employee_code: string;
  full_name: string;
  department: string | null;
  designation: string | null;
  project_name: string | null;
  work_location: string | null;
  active: boolean;
  assigned_at: string;
  open_request_id: string | null;
  open_request_status: DemobStatus | null;
  last_decision: DemobStatus | null;
};

export type DemobRequest = {
  id: string;
  employee_id: string | null;
  employee_name: string;
  employee_code: string | null;
  site_manager_id: string | null;
  site_manager_name: string;
  route: DemobRoute;
  request_type?: RequestType;
  request_label?: string | null;
  reason: string;
  status: DemobStatus;
  submitted_by_name: string;
  submitted_at: string;
  info_request: string | null;
  info_reply: string | null;
  decided_by_name: string | null;
  decided_by_role: string | null;
  decided_at: string | null;
  decision_note: string | null;
  updated_at: string;
};

export type SiteActivity = {
  id: number;
  action: string;
  actor_name: string | null;
  site_manager_id: string | null;
  site_manager_name: string | null;
  employee_name: string | null;
  request_id: string | null;
  route: DemobRoute | null;
  note: string | null;
  created_at: string;
};

const uuid = z.string().uuid("Choose a valid person.");
const note = (msg: string) => z.string().trim().min(1, msg).max(2000, "Please keep it under 2,000 characters.");

export const submitSchema = z.object({
  route: z.enum(["admin_desk", "director"], { message: "Choose where to send the request." }),
  items: z.array(z.object({
    employee_id: uuid,
    reason: z.string().trim().min(5, "Please give a reason (at least 5 characters) for each employee.").max(2000, "Please keep each reason under 2,000 characters."),
  })).min(1, "Choose at least one employee.").max(200, "Send at most 200 requests at a time."),
});

/** Where a site manager can send a request (demobilization or other), in the order shown. */
export const DEMOB_DESTINATIONS: Array<"director" | "admin_desk"> = ["director", "admin_desk"];

export const siteRequestSchema = z.object({
  type: z.enum(["demobilization", "other"], { message: "Choose the type of request." }),
  label: z.string().trim().max(120, "Please keep the request type under 120 characters.").optional(),
  route: z.enum(["director", "admin_desk"], { message: "Choose where to send it: MD/Director or Travel Desk." }),
  items: submitSchema.shape.items,
})
  .refine((v) => v.type !== "other" || (v.label ?? "").length >= 2, { message: "Type what the request is about.", path: ["label"] });

export const assignSchema = z.object({
  siteManagerId: uuid,
  employeeIds: z.array(uuid).min(1, "Choose at least one employee.").max(500, "Assign at most 500 employees at a time."),
}).refine((v) => !v.employeeIds.includes(v.siteManagerId), { message: "A site manager cannot be on their own team." });

export const decideSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("approved"), note: z.string().trim().max(2000, "Please keep it under 2,000 characters.").optional() }),
  z.object({ decision: z.literal("rejected"), note: note("Please give a reason for rejecting.") }),
  z.object({ decision: z.literal("more_info"), note: note("Please say what information you need.") }),
]);

function check<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Some details are not valid.");
  return parsed.data;
}

// ---------------------------------------------------------------------------
// Pure helpers (tested in __tests__/site_managers.test.ts)
// ---------------------------------------------------------------------------

/** Can this reviewer decide this request? Both or Admin Desk: Travel Desk or Director. MD/Director: Director only. */
export function canDecide(route: DemobRoute, isDirector: boolean): boolean {
  return route !== "director" || isDirector;
}

/** Was this request sent to this reviewer's team? (Both, or their own destination.) */
export function isRoutedTo(route: DemobRoute, isDirector: boolean): boolean {
  return route === "both" || route === (isDirector ? "director" : "admin_desk");
}

/** What the request is for: "Demobilization", or the text typed for "Other". */
export function requestTitle(r: Pick<DemobRequest, "request_type" | "request_label">): string {
  return r.request_type === "other" ? (r.request_label?.trim() || "Other request") : "Demobilization";
}

/** Who can be picked in an "assign to site manager" box: only people on the Site managers list. */
export function siteManagerChoices(people: SitePerson[], exclude: string[] = []): SitePerson[] {
  const skip = new Set(exclude);
  return people.filter((p) => p.is_site_manager && !skip.has(p.id)).sort((a, b) => a.full_name.localeCompare(b.full_name));
}

/** Site managers with their teams, for the overview cards. */
export function groupTeams(people: SitePerson[]): Array<{ manager: SitePerson; members: SitePerson[] }> {
  const byManager = new Map<string, SitePerson[]>();
  for (const p of people) {
    if (!p.site_manager_id) continue;
    const list = byManager.get(p.site_manager_id) ?? [];
    list.push(p);
    byManager.set(p.site_manager_id, list);
  }
  return people
    .filter((p) => p.is_site_manager)
    .map((manager) => ({ manager, members: byManager.get(manager.id) ?? [] }))
    .sort((a, b) => a.manager.full_name.localeCompare(b.manager.full_name));
}

export type RequestFilter = { q?: string; status?: DemobStatus | "open" | "all"; route?: DemobRoute | "all" };

export function filterRequests(rows: DemobRequest[], f: RequestFilter): DemobRequest[] {
  const term = (f.q ?? "").trim().toLowerCase();
  return rows.filter((r) => {
    if (f.route && f.route !== "all" && r.route !== f.route) return false;
    if (f.status === "open" && !(r.status === "pending" || r.status === "more_info")) return false;
    if (f.status && f.status !== "open" && f.status !== "all" && r.status !== f.status) return false;
    if (!term) return true;
    return [r.employee_name, r.employee_code, r.site_manager_name, r.reason, r.request_label].some((v) => (v ?? "").toLowerCase().includes(term));
  });
}

/** One line for the activity history. */
export function describeActivity(a: SiteActivity): string {
  const label = ACTIVITY_LABEL[a.action] ?? a.action.replace(/_/g, " ");
  const who = a.employee_name ? ` · ${a.employee_name}` : a.site_manager_name ? ` · ${a.site_manager_name}` : "";
  const to = a.route ? ` (${ROUTE_LABEL[a.route]})` : "";
  return `${label}${who}${to}`;
}

// ---------------------------------------------------------------------------
// Everyone
// ---------------------------------------------------------------------------

/** Is the signed-in person a site manager? Never throws: the menu just stays as it was. */
export async function getSiteManagerMe(): Promise<{ is_site_manager: boolean; team_size: number }> {
  try {
    const { data, error } = await getSupabase().rpc("site_manager_me");
    if (error || !data) return { is_site_manager: false, team_size: 0 };
    const d = data as { is_site_manager?: boolean; team_size?: number };
    return { is_site_manager: !!d.is_site_manager, team_size: Number(d.team_size) || 0 };
  } catch {
    return { is_site_manager: false, team_size: 0 };
  }
}

export async function listDemobRequests(): Promise<DemobRequest[]> {
  const { data, error } = await getSupabase()
    .from("demobilization_requests")
    .select("*")
    .order("submitted_at", { ascending: false })
    .limit(1000);
  if (error) throw friendlyError(error, "Could not load demobilization requests. Has the latest SQL been run in Supabase?");
  return (data ?? []) as DemobRequest[];
}

export async function listSiteActivity(limit = 300): Promise<SiteActivity[]> {
  const { data, error } = await getSupabase()
    .from("site_manager_activity")
    .select("id, action, actor_name, site_manager_id, site_manager_name, employee_name, request_id, route, note, created_at")
    .order("created_at", { ascending: false })
    .limit(Math.min(Math.max(limit, 1), 1000));
  if (error) throw friendlyError(error, "Could not load the activity history.");
  return (data ?? []) as SiteActivity[];
}

// ---------------------------------------------------------------------------
// Site manager
// ---------------------------------------------------------------------------

export async function getSiteTeam(): Promise<TeamMember[]> {
  const { data, error } = await getSupabase().rpc("site_team");
  if (error) throw friendlyError(error, "Could not load your site team.");
  return (data ?? []) as TeamMember[];
}

export async function submitDemobilization(route: DemobRoute, items: Array<{ employee_id: string; reason: string }>): Promise<number> {
  const input = check(submitSchema, { route, items });
  const { data, error } = await getSupabase().rpc("demobilization_submit", { p_route: input.route, p_items: input.items });
  if (error) throw friendlyError(error, "Could not send the request.");
  return Number(data) || 0;
}

/** One request per employee, sent only to the team the site manager chose. */
export async function submitSiteRequest(type: RequestType, label: string, items: Array<{ employee_id: string; reason: string }>, route: "director" | "admin_desk"): Promise<number> {
  const input = check(siteRequestSchema, { type, label, items, route });
  const { data, error } = await getSupabase().rpc("site_request_submit", {
    p_type: input.type,
    p_label: input.type === "other" ? input.label : null,
    p_items: input.items,
    p_route: input.route,
  });
  if (error) throw friendlyError(error, "Could not send the request. Has the latest SQL been run in Supabase?");
  return Number(data) || 0;
}

export async function replyDemobilization(requestId: string, reply: string): Promise<void> {
  const text = check(note("Please write your answer."), reply);
  const { error } = await getSupabase().rpc("demobilization_reply", { p_request: check(uuid, requestId), p_reply: text });
  if (error) throw friendlyError(error, "Could not send your answer.");
}

export async function withdrawDemobilization(requestId: string): Promise<void> {
  const { error } = await getSupabase().rpc("demobilization_withdraw", { p_request: check(uuid, requestId) });
  if (error) throw friendlyError(error, "Could not withdraw the request.");
}

// ---------------------------------------------------------------------------
// Travel Desk and Director
// ---------------------------------------------------------------------------

export async function listSitePeople(): Promise<SitePerson[]> {
  const { data, error } = await getSupabase().rpc("site_manager_people");
  if (error) throw friendlyError(error, "Could not load employees. Has the latest SQL been run in Supabase?");
  return (data ?? []) as SitePerson[];
}

/** The permanent Site managers list (Travel Desk and Director). */
export async function listSiteManagers(): Promise<SiteManagerEntry[]> {
  const { data, error } = await getSupabase().rpc("site_manager_list");
  if (error) throw friendlyError(error, "Could not load the Site managers list. Has the latest SQL been run in Supabase?");
  return (data ?? []) as SiteManagerEntry[];
}

export async function assignToSiteManager(siteManagerId: string, employeeIds: string[]): Promise<number> {
  const input = check(assignSchema, { siteManagerId, employeeIds });
  const { data, error } = await getSupabase().rpc("site_manager_assign", { p_site_manager: input.siteManagerId, p_employees: input.employeeIds });
  if (error) throw friendlyError(error, "Could not save the assignment.");
  return Number(data) || 0;
}

export async function removeFromSiteTeam(employeeIds: string[]): Promise<number> {
  const ids = check(z.array(uuid).min(1, "Choose at least one employee."), employeeIds);
  const { data, error } = await getSupabase().rpc("site_manager_unassign", { p_employees: ids });
  if (error) throw friendlyError(error, "Could not remove the assignment.");
  return Number(data) || 0;
}

export async function setSiteManager(profileId: string, on: boolean): Promise<void> {
  const { error } = await getSupabase().rpc("site_manager_set", { p_profile: check(uuid, profileId), p_on: on });
  if (error) throw friendlyError(error, on ? "Could not make this person a site manager." : "Could not remove this site manager.");
}

export async function decideDemobilization(requestId: string, decision: DemobDecision, decisionNote?: string): Promise<void> {
  const input = check(decideSchema, { decision, note: decisionNote ?? "" });
  const { error } = await getSupabase().rpc("demobilization_decide", {
    p_request: check(uuid, requestId),
    p_decision: input.decision,
    p_note: input.note ? input.note : null,
  });
  if (error) throw friendlyError(error, "Could not record the decision.");
}

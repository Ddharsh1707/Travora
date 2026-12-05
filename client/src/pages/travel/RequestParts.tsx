import { CheckCircle2, Clock3, Plane, Send, XCircle } from "lucide-react";
import { TIME_LABEL, decidedByLabel, type TravelRequest } from "../../lib/data/travel";
import { formatDate, formatMoney, labelFor } from "./common";
import { UrgentApprovals } from "./UrgentParts";
import { ApprovalTracker } from "./ApprovalTracker";

const TONE: Record<string, string> = {
  pending: "pending-approval",
  approved: "approved",
  rejected: "rejected",
  cancelled: "cancelled",
  booked: "booked",
  completed: "completed",
};
const WORD: Record<string, string> = {
  pending: "Pending MD approval",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
  booked: "Booked",
  completed: "Completed",
};

export function RequestStatusBadge({ status }: { status: string }) {
  return <span className={`status-badge status-${TONE[status] ?? "pending-approval"}`}><span className="status-dot" />{WORD[status] ?? status}</span>;
}

const ASSIGN_TONE: Record<string, string> = { awaiting: "pending-approval", accepted: "approved", declined: "rejected", not_asked: "completed" };

/** For a trip the Travel Desk or Director assigned: has the employee answered yet? */
export function AssignmentBadge({ r, forEmployee = false }: { r: TravelRequest; forEmployee?: boolean }) {
  const s = r.assignment_status;
  if (!s) return null;
  const word = s === "awaiting" ? (forEmployee ? "Needs your answer" : "Waiting for the employee") : s === "accepted" ? "Accepted" : s === "not_asked" ? "One-time traveller" : "Declined";
  return <span className={`status-badge status-${ASSIGN_TONE[s]}`}><span className="status-dot" />{word}</span>;
}

function when(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** What the Director or Travel Desk decided, in words the employee can read. */
/** The request's progress tracker, then what was decided and by whom. */
export function RequestDecision({ r, forEmployee = true }: { r: TravelRequest; forEmployee?: boolean }) {
  return (
    <div className="grid gap-2 min-w-0">
      <ApprovalTracker r={r} />
      <DecisionText r={r} forEmployee={forEmployee} />
    </div>
  );
}

function DecisionText({ r, forEmployee = true }: { r: TravelRequest; forEmployee?: boolean }) {
  // Urgent trips: show both approvals (20261204230000_urgent_trip_approvals.sql)
  if (r.status === "pending" && r.is_urgent) return <UrgentApprovals r={r} forEmployee={forEmployee} />;
  if (r.status === "pending") {
    return (
      <div className="flex items-start gap-2 text-sm">
        <Clock3 size={16} className="mt-0.5 shrink-0 text-amber-600" />
        <span>Sent on {when(r.created_at)}. Waiting for the MD (Director) to approve. {forEmployee ? "You will see the decision here." : "Tickets can be added once the MD approves."}</span>
      </div>
    );
  }
  if (r.status === "cancelled" && r.assignment_status === "declined") {
    return (
      <div className="grid gap-1 text-sm">
        <div className="flex items-start gap-2">
          <XCircle size={16} className="mt-0.5 shrink-0 text-red-600" />
          <span><strong>{forEmployee ? "You declined this trip" : "The employee declined this trip"}</strong>{r.assignment_replied_at ? ` on ${when(r.assignment_replied_at)}` : ""}</span>
        </div>
        {r.assignment_reply && <div className="text-sm pl-6 whitespace-pre-wrap break-words">“{r.assignment_reply}”</div>}
      </div>
    );
  }
  if (r.status === "cancelled") return <div className="text-sm opacity-70">{forEmployee ? "You cancelled this request." : "The employee cancelled this request."}</div>;
  const ok = r.status !== "rejected";
  const who = r.decided_by_name ? `${r.decided_by_name}${r.decided_by_role ? ` (${decidedByLabel(r.decided_by_role)})` : ""}` : r.approver?.full_name ?? "the approver";
  const assigned = !!r.assignment_status;
  return (
    <div className="grid gap-1 text-sm">
      <div className="flex items-start gap-2">
        {assigned ? <Send size={16} className="mt-0.5 shrink-0 text-green-600" /> : ok ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-green-600" /> : <XCircle size={16} className="mt-0.5 shrink-0 text-red-600" />}
        <span><strong>{assigned ? "Trip assigned" : ok ? "Approved" : "Rejected"}</strong> by {who}{r.decided_at ? ` on ${when(r.decided_at)}` : ""}</span>
      </div>
      {r.decision_comment && <div className="text-sm pl-6 whitespace-pre-wrap break-words">“{r.decision_comment}”</div>}
      {r.is_urgent && <div className="pl-6 pt-1"><UrgentApprovals r={r} forEmployee={forEmployee} /></div>}
      {!forEmployee && r.md_approval_skipped && !r.md_approved_at && (
        <div className="pl-6 text-xs opacity-70">Approved and ticketed before MD approval was required. Left as it was.</div>
      )}
      {r.assignment_status === "awaiting" && (
        <div className="pl-6 text-xs opacity-70">{forEmployee ? "Please accept or decline it below." : "Waiting for the employee to accept or decline."}</div>
      )}
      {r.assignment_status === "not_asked" && !forEmployee && (
        <div className="pl-6 text-xs opacity-70">One-time traveller without a login, so nobody is asked to accept. Book it when ready.</div>
      )}
      {r.assignment_status === "accepted" && (
        <div className="pl-6 text-sm">{forEmployee ? "You accepted it" : "The employee accepted it"}{r.assignment_replied_at ? ` on ${when(r.assignment_replied_at)}` : ""}{r.assignment_reply ? `: “${r.assignment_reply}”` : "."}</div>
      )}
      {r.status === "booked" && <div className="flex items-center gap-2 pl-6 text-sm"><Plane size={14} /> {forEmployee ? "Your trip is booked. The ticket is in your travel history." : "Booked. The trip is in the employee's travel history."}</div>}
      {forEmployee && r.status === "approved" && <div className="pl-6 text-xs opacity-70">The Travel Desk will book it and the ticket will appear in your travel history.</div>}
    </div>
  );
}

/** Every detail the employee gave, as label and value pairs. */
export function RequestDetails({ r }: { r: TravelRequest }) {
  const rows: Array<[string, string]> = [
    ["Route", `${r.origin} → ${r.destination}`],
    ["Mode", labelFor(r.travel_type)],
    ["Travel date", `${formatDate(r.departure_date)}${r.preferred_time ? ` · ${TIME_LABEL[r.preferred_time] ?? r.preferred_time}` : ""}`],
    ["Return", r.return_date ? `${formatDate(r.return_date)}${r.return_preferred_time ? ` · ${TIME_LABEL[r.return_preferred_time] ?? r.return_preferred_time}` : ""}` : "One way"],
    ["Project", r.project_name || "—"],
    ["Estimated cost", formatMoney(r.estimated_cost, r.currency)],
    ["Hotel", r.hotel_required ? `${r.hotel_city || r.destination}${r.hotel_check_in ? `, ${formatDate(r.hotel_check_in)}` : ""}${r.hotel_check_out ? ` to ${formatDate(r.hotel_check_out)}` : ""}` : "Not needed"],
    ["Contact", r.contact_phone || "—"],
  ];
  return (
    <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="flex gap-2 min-w-0"><span className="opacity-60 w-28 shrink-0">{k}</span><span className="min-w-0 break-words">{v}</span></div>
      ))}
      <div className="sm:col-span-2 flex gap-2 min-w-0"><span className="opacity-60 w-28 shrink-0">Purpose</span><span className="min-w-0 whitespace-pre-wrap break-words">{r.purpose}</span></div>
      {r.cab_required && <div className="sm:col-span-2 flex gap-2 min-w-0"><span className="opacity-60 w-28 shrink-0">Cab</span><span className="min-w-0 whitespace-pre-wrap break-words">{r.cab_details || "Needed"}</span></div>}
      {r.notes && <div className="sm:col-span-2 flex gap-2 min-w-0"><span className="opacity-60 w-28 shrink-0">Notes</span><span className="min-w-0 whitespace-pre-wrap break-words">{r.notes}</span></div>}
    </div>
  );
}

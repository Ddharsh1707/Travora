import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { ArrowRight, CheckCircle2, Clock3, HardHat, HelpCircle, Send, Undo2, XCircle } from "lucide-react";
import { useLiveRefresh } from "../../lib/data/reports";
import {
  ROUTE_LABEL, STATUS_LABEL, STATUS_TONE, describeActivity, listDemobRequests,
  type DemobRequest, type DemobRoute, type DemobStatus, type SiteActivity,
} from "../../lib/data/siteManagers";
import { Empty, formatDate } from "./common";

export function when(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function DemobStatusBadge({ status }: { status: DemobStatus }) {
  return <span className={`status-badge status-${STATUS_TONE[status] ?? "pending-approval"}`}><span className="status-dot" />{STATUS_LABEL[status] ?? status}</span>;
}

/** Where the request went: "Sent to Admin Desk" / "Sent to MD/Director". */
export function RouteBadge({ route }: { route: DemobRoute }) {
  return <span className="status-badge status-booked"><Send size={10} /> Sent to {ROUTE_LABEL[route]}</span>;
}

/** Reason, questions, answers and the decision of one request. */
export function DemobDetails({ r, forManager }: { r: DemobRequest; forManager: boolean }) {
  return (
    <div className="grid gap-2 text-sm">
      <div className="flex gap-2 min-w-0"><span className="opacity-60 w-28 shrink-0">Reason</span><span className="min-w-0 whitespace-pre-wrap break-words">{r.reason}</span></div>
      <div className="flex gap-2 min-w-0"><span className="opacity-60 w-28 shrink-0">Sent by</span><span className="min-w-0">{r.submitted_by_name} on {when(r.submitted_at)}</span></div>
      {r.info_request && (
        <div className="flex gap-2 min-w-0"><span className="opacity-60 w-28 shrink-0">Question</span><span className="min-w-0 whitespace-pre-wrap break-words">“{r.info_request}”</span></div>
      )}
      {r.info_reply && (
        <div className="flex gap-2 min-w-0"><span className="opacity-60 w-28 shrink-0">Answer</span><span className="min-w-0 whitespace-pre-wrap break-words">“{r.info_reply}”</span></div>
      )}
      {(r.status === "approved" || r.status === "rejected") && (
        <div className="flex items-start gap-2">
          {r.status === "approved" ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-green-600" /> : <XCircle size={16} className="mt-0.5 shrink-0 text-red-600" />}
          <span>
            <strong>{r.status === "approved" ? "Approved" : "Rejected"}</strong> by {r.decided_by_name ?? "a reviewer"}{r.decided_by_role ? ` (${r.decided_by_role})` : ""}{r.decided_at ? ` on ${when(r.decided_at)}` : ""}
            {r.decision_note && <span className="block whitespace-pre-wrap break-words">“{r.decision_note}”</span>}
            {r.status === "approved" && <span className="block text-xs opacity-70">{forManager ? "The Travel Desk takes it from here. The employee record is not changed by this request." : "The employee record is not changed automatically. Update it on the Employees page if needed."}</span>}
          </span>
        </div>
      )}
      {r.status === "pending" && (
        <div className="flex items-start gap-2 text-sm"><Clock3 size={16} className="mt-0.5 shrink-0 text-amber-600" /><span>Waiting for the {ROUTE_LABEL[r.route]} to review.</span></div>
      )}
      {r.status === "more_info" && (
        <div className="flex items-start gap-2 text-sm"><HelpCircle size={16} className="mt-0.5 shrink-0 text-amber-600" /><span>{forManager ? "The reviewer needs more information. Answer below and it goes back to them." : "Waiting for the site manager to answer."}</span></div>
      )}
      {r.status === "withdrawn" && <div className="flex items-start gap-2 text-sm opacity-70"><Undo2 size={16} className="mt-0.5 shrink-0" /><span>Withdrawn by the site manager.</span></div>}
    </div>
  );
}

/** The activity history, newest first. */
export function ActivityList({ rows, emptyText }: { rows: SiteActivity[]; emptyText: string }) {
  if (rows.length === 0) return <Empty title="No activity yet" description={emptyText} />;
  return (
    <div className="responsive-table">
      <table>
        <thead><tr><th>When</th><th>What happened</th><th>By</th><th>Note</th></tr></thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              <td className="whitespace-nowrap">{formatDate(a.created_at)}<div className="table-subline">{when(a.created_at).split(", ")[1] ?? ""}</div></td>
              <td>{describeActivity(a)}{a.site_manager_name && a.employee_name && <div className="table-subline">Site manager: {a.site_manager_name}</div>}</td>
              <td>{a.actor_name ?? "—"}</td>
              <td className="max-w-[320px]"><span className="block whitespace-pre-wrap break-words text-sm">{a.note ?? "—"}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Dashboard notice for the Travel Desk and the Director: demobilization
 * requests waiting for them. Shows nothing when there are none. Updates live,
 * and pops a toast when a new one arrives while the dashboard is open.
 */
export function SiteRequestsNotice({ isCeo }: { isCeo: boolean }) {
  const [rows, setRows] = useState<DemobRequest[] | null>(null);
  const seen = useRef<Set<string> | null>(null);
  const load = useCallback(async () => {
    try { setRows(await listDemobRequests()); } catch { setRows([]); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(["demobilization_requests"], load);

  const mine = useMemo(() => (rows ?? []).filter((r) => r.status === "pending" && (isCeo ? r.route === "director" : r.route === "admin_desk")), [rows, isCeo]);
  const other = useMemo(() => (rows ?? []).filter((r) => r.status === "pending" && (isCeo ? r.route === "admin_desk" : r.route === "director")).length, [rows, isCeo]);

  useEffect(() => {
    if (rows === null) return;
    const ids = new Set(mine.map((r) => r.id));
    if (seen.current) {
      const fresh = mine.filter((r) => !seen.current!.has(r.id));
      if (fresh.length) toast.info(`New demobilization request${fresh.length === 1 ? "" : "s"} from ${fresh[0].site_manager_name}`, { description: `Sent to the ${isCeo ? "MD/Director" : "Admin Desk"}.` });
    }
    seen.current = ids;
  }, [rows, mine, isCeo]);

  if (!mine.length && !other) return null;
  return (
    <Link href="/travel/site-managers" className="panel p-4 flex flex-wrap items-center gap-3 hover:shadow-md transition-shadow">
      <HardHat size={18} className="shrink-0" style={{ color: "var(--saffron)" }} />
      <span className="flex-1 min-w-0 text-sm">
        <strong>{mine.length} demobilization request{mine.length === 1 ? "" : "s"} sent to the {isCeo ? "MD/Director" : "Admin Desk"}</strong>
        {other > 0 && <span className="opacity-70"> · {other} more sent to the {isCeo ? "Admin Desk" : "MD/Director"}</span>}
      </span>
      <span className="text-xs underline flex items-center gap-1">Review <ArrowRight size={13} /></span>
    </Link>
  );
}

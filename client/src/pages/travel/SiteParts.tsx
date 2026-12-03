import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { ArrowRight, CheckCircle2, Clock3, HardHat, HelpCircle, Send, Undo2, UserMinus, UserPlus, X, XCircle } from "lucide-react";
import ModalPortal from "../../components/ModalPortal";
import { useLiveRefresh } from "../../lib/data/reports";
import {
  ROUTE_LABEL, STATUS_LABEL, STATUS_TONE, assignToSiteManager, describeActivity, requestTitle, siteManagerChoices, listDemobRequests, listSitePeople, removeFromSiteTeam,
  type DemobRequest, type DemobRoute, type DemobStatus, type SiteActivity, type SitePerson,
} from "../../lib/data/siteManagers";
import { Empty, Loading, formatDate } from "./common";

export function when(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function DemobStatusBadge({ status }: { status: DemobStatus }) {
  return <span className={`status-badge status-${STATUS_TONE[status] ?? "pending-approval"}`}><span className="status-dot" />{STATUS_LABEL[status] ?? status}</span>;
}

/** Where the request went: "Sent to Travel Desk and MD/Director" (older ones: one of the two). */
export function RouteBadge({ route }: { route: DemobRoute }) {
  return <span className="status-badge status-booked"><Send size={10} /> Sent to {ROUTE_LABEL[route]}</span>;
}

/** Reason, questions, answers and the decision of one request. */
export function DemobDetails({ r, forManager }: { r: DemobRequest; forManager: boolean }) {
  return (
    <div className="grid gap-2 text-sm">
      <div className="flex gap-2 min-w-0"><span className="opacity-60 w-28 shrink-0">Request</span><span className="min-w-0 font-semibold break-words">{requestTitle(r)}</span></div>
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
            {r.status === "approved" && r.request_type !== "other" && <span className="block text-xs opacity-70">{forManager ? "The Travel Desk takes it from here. The employee record is not changed by this request." : "The employee record is not changed automatically. Update it on the Employees page if needed."}</span>}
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
 * Dashboard notice for the Travel Desk and the Director: site requests
 * (demobilization or other) waiting for them. Shows nothing when there are none. Updates live,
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

  const mine = useMemo(() => (rows ?? []).filter((r) => r.status === "pending" && (r.route === "both" || (isCeo ? r.route === "director" : r.route === "admin_desk"))), [rows, isCeo]);
  const other = useMemo(() => (rows ?? []).filter((r) => r.status === "pending" && (isCeo ? r.route === "admin_desk" : r.route === "director")).length, [rows, isCeo]);

  useEffect(() => {
    if (rows === null) return;
    const ids = new Set(mine.map((r) => r.id));
    if (seen.current) {
      const fresh = mine.filter((r) => !seen.current!.has(r.id));
      if (fresh.length) toast.info(`New site request${fresh.length === 1 ? "" : "s"} from ${fresh[0].site_manager_name}`, { description: `${requestTitle(fresh[0])} · sent to the ${ROUTE_LABEL[fresh[0].route]}.` });
    }
    seen.current = ids;
  }, [rows, mine, isCeo]);

  if (!mine.length && !other) return null;
  return (
    <Link href="/travel/site-managers" className="panel p-4 flex flex-wrap items-center gap-3 hover:shadow-md transition-shadow">
      <HardHat size={18} className="shrink-0" style={{ color: "var(--saffron)" }} />
      <span className="flex-1 min-w-0 text-sm">
        <strong>{mine.length} site request{mine.length === 1 ? "" : "s"} waiting for your review</strong>
        {other > 0 && <span className="opacity-70"> · {other} more sent to the {isCeo ? ROUTE_LABEL.admin_desk : ROUTE_LABEL.director}</span>}
      </span>
      <span className="text-xs underline flex items-center gap-1">Review <ArrowRight size={13} /></span>
    </Link>
  );
}

/**
 * Assign one employee to a site manager, change it, or remove it. Used from
 * the Employees list (Manage & logins) and from an opened employee record.
 * `people` is the site_manager_people() list; it is loaded here when not given.
 */
export function AssignSiteManagerDialog({ employeeId, employeeName, people: given, onClose, onDone }: {
  employeeId: string; employeeName: string; people?: SitePerson[]; onClose: () => void; onDone: () => void;
}) {
  const [people, setPeople] = useState<SitePerson[] | null>(given ?? null);
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    if (given) return;
    listSitePeople().then(setPeople).catch((err) => setLoadError(err instanceof Error ? err.message : "Could not load site managers."));
  }, [given]);

  const me = people?.find((p) => p.id === employeeId) ?? null;
  const candidates = useMemo(() => siteManagerChoices(people ?? [], [employeeId]), [people, employeeId]);
  const [managerId, setManagerId] = useState("");
  useEffect(() => { if (me?.site_manager_id) setManagerId(me.site_manager_id); }, [me?.site_manager_id]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!managerId) { setError("Choose a site manager."); return; }
    setSaving(true); setError("");
    try {
      await assignToSiteManager(managerId, [employeeId]);
      toast.success(`${employeeName} is now on ${candidates.find((c) => c.id === managerId)?.full_name ?? "the site manager"}'s team.`);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the assignment.");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setSaving(true); setError("");
    try {
      await removeFromSiteTeam([employeeId]);
      toast.success(`${employeeName} no longer has a site manager.`);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove the assignment.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalPortal><div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="assign-sm-title">
      <form className="confirm-dialog max-w-md w-full text-left" onSubmit={save}>
        <button type="button" className="icon-button dialog-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <span className="card-kicker">SITE MANAGER</span>
        <h2 id="assign-sm-title">Assign {employeeName} to a site manager</h2>
        {loadError ? <p className="text-sm text-red-600 mt-3" role="alert">{loadError}</p> : people === null ? <Loading /> : !me ? (
          <p className="text-sm opacity-70 mt-3">This person cannot be put on a site team. Only active employees can (not the Travel Desk or the Director).</p>
        ) : (
          <>
            <p className="text-sm opacity-70 mt-2">{me.site_manager_name ? `Current site manager: ${me.site_manager_name}${me.assigned_at ? ` (since ${formatDate(me.assigned_at)})` : ""}.` : "No site manager yet."}</p>
            {candidates.length === 0 ? (
              <p className="text-sm mt-4">The Site managers list is empty. <Link href="/travel/site-managers" className="underline">Add a site manager to the list</Link> first.</p>
            ) : (
              <label className="field mt-4"><span>Site manager</span>
                <select value={managerId} onChange={(e) => setManagerId(e.target.value)} required>
                  <option value="">Choose from the Site managers list</option>
                  {candidates.map((c) => <option key={c.id} value={c.id}>{c.full_name} ({c.employee_code}) · {c.team_size} on team</option>)}
                </select>
                <span className="text-xs opacity-70">Only people on the Site managers list. Changing or removing this assignment does not change the list.</span>
              </label>
            )}
          </>
        )}
        {error && <p className="text-sm text-red-600 mt-3" role="alert">{error}</p>}
        <div className="dialog-actions">
          {me?.site_manager_id && <button type="button" className="button button-ghost table-action-danger" disabled={saving} onClick={() => void remove()}><UserMinus size={15} /> Remove</button>}
          <button type="button" className="button button-ghost" onClick={onClose}>Cancel</button>
          {me && <button type="submit" className="button button-primary" disabled={saving || !managerId || managerId === me.site_manager_id}><UserPlus size={15} /> {saving ? "Saving…" : me.site_manager_id ? "Save" : "Assign"}</button>}
        </div>
      </form>
    </div></ModalPortal>
  );
}

/**
 * Site manager panel on an opened employee record (Travel Desk and Director):
 * who their site manager is, or the team they run, with assign / change / remove.
 */
export function EmployeeSiteManagerCard({ employeeId, employeeName }: { employeeId: string; employeeName: string }) {
  const [people, setPeople] = useState<SitePerson[] | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(async () => {
    try { setPeople(await listSitePeople()); } catch { setPeople([]); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(["site_manager_assignments"], load);

  const me = people?.find((p) => p.id === employeeId);
  if (!me) return null; // still loading, or not someone who can be on a site team
  const team = (people ?? []).filter((p) => p.site_manager_id === employeeId);
  return (
    <section className="panel p-4 flex flex-wrap items-center gap-3">
      <HardHat size={18} className="shrink-0" style={{ color: "var(--saffron)" }} />
      <div className="flex-1 min-w-0 text-sm">
        <div><span className="card-kicker">Site manager</span></div>
        {me.site_manager_name
          ? <span><strong>{me.site_manager_name}</strong>{me.assigned_at ? <span className="opacity-70"> · since {formatDate(me.assigned_at)}</span> : null}</span>
          : <span className="opacity-70">Not assigned to a site manager.</span>}
        {me.is_site_manager && <span className="block text-xs opacity-70 mt-1">{employeeName} is a site manager with {team.length} employee{team.length === 1 ? "" : "s"}{team.length ? `: ${team.slice(0, 5).map((t) => t.full_name).join(", ")}${team.length > 5 ? ` and ${team.length - 5} more` : ""}` : ""}.</span>}
      </div>
      <button type="button" className="button button-ghost" onClick={() => setOpen(true)}><UserPlus size={15} /> {me.site_manager_id ? "Change site manager" : "Assign to site manager"}</button>
      <Link href="/travel/site-managers" className="table-action">Site managers page</Link>
      {open && <AssignSiteManagerDialog employeeId={employeeId} employeeName={employeeName} people={people ?? undefined} onClose={() => setOpen(false)} onDone={() => { setOpen(false); void load(); }} />}
    </section>
  );
}

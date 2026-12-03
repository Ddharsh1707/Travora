import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { CheckCircle2, HelpCircle, Search, UserMinus, UserPlus, Users, X, XCircle } from "lucide-react";
import { toast } from "sonner";
import ModalPortal from "../../components/ModalPortal";
import { useLiveRefresh } from "../../lib/data/reports";
import {
  assignToSiteManager, canDecide, decideDemobilization, filterRequests, groupTeams, listDemobRequests,
  listSiteActivity, listSitePeople, removeFromSiteTeam, setSiteManager,
  type DemobDecision, type DemobRequest, type DemobRoute, type DemobStatus, type SiteActivity, type SitePerson,
} from "../../lib/data/siteManagers";
import { Empty, ErrorNotice, Loading, PageHeader, PeopleTabs, Stat, formatDate } from "./common";
import { ActivityList, DemobDetails, DemobStatusBadge, RouteBadge } from "./SiteParts";

type Tab = "requests" | "teams" | "activity";
type PeopleShow = "all" | "assigned" | "unassigned" | "managers";

const STATUS_TABS: Array<[DemobStatus | "open" | "all", string]> = [
  ["open", "Open"], ["pending", "Waiting"], ["more_info", "More info asked"], ["approved", "Approved"], ["rejected", "Rejected"], ["withdrawn", "Withdrawn"], ["all", "All"],
];

/**
 * Site managers for the Travel Desk and the Director: who is on which site
 * team, the requests from site managers, and the full history. New requests
 * go to both the Travel Desk and the MD/Director and either can decide them.
 * Older requests sent only to the MD/Director: the Director only. The database checks every action.
 */
export default function SiteManagers({ isCeo }: { isCeo: boolean }) {
  const [tab, setTab] = useState<Tab>("requests");
  const [people, setPeople] = useState<SitePerson[]>([]);
  const [requests, setRequests] = useState<DemobRequest[]>([]);
  const [activity, setActivity] = useState<SiteActivity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const [p, r, a] = await Promise.all([listSitePeople(), listDemobRequests(), listSiteActivity()]);
      setPeople(p); setRequests(r); setActivity(a);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load site managers.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(["demobilization_requests", "site_manager_assignments", "site_manager_activity"], load);

  const teams = useMemo(() => groupTeams(people), [people]);
  const waitingForMe = requests.filter((r) => r.status === "pending" && canDecide(r.route, isCeo)).length;
  const assigned = people.filter((p) => p.site_manager_id).length;
  const moreInfo = requests.filter((r) => r.status === "more_info").length;

  return (
    <div className="page-stack animate-page">
      <PageHeader
        eyebrow="DIRECTOR & TRAVEL DESK"
        title="Site managers"
        description="Put employees on a site manager's team and review their requests. Every request goes to both the Travel Desk and the MD/Director, and either of you can approve, reject or ask for more information."
      />
      <PeopleTabs current="sites" />
      {error && <ErrorNotice message={error} onRetry={load} />}

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Stat label="Site managers" value={String(teams.length)} />
        <Stat label="Employees on site teams" value={String(assigned)} />
        <Stat label="Waiting for your review" value={String(waitingForMe)} detail={isCeo ? "You can decide these" : "Travel Desk can decide these"} />
        <Stat label="More info asked" value={String(moreInfo)} detail="Waiting for the site manager" />
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Site manager views">
        {([["requests", "Site requests"], ["teams", "Teams & assignments"], ["activity", "Activity history"]] as const).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={`button ${tab === k ? "button-primary" : "button-ghost"}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {loading ? <div className="panel"><Loading /></div> : tab === "requests" ? (
        <RequestsView requests={requests} isCeo={isCeo} onChanged={load} />
      ) : tab === "teams" ? (
        <TeamsView people={people} teams={teams} onChanged={load} />
      ) : (
        <ActivityView rows={activity} managers={teams.map((t) => t.manager)} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------
function RequestsView({ requests, isCeo, onChanged }: { requests: DemobRequest[]; isCeo: boolean; onChanged: () => void }) {
  const [status, setStatus] = useState<DemobStatus | "open" | "all">("open");
  const [route, setRoute] = useState<DemobRoute | "all">("all");
  const [q, setQ] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const counts = useMemo(() => {
    const c: Record<string, number> = { open: 0 };
    for (const r of requests) {
      c[r.status] = (c[r.status] ?? 0) + 1;
      if (r.status === "pending" || r.status === "more_info") c.open += 1;
    }
    return c;
  }, [requests]);
  const shown = useMemo(() => filterRequests(requests, { status, route, q }), [requests, status, route, q]);

  async function decide(r: DemobRequest, decision: DemobDecision) {
    setBusy(r.id);
    try {
      await decideDemobilization(r.id, decision, notes[r.id]);
      toast.success(decision === "approved" ? "Approved. The site manager can see it now." : decision === "rejected" ? "Rejected. The site manager can see your reason." : "Sent back to the site manager with your question.");
      setNotes((n) => ({ ...n, [r.id]: "" }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not record the decision.");
    } finally {
      setBusy(null);
      onChanged();
    }
  }

  return (
    <>
      <div className="panel p-4 flex flex-wrap gap-2 items-center">
        {STATUS_TABS.map(([k, label]) => (
          <button key={k} type="button" className={`button ${status === k ? "button-primary" : "button-ghost"}`} aria-pressed={status === k} onClick={() => setStatus(k)}>
            {label}{k !== "all" && counts[k] ? ` (${counts[k]})` : ""}
          </button>
        ))}
        <select aria-label="Sent to" value={route} onChange={(e) => setRoute(e.target.value as DemobRoute | "all")} className="button button-ghost">
          <option value="all">Sent to anyone</option>
          <option value="both">Sent to Travel Desk and MD/Director</option>
          <option value="admin_desk">Sent to Admin Desk</option>
          <option value="director">Sent to MD/Director</option>
        </select>
        <div className="search-field flex-1 min-w-[200px] max-w-none"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Employee, site manager or reason" aria-label="Search requests" maxLength={80} /></div>
      </div>

      {shown.length === 0 ? (
        <div className="panel"><Empty title="Nothing here" description={status === "open" ? "Demobilization and other requests from site managers appear here as soon as they are sent." : "No requests match this filter."} /></div>
      ) : (
        <div className="grid gap-3">
          {shown.map((r) => {
            const mayDecide = canDecide(r.route, isCeo);
            return (
              <article key={r.id} className="panel p-4 grid gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{r.employee_name}</span>
                  <span className="text-xs opacity-60">{r.employee_code ?? ""} · site manager {r.site_manager_name} · sent {formatDate(r.submitted_at)}</span>
                  <span className="ml-auto flex flex-wrap gap-2"><RouteBadge route={r.route} /><DemobStatusBadge status={r.status} /></span>
                </div>
                <DemobDetails r={r} forManager={false} />
                {r.status === "pending" && (mayDecide ? (
                  <div className="grid gap-2 md:grid-cols-[1fr_auto] md:items-end border-t pt-3" style={{ borderColor: "var(--line)" }}>
                    <label className="field m-0">
                      <span>Note for the site manager (needed to reject or ask for more information)</span>
                      <input value={notes[r.id] ?? ""} onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))} maxLength={2000} placeholder="e.g. Who takes over this work?" />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="button button-primary" disabled={busy === r.id} onClick={() => decide(r, "approved")}><CheckCircle2 size={15} /> Approve</button>
                      <button type="button" className="button button-ghost" disabled={busy === r.id} onClick={() => decide(r, "more_info")}><HelpCircle size={15} /> Ask for more info</button>
                      <button type="button" className="button button-ghost" disabled={busy === r.id} onClick={() => decide(r, "rejected")}><XCircle size={15} /> Reject</button>
                    </div>
                  </div>
                ) : <p className="text-xs opacity-70 border-t pt-3" style={{ borderColor: "var(--line)" }}>Sent to the MD/Director. Only the Director can decide it.</p>)}
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Teams and assignments
// ---------------------------------------------------------------------------
function TeamsView({ people, teams, onChanged }: { people: SitePerson[]; teams: Array<{ manager: SitePerson; members: SitePerson[] }>; onChanged: () => void }) {
  const [q, setQ] = useState("");
  const [show, setShow] = useState<PeopleShow>("all");
  const [managerFilter, setManagerFilter] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [assignOpen, setAssignOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return people.filter((p) => {
      if (show === "assigned" && !p.site_manager_id) return false;
      if (show === "unassigned" && p.site_manager_id) return false;
      if (show === "managers" && !p.is_site_manager) return false;
      if (managerFilter && p.site_manager_id !== managerFilter && p.id !== managerFilter) return false;
      return !term || [p.full_name, p.employee_code, p.department, p.designation, p.site_manager_name].some((v) => (v ?? "").toLowerCase().includes(term));
    });
  }, [people, q, show, managerFilter]);

  const picked = people.filter((p) => selected.has(p.id));
  const allPicked = shown.length > 0 && shown.every((p) => selected.has(p.id));
  const toggle = (id: string) => setSelected((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const toggleAll = () => setSelected(allPicked ? new Set() : new Set(shown.map((p) => p.id)));

  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await action();
      toast.success(done);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the change.");
    } finally {
      setBusy(false);
      onChanged();
    }
  }

  const unassign = (ids: string[]) => run(async () => { await removeFromSiteTeam(ids); setSelected(new Set()); }, ids.length === 1 ? "Removed from the site team." : `${ids.length} employees removed from their site teams.`);
  const toggleManager = (p: SitePerson) => {
    if (p.is_site_manager && p.team_size > 0 && !window.confirm(`Remove ${p.full_name} as a site manager? Their ${p.team_size} employee${p.team_size === 1 ? "" : "s"} will have no site manager. Open requests stay with the reviewers.`)) return;
    void run(() => setSiteManager(p.id, !p.is_site_manager), p.is_site_manager ? `${p.full_name} is no longer a site manager.` : `${p.full_name} is now a site manager. They see “My site team” the next time they sign in.`);
  };

  return (
    <>
      {teams.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {teams.map(({ manager, members }) => (
            <section key={manager.id} className="panel p-4 min-w-0">
              <div className="flex items-center gap-2">
                <Users size={16} style={{ color: "var(--saffron)" }} />
                <strong className="truncate">{manager.full_name}</strong>
                <span className="text-xs opacity-60">{manager.employee_code}</span>
                <button type="button" className="table-action ml-auto" onClick={() => { setManagerFilter(manager.id); setShow("all"); }}>Show team</button>
              </div>
              {!manager.has_login && <p className="text-xs opacity-70 mt-1">No login yet: create one on the Employees page so they can use their dashboard.</p>}
              <p className="text-xs opacity-70 mt-2">{members.length === 0 ? "No employees assigned yet." : `${members.length} employee${members.length === 1 ? "" : "s"}: ${members.slice(0, 6).map((m) => m.full_name).join(", ")}${members.length > 6 ? ` and ${members.length - 6} more` : ""}`}</p>
            </section>
          ))}
        </div>
      )}

      <div className="panel p-4 flex flex-wrap gap-2 items-center">
        <div className="search-field flex-1 min-w-[200px] max-w-none"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, ID, department or site manager" aria-label="Search employees" maxLength={80} /></div>
        {([["all", "All"], ["assigned", "On a site team"], ["unassigned", "Not assigned"], ["managers", "Site managers"]] as const).map(([k, label]) => (
          <button key={k} type="button" className={`button ${show === k ? "button-primary" : "button-ghost"}`} aria-pressed={show === k} onClick={() => setShow(k)}>{label}</button>
        ))}
        <select aria-label="Site manager" value={managerFilter} onChange={(e) => setManagerFilter(e.target.value)} className="button button-ghost">
          <option value="">Any site manager</option>
          {teams.map(({ manager }) => <option key={manager.id} value={manager.id}>{manager.full_name}</option>)}
        </select>
      </div>

      <div className="panel p-3 flex flex-wrap items-center gap-2" role="region" aria-label="Selected employees">
        <strong className="text-sm">{picked.length ? `${picked.length} selected` : "Select employees to assign them"}</strong>
        {picked.length > 0 && <button type="button" className="button button-ghost" onClick={() => setSelected(new Set())}>Clear</button>}
        <div className="ml-auto flex flex-wrap gap-2">
          <button type="button" className="button button-primary" disabled={!picked.length || busy} onClick={() => setAssignOpen(true)}><UserPlus size={15} /> Assign to site manager</button>
          <button type="button" className="button button-ghost" disabled={!picked.some((p) => p.site_manager_id) || busy} onClick={() => unassign(picked.filter((p) => p.site_manager_id).map((p) => p.id))}><UserMinus size={15} /> Remove from site team</button>
        </div>
      </div>

      <div className="panel table-panel">
        {shown.length === 0 ? <Empty title="No employees found" description={people.length ? "Change the search or filter." : "Add employees on the Employees page first."} /> : (
          <div className="responsive-table">
            <table>
              <thead><tr><th className="w-8"><input type="checkbox" aria-label="Select all employees shown" checked={allPicked} onChange={toggleAll} /></th><th>Employee</th><th>Department</th><th>Site manager</th><th>Request</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={p.id}>
                    <td><input type="checkbox" aria-label={`Select ${p.full_name}`} checked={selected.has(p.id)} onChange={() => toggle(p.id)} /></td>
                    <td>
                      <span className="font-semibold">{p.full_name}</span>
                      {p.is_site_manager && <span className="status-badge status-booked ml-2">Site manager · {p.team_size}</span>}
                      <div className="table-subline">{p.employee_code}</div>
                    </td>
                    <td>{p.department ?? "—"}<div className="table-subline">{p.designation ?? ""}</div></td>
                    <td>{p.site_manager_name ?? <span className="opacity-60">Not assigned</span>}{p.assigned_at && <div className="table-subline">since {formatDate(p.assigned_at)}</div>}</td>
                    <td>{p.open_request_status ? <DemobStatusBadge status={p.open_request_status} /> : "—"}</td>
                    <td className="whitespace-nowrap"><div className="flex flex-wrap items-center gap-3">
                      <button type="button" className="table-action" disabled={busy} onClick={() => { setSelected(new Set([p.id])); setAssignOpen(true); }}>{p.site_manager_id ? "Change" : "Assign"}</button>
                      {p.site_manager_id && <button type="button" className="table-action table-action-danger" disabled={busy} onClick={() => unassign([p.id])}>Remove</button>}
                      <button type="button" className={`table-action ${p.is_site_manager ? "table-action-danger" : ""}`} disabled={busy} onClick={() => toggleManager(p)}>{p.is_site_manager ? "Remove as site manager" : "Make site manager"}</button>
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {assignOpen && (
        <AssignDialog
          people={people}
          employees={picked}
          onClose={() => setAssignOpen(false)}
          onDone={() => { setAssignOpen(false); setSelected(new Set()); onChanged(); }}
        />
      )}
    </>
  );
}

function AssignDialog({ people, employees, onClose, onDone }: { people: SitePerson[]; employees: SitePerson[]; onClose: () => void; onDone: () => void }) {
  const candidates = useMemo(() => {
    const chosen = new Set(employees.map((e) => e.id));
    return people.filter((p) => !chosen.has(p.id)).sort((a, b) => Number(b.is_site_manager) - Number(a.is_site_manager) || a.full_name.localeCompare(b.full_name));
  }, [people, employees]);
  const [managerId, setManagerId] = useState(candidates.find((c) => c.is_site_manager)?.id ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!managerId) { setError("Choose a site manager."); return; }
    setSaving(true); setError("");
    try {
      const n = await assignToSiteManager(managerId, employees.map((x) => x.id));
      const name = people.find((p) => p.id === managerId)?.full_name ?? "the site manager";
      toast.success(n === 0 ? `Already on ${name}'s team.` : `${n} employee${n === 1 ? "" : "s"} assigned to ${name}.`);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the assignment.");
    } finally {
      setSaving(false);
    }
  }

  const moving = employees.filter((x) => x.site_manager_id && x.site_manager_id !== managerId);
  return (
    <ModalPortal><div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="assign-title">
      <form className="confirm-dialog max-w-lg w-full text-left max-h-[90vh] overflow-y-auto" onSubmit={submit}>
        <button type="button" className="icon-button dialog-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <span className="card-kicker">SITE TEAM</span>
        <h2 id="assign-title">Assign {employees.length === 1 ? employees[0].full_name : `${employees.length} employees`}</h2>
        <p className="text-sm opacity-70 mt-2">{employees.slice(0, 8).map((x) => x.full_name).join(", ")}{employees.length > 8 ? ` and ${employees.length - 8} more` : ""}</p>
        <label className="field mt-4"><span>Site manager</span>
          <select value={managerId} onChange={(e) => setManagerId(e.target.value)} required>
            <option value="">Choose a site manager</option>
            {candidates.map((c) => <option key={c.id} value={c.id}>{c.full_name} ({c.employee_code}){c.is_site_manager ? ` · site manager, ${c.team_size} on team` : ""}</option>)}
          </select>
          <span className="text-xs opacity-70">Choosing someone who is not a site manager yet makes them one.</span>
        </label>
        {moving.length > 0 && <p className="text-xs mt-3" role="note">{moving.length} of them already have a site manager and will move to the new one.</p>}
        {error && <p className="text-sm text-red-600 mt-3" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="button button-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="button button-primary" disabled={saving}>{saving ? "Saving…" : "Assign"}</button>
        </div>
      </form>
    </div></ModalPortal>
  );
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------
function ActivityView({ rows, managers }: { rows: SiteActivity[]; managers: SitePerson[] }) {
  const [q, setQ] = useState("");
  const [manager, setManager] = useState("");
  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return rows.filter((a) => (!manager || a.site_manager_id === manager)
      && (!term || [a.employee_name, a.site_manager_name, a.actor_name, a.note, a.action.replace(/_/g, " ")].some((v) => (v ?? "").toLowerCase().includes(term))));
  }, [rows, q, manager]);
  return (
    <>
      <div className="panel p-4 flex flex-wrap gap-2 items-center">
        <div className="search-field flex-1 min-w-[200px] max-w-none"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Employee, person or note" aria-label="Search history" maxLength={80} /></div>
        <select aria-label="Site manager" value={manager} onChange={(e) => setManager(e.target.value)} className="button button-ghost">
          <option value="">Every site manager</option>
          {managers.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
        </select>
      </div>
      <div className="panel table-panel">
        <ActivityList rows={shown} emptyText="Assignments, requests and decisions are recorded here." />
      </div>
    </>
  );
}

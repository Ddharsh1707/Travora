import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Building2, ClipboardList, Crown, Plus, Search, Send, UserMinus, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import ModalPortal from "../../components/ModalPortal";
import { useLiveRefresh } from "../../lib/data/reports";
import {
  DEMOB_DESTINATIONS, ROUTE_LABEL, filterRequests, getSiteTeam, listDemobRequests, listSiteActivity, replyDemobilization, requestTitle, submitSiteRequest, withdrawDemobilization,
  type DemobRequest, type DemobStatus, type RequestType, type SiteActivity, type TeamMember,
} from "../../lib/data/siteManagers";
import { Empty, ErrorNotice, Loading, PageHeader, Stat, formatDate } from "./common";
import { ActivityList, DemobDetails, DemobStatusBadge, RouteBadge } from "./SiteParts";
import { SiteTickets } from "./SiteTickets";
import { SiteManagerProjectsCard } from "./SiteManagerProjects";
import { submitTicketSiteRequest, type SiteTrip } from "../../lib/data/ticketSiteTeam";
import { NewTripRequestDialog } from "./NewTripRequestDialog";

export type SiteTab = "team" | "requests" | "activity" | "tickets";
type Tab = SiteTab;

/**
 * The site manager portal: the employees the Travel Desk or the Director
 * assigned to them, their requests (demobilization or other) and what happened
 * to them. The database only ever returns this site manager's own team and
 * requests. The portal's menu opens it on a tab (`initialTab`).
 */
export default function SiteTeam({ name, profileId, initialTab = "team" }: { name: string; profileId?: string; initialTab?: SiteTab }) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [requests, setRequests] = useState<DemobRequest[]>([]);
  const [activity, setActivity] = useState<SiteActivity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notManager, setNotManager] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [requestFor, setRequestFor] = useState<TeamMember[] | null>(null);
  // A Demobilize or Other request started from a ticket (Tickets tab).
  const [ticketAction, setTicketAction] = useState<{ member: TeamMember; type: RequestType; trip: string } | null>(null);
  const [ticketsKey, setTicketsKey] = useState(0);
  // The site manager's own trip: the same form employees use on My travel requests.
  const [tripOpen, setTripOpen] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const [t, r, a] = await Promise.all([getSiteTeam(), listDemobRequests(), listSiteActivity(200)]);
      setTeam(t); setRequests(r); setActivity(a); setNotManager(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not load your site team.";
      if (/permission/i.test(message)) setNotManager(true); else setError(message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(["demobilization_requests", "site_manager_assignments"], load, !notManager);

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return team.filter((m) => !term || [m.full_name, m.employee_code, m.department, m.designation, m.project_name, m.work_location].some((v) => (v ?? "").toLowerCase().includes(term)));
  }, [team, q]);
  const selectable = shown.filter((m) => !m.open_request_id);
  const picked = team.filter((m) => selected.has(m.id) && !m.open_request_id);
  const allPicked = selectable.length > 0 && selectable.every((m) => selected.has(m.id));
  const toggle = (id: string) => setSelected((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const toggleAll = () => setSelected(allPicked ? new Set() : new Set(selectable.map((m) => m.id)));

  const open = requests.filter((r) => r.status === "pending" || r.status === "more_info");
  const needAnswer = requests.filter((r) => r.status === "more_info").length;
  const openRoute = (id: string | null) => (id ? requests.find((r) => r.id === id)?.route : undefined);
  function startTicketAction(trip: SiteTrip, type: RequestType) {
    const member = team.find((m) => m.id === trip.employee_id);
    if (!member) { toast.error(`${trip.employee_name} is no longer on your team.`); return; }
    setTicketAction({ member, type, trip: trip.travel_request_id });
  }

  if (notManager) {
    return (
      <div className="page-stack animate-page">
        <PageHeader eyebrow="SITE MANAGER" title="My site team" />
        <div className="panel"><Empty title="You are not a site manager" description="The Travel Desk or the Director can make you a site manager and assign employees to you." /></div>
      </div>
    );
  }

  return (
    <div className="page-stack animate-page">
      <PageHeader
        eyebrow="SITE MANAGER"
        title="My site team"
        description={`${name ? `${name.split(" ")[0]}, these` : "These"} are the employees the Travel Desk assigned to you. Select employees and send a request. For each request you choose where it goes: MD/Director or Travel Desk.`}
        actions={profileId ? <button type="button" className="button button-primary" onClick={() => setTripOpen(true)}><Plus size={16} /> New travel request</button> : undefined}
      />
      {tripOpen && profileId && <NewTripRequestDialog profileId={profileId} onClose={() => setTripOpen(false)} />}
      {error && <ErrorNotice message={error} onRetry={load} />}
      <SiteManagerProjectsCard name={name} />

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Stat label="On my team" value={String(team.length)} />
        <Stat label="Open requests" value={String(open.length)} detail="Waiting for a review" />
        <Stat label="Need your answer" value={String(needAnswer)} detail="More information asked" />
        <Stat label="Approved" value={String(requests.filter((r) => r.status === "approved").length)} />
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Site team views">
        {([["team", "My team"], ["tickets", "Tickets"], ["requests", `My requests${needAnswer ? ` (${needAnswer} to answer)` : ""}`], ["activity", "History"]] as const).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={`button ${tab === k ? "button-primary" : "button-ghost"}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {loading ? <div className="panel"><Loading /></div> : tab === "team" ? (
        <>
          <div className="panel p-4 flex flex-wrap gap-2 items-center">
            <div className="search-field flex-1 min-w-[200px] max-w-none"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, ID, department or project" aria-label="Search my team" maxLength={80} /></div>
            <strong className="text-sm">{picked.length ? `${picked.length} selected` : ""}</strong>
            <button type="button" className="button button-primary" disabled={!picked.length} onClick={() => setRequestFor(picked)}><Send size={15} /> Send request</button>
          </div>
          <div className="panel table-panel">
            {shown.length === 0 ? <Empty title={team.length ? "No employees match" : "No employees assigned yet"} description={team.length ? "Change the search." : "The Travel Desk or the Director assigns employees to your team."} /> : (
              <div className="responsive-table">
                <table>
                  <thead><tr><th className="w-8"><input type="checkbox" aria-label="Select all employees shown" checked={allPicked} disabled={!selectable.length} onChange={toggleAll} /></th><th>Employee</th><th>Department</th><th>Project / location</th><th>Request</th><th><span className="sr-only">Actions</span></th></tr></thead>
                  <tbody>
                    {shown.map((m) => (
                      <tr key={m.id} className={m.active ? "" : "opacity-60"}>
                        <td><input type="checkbox" aria-label={`Select ${m.full_name}`} checked={selected.has(m.id) && !m.open_request_id} disabled={!!m.open_request_id} onChange={() => toggle(m.id)} /></td>
                        <td><span className="font-semibold">{m.full_name}</span><div className="table-subline">{m.employee_code} · on team since {formatDate(m.assigned_at)}</div></td>
                        <td>{m.department ?? "—"}<div className="table-subline">{m.designation ?? ""}</div></td>
                        <td>{m.project_name ?? "—"}<div className="table-subline">{m.work_location ?? ""}</div></td>
                        <td>{m.open_request_status ? <><DemobStatusBadge status={m.open_request_status} />{openRoute(m.open_request_id) && <div className="table-subline">Sent to {ROUTE_LABEL[openRoute(m.open_request_id)!]}</div>}</> : m.last_decision ? <span className="text-xs opacity-70">Last request: <DemobStatusBadge status={m.last_decision} /></span> : "—"}</td>
                        <td className="whitespace-nowrap">{!m.open_request_id && <button type="button" className="table-action" onClick={() => setRequestFor([m])}>Send request</button>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : tab === "tickets" ? (
        <SiteTickets onAction={startTicketAction} reloadKey={ticketsKey} />
      ) : tab === "requests" ? (
        <MyRequests requests={requests} onChanged={load} />
      ) : (
        <div className="panel table-panel"><ActivityList rows={activity} emptyText="Your assignments, requests and their decisions appear here." /></div>
      )}

      {requestFor && (
        <RequestDialog
          members={requestFor}
          onClose={() => setRequestFor(null)}
          onDone={() => { setRequestFor(null); setSelected(new Set()); setTab("requests"); void load(); }}
        />
      )}

      {ticketAction && (
        <RequestDialog
          members={[ticketAction.member]}
          initialType={ticketAction.type}
          travelRequestId={ticketAction.trip}
          onClose={() => setTicketAction(null)}
          onDone={() => { setTicketAction(null); setTicketsKey((k) => k + 1); void load(); }}
        />
      )}
    </div>
  );
}

function MyRequests({ requests, onChanged }: { requests: DemobRequest[]; onChanged: () => void }) {
  const [status, setStatus] = useState<DemobStatus | "open" | "all">("all");
  const [q, setQ] = useState("");
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const shown = useMemo(() => filterRequests(requests, { status, q }), [requests, status, q]);

  async function act(id: string, action: () => Promise<void>, done: string) {
    setBusy(id);
    try { await action(); toast.success(done); } catch (err) { toast.error(err instanceof Error ? err.message : "Could not save."); } finally { setBusy(null); onChanged(); }
  }

  return (
    <>
      <div className="panel p-4 flex flex-wrap gap-2 items-center">
        {([["all", "All"], ["open", "Open"], ["more_info", "Need my answer"], ["approved", "Approved"], ["rejected", "Rejected"], ["withdrawn", "Withdrawn"]] as const).map(([k, label]) => (
          <button key={k} type="button" className={`button ${status === k ? "button-primary" : "button-ghost"}`} aria-pressed={status === k} onClick={() => setStatus(k)}>{label}</button>
        ))}
        <div className="search-field flex-1 min-w-[200px] max-w-none"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Employee or reason" aria-label="Search my requests" maxLength={80} /></div>
      </div>
      {shown.length === 0 ? <div className="panel"><Empty title="No requests" description={requests.length ? "No requests match this filter." : "Select employees on “My team” and send a request."} /></div> : (
        <div className="grid gap-3">
          {shown.map((r) => (
            <article key={r.id} className="panel p-4 grid gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{r.employee_name}</span>
                <span className="text-xs opacity-60">{r.employee_code ?? ""} · {requestTitle(r)} · sent {formatDate(r.submitted_at)}</span>
                <span className="ml-auto flex flex-wrap gap-2"><RouteBadge route={r.route} /><DemobStatusBadge status={r.status} /></span>
              </div>
              <DemobDetails r={r} forManager />
              {r.status === "more_info" && (
                <div className="grid gap-2 md:grid-cols-[1fr_auto] md:items-end border-t pt-3" style={{ borderColor: "var(--line)" }}>
                  <label className="field m-0"><span>Your answer for the {ROUTE_LABEL[r.route]}</span>
                    <input value={replies[r.id] ?? ""} onChange={(e) => setReplies((x) => ({ ...x, [r.id]: e.target.value }))} maxLength={2000} placeholder="Answer their question" />
                  </label>
                  <button type="button" className="button button-primary" disabled={busy === r.id} onClick={() => act(r.id, () => replyDemobilization(r.id, replies[r.id] ?? ""), `Answer sent. The request is back with the ${ROUTE_LABEL[r.route]}.`)}><Send size={15} /> Send answer</button>
                </div>
              )}
              {(r.status === "pending" || r.status === "more_info") && (
                <div className="flex justify-end">
                  <button type="button" className="table-action table-action-danger" disabled={busy === r.id} onClick={() => { if (window.confirm(`Withdraw the request for ${r.employee_name}?`)) void act(r.id, () => withdrawDemobilization(r.id), "Request withdrawn."); }}><Undo2 size={12} className="inline" /> Withdraw</button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </>
  );
}

const DESTINATIONS: Record<"director" | "admin_desk", { title: string; detail: string; icon: typeof Crown }> = {
  director: { title: "Send to MD/Director", detail: "Only the MD/Director decides it.", icon: Crown },
  admin_desk: { title: "Send to Travel Desk", detail: "The Travel Desk decides it.", icon: Building2 },
};

const TYPES: Array<{ key: RequestType; title: string; detail: string; icon: typeof UserMinus }> = [
  { key: "demobilization", title: "Demobilization", detail: "Ask for the employee to be demobilized from the site.", icon: UserMinus },
  { key: "other", title: "Other", detail: "Anything else: type what you need below.", icon: ClipboardList },
];

function RequestDialog({ members, onClose, onDone, initialType, travelRequestId }: { members: TeamMember[]; onClose: () => void; onDone: () => void; initialType?: RequestType; travelRequestId?: string }) {
  const [type, setType] = useState<RequestType | "">(initialType ?? "");
  const [route, setRoute] = useState<"director" | "admin_desk" | "">("");
  const ready = !!type && !!route;
  const [label, setLabel] = useState("");
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [common, setCommon] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function useForAll() {
    if (!common.trim()) return;
    setReasons(Object.fromEntries(members.map((m) => [m.id, common])));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!type) { setError("Choose the type of request."); return; }
    if (!route) { setError("Choose where to send it: MD/Director or Travel Desk."); return; }
    setSaving(true); setError("");
    try {
      const items = members.map((m) => ({ employee_id: m.id, reason: reasons[m.id] ?? "" }));
      const n = travelRequestId
        ? await submitTicketSiteRequest(type, label, items, route, travelRequestId)
        : await submitSiteRequest(type, label, items, route);
      toast.success(`${n} request${n === 1 ? "" : "s"} sent to the ${ROUTE_LABEL[route]}.`);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the request.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalPortal><div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="demob-title">
      <form className="confirm-dialog max-w-xl w-full text-left max-h-[90vh] overflow-y-auto" onSubmit={submit}>
        <button type="button" className="icon-button dialog-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <span className="card-kicker">SITE REQUEST</span>
        <h2 id="demob-title">Send a request for {members.length === 1 ? members[0].full_name : `${members.length} employees`}</h2>
        <p className="text-sm opacity-70 mt-2">Each request goes only to the team you choose: the MD/Director or the Travel Desk. Nobody is removed or switched off until a reviewer acts on it.</p>

        <fieldset className="mt-4 grid gap-2 sm:grid-cols-2">
          <legend className="text-sm font-semibold mb-2">Type of request</legend>
          {TYPES.map(({ key, title, detail, icon: Icon }) => (
            <label key={key} className="panel p-3 flex items-start gap-2 cursor-pointer" style={type === key ? { borderColor: "var(--saffron)", background: "var(--saffron-soft)" } : undefined}>
              <input type="radio" name="site-request-type" className="mt-1" checked={type === key} onChange={() => setType(key)} />
              <span className="min-w-0"><strong className="flex items-center gap-1 text-sm"><Icon size={14} /> {title}</strong><span className="block text-xs opacity-70 mt-1">{detail}</span></span>
            </label>
          ))}
        </fieldset>

        {type && (
          <fieldset className="mt-4 grid gap-2 sm:grid-cols-2">
            <legend className="text-sm font-semibold mb-2">Where should it go?</legend>
            {DEMOB_DESTINATIONS.map((key) => {
              const { title, detail, icon: Icon } = DESTINATIONS[key];
              return (
                <label key={key} className="panel p-3 flex items-start gap-2 cursor-pointer" style={route === key ? { borderColor: "var(--saffron)", background: "var(--saffron-soft)" } : undefined}>
                  <input type="radio" name="site-request-destination" className="mt-1" checked={route === key} onChange={() => setRoute(key)} required />
                  <span className="min-w-0"><strong className="flex items-center gap-1 text-sm"><Icon size={14} /> {title}</strong><span className="block text-xs opacity-70 mt-1">{detail}</span></span>
                </label>
              );
            })}
          </fieldset>
        )}

        {type === "other" && (
          <label className="field mt-4"><span>What is the request?</span>
            <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} required minLength={2} placeholder="e.g. Transfer to Vizag site, leave, accommodation" autoFocus />
          </label>
        )}

        {members.length > 1 && (
          <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end mt-4">
            <label className="field m-0"><span>Same reason for everyone (optional)</span>
              <input value={common} onChange={(e) => setCommon(e.target.value)} maxLength={2000} placeholder="e.g. Piping scope at Kakinada finished" />
            </label>
            <button type="button" className="button button-ghost" onClick={useForAll} disabled={!common.trim()}>Use for all</button>
          </div>
        )}

        <div className="grid gap-3 mt-4">
          {members.map((m) => (
            <label key={m.id} className="field m-0"><span>Reason for {m.full_name} ({m.employee_code})</span>
              <textarea rows={2} value={reasons[m.id] ?? ""} onChange={(e) => setReasons((r) => ({ ...r, [m.id]: e.target.value }))} maxLength={2000} required minLength={5} placeholder={type === "other" ? "Explain the request" : "Why should this employee be demobilized?"} />
            </label>
          ))}
        </div>

        {error && <p className="text-sm text-red-600 mt-3" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="button button-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="button button-primary" disabled={saving || !ready}>{saving ? "Sending…" : !type ? "Choose the type" : !ready ? "Choose where to send" : "Send request"}</button>
        </div>
      </form>
    </div></ModalPortal>
  );
}

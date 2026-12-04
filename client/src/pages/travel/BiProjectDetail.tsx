import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ClipboardList, Download, Receipt, FileSpreadsheet, FileText, Pencil, Search, X } from "lucide-react";
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Link } from "wouter";
import {
  KIND_LABEL, STATUS_LABEL, fillMonthGaps, getProjectDetail, updateProject, useBiFilters,
  type BiFilters, type Project, type ProjectDetail, type ProjectKind, type ProjectStatus,
} from "../../lib/data/bi";
import { monthLabel } from "../../lib/data/reports";
import { recordReportGenerated } from "../../lib/data/travel";
import { getProjectClaims, getProjectRequests, getSheetProjectTrips, type ProjectClaim } from "../../lib/data/sheetProjects";
import type { TravelRequest } from "../../lib/data/travel";
import { CATEGORY_LABELS } from "../../lib/data/expenses";
import { buildProjectTeamReport, describeTeamFilters, groupSheetProjects, projectDetailFromTrips } from "../../lib/projectTeamReport";
import { exportToCsv } from "../../utils/exportCsv";
import BiFilterBar from "./BiFilterBar";
import { BI_PALETTE, CostCell, DataQuality, Kpi, Panel, ShareBar, compact, count, dateRange, plural } from "./BiParts";
import { ProjectStatusPill } from "./BiProjects";
import { Empty, ErrorNotice, Loading, PageHeader, formatDate, formatMoney, labelFor, routeLabel } from "./common";
import { listProjectMembers, membersOf, type ProjectMember } from "../../lib/data/personProjects";
import { useLiveRefresh } from "../../lib/data/reports";
import { ProjectPeople } from "./ProjectPeople";
import ModalPortal from "../../components/ModalPortal";

type SheetInfo = { name: string; spellings: string[]; claims: ProjectClaim[]; requests: TravelRequest[] };

/** Loads one project named in the sheets (by its key), with its claims and requests. */
async function loadSheetProject(key: string, filters: BiFilters): Promise<{ detail: ProjectDetail; info: SheetInfo }> {
  const [trips, claims, requests] = await Promise.all([
    getSheetProjectTrips(filters),
    getProjectClaims(key, filters).catch(() => [] as ProjectClaim[]),
    getProjectRequests(key, filters).catch(() => [] as TravelRequest[]),
  ]);
  const found = groupSheetProjects(trips).find((p) => p.key === key);
  const fallback = claims[0]?.project_name ?? requests[0]?.project_name ?? key.replace(/\b\w/g, (c) => c.toUpperCase());
  return {
    detail: found?.detail ?? projectDetailFromTrips([]),
    info: { name: found?.name ?? fallback.trim(), spellings: found?.spellings ?? [], claims, requests },
  };
}

/**
 * One project: who worked on it, where and when they travelled, and every
 * booking behind the totals. Opened by id (a saved project, or the bookings
 * linked to no project) or by the project name from the sheets (sheetKey),
 * which also lists the claims and travel requests made for it.
 */
export default function BiProjectDetail({ projectId, sheetKey = null, isCeo }: { projectId: string | null; sheetKey?: string | null; isCeo: boolean }) {
  const [filters, setFilters] = useBiFilters();
  const [data, setData] = useState<ProjectDetail | null>(null);
  const [sheet, setSheet] = useState<SheetInfo | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<"" | "xlsx" | "pdf">("");
  // People whose project this is (Employees → Manage & logins).
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const loadMembers = useCallback(() => { listProjectMembers().then(setMembers).catch(() => setMembers([])); }, []);
  useEffect(() => { loadMembers(); }, [loadMembers]);
  useLiveRefresh(["profiles", "projects"], loadMembers);

  const load = useCallback(() => {
    setLoading(true);
    setError("");
    const job = sheetKey
      ? loadSheetProject(sheetKey, filters).then(({ detail, info }) => { setData(detail); setSheet(info); })
      : getProjectDetail(projectId, filters).then(setData);
    job
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load the project."))
      .finally(() => setLoading(false));
  }, [projectId, sheetKey, filters]);
  useEffect(() => load(), [load]);
  // A trip or saving changed on the Travel Desk: the figures follow straight away.
  useLiveRefresh(["travel_records"], load);

  const cur = data?.base_currency ?? "INR";
  const months = useMemo(() => fillMonthGaps(data?.monthly ?? []).map((m) => ({ ...m, label: monthLabel(m.month) })), [data]);
  const ledger = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = data?.ledger ?? [];
    if (!q) return all;
    return all.filter((r) => `${r.full_name} ${r.employee_code} ${r.origin ?? ""} ${r.destination ?? ""} ${r.booking_reference ?? ""} ${r.provider ?? ""} ${r.project_raw ?? ""} ${r.purpose ?? ""}`.toLowerCase().includes(q));
  }, [data, query]);

  const p = data?.project ?? null;
  const team = useMemo(() => (sheetKey || projectId ? membersOf(members, { id: projectId, key: sheetKey, name: p?.name }) : []), [members, sheetKey, projectId, p]);
  // A project with people but no travel yet takes its name as typed on the employee form.
  const title = sheetKey ? (sheet?.spellings.length ? sheet.name : team[0]?.project_name ?? sheet?.name ?? "Project") : projectId ? p?.name ?? "Project" : "Travel not linked to a project";
  const claimTotal = useMemo(() => (sheet?.claims ?? []).reduce((s, c) => s + Number(c.counted || 0), 0), [sheet]);
  const aliases = sheetKey ? (sheet?.spellings.length ?? 0) > 1 ? sheet!.spellings : [] : data?.aliases ?? [];

  async function teamReport(format: "xlsx" | "pdf") {
    if (!data) return;
    setBusy(format);
    try {
      await downloadTeamReport(data, title, filters, format);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the report.");
    } finally {
      setBusy("");
    }
  }

  function download() {
    if (!data) return;
    exportToCsv(`project_${title.replace(/[^a-z0-9]+/gi, "_").toLowerCase()}`,
      ["Travel date", "Return date", "Employee ID", "Employee", "Type", "From", "To", "Provider", "PNR / reference", "Status",
        "Project", "Purpose", "Cost", "Currency", "Cost status", "Cost lines", "Sheet", "Savings", "How it was saved"],
      ledger.map((r) => [r.departure_date, r.return_date ?? "", r.employee_code, r.full_name, labelFor(r.category), r.origin ?? "", r.destination ?? "",
        r.provider ?? "", r.booking_reference ?? "", r.status, r.project_raw ?? "", r.purpose ?? "", r.amount ?? "", r.currency, r.cost_state, r.cost_lines, r.source_sheet ?? "",
        r.savings_amount ?? "", r.savings_reason ?? ""]));
    void recordReportGenerated("project_detail").catch(() => undefined);
  }

  const details = p ? [p.code && `Code ${p.code}`, p.client && `Client: ${p.client}`, p.site && `Site: ${p.site}`, p.country, p.start_date && `Started ${formatDate(p.start_date)}`, p.end_date && `Ended ${formatDate(p.end_date)}`].filter(Boolean).join(" · ") : "";

  return (
    <div className="page-stack animate-page">
      <Link href="/travel/bi/projects" className="text-xs inline-flex items-center gap-1 hover:underline"><ArrowLeft size={13} /> Project Intelligence</Link>
      <PageHeader
        eyebrow={p ? KIND_LABEL[p.kind].toUpperCase() : "PROJECT INTELLIGENCE"}
        title={title}
        description={sheetKey
          ? "Everything recorded under this project: the team, their trips and bookings, expense claims and travel requests."
          : projectId
          ? details || (isCeo ? "No client, site or dates recorded yet. Use Edit details to add them." : "No client, site or dates recorded yet.")
          : "Bookings whose sheet had no project name, or a name that is not linked to a project yet."}
        actions={<>
          {p && <ProjectStatusPill status={p.status} />}
          {p && isCeo && <button type="button" className="button button-ghost" onClick={() => setEditing(true)}><Pencil size={14} /> Edit details</button>}
          <button type="button" className="button button-primary" onClick={() => void teamReport("xlsx")} disabled={!data?.ledger.length || !!busy} title="Everyone who worked on this project, with their bookings"><FileSpreadsheet size={14} /> {busy === "xlsx" ? "Creating…" : "Team report (Excel)"}</button>
          <button type="button" className="button button-ghost" onClick={() => void teamReport("pdf")} disabled={!data?.ledger.length || !!busy}><FileText size={14} /> {busy === "pdf" ? "Creating…" : "Team report (PDF)"}</button>
          <button type="button" className="button button-ghost" onClick={download} disabled={!data?.ledger.length}><Download size={14} /> Bookings CSV</button>
        </>}
      />
      {aliases.length > 0 && (
        <p className="text-xs opacity-80">{sheetKey ? "Written in the sheets as" : "Spellings in the travel sheets linked to this project"}: {aliases.map((a) => <span key={a} className="bi-tag mr-1">{a}</span>)}</p>
      )}
      <ProjectPeople members={team} />
      <BiFilterBar filters={filters} onChange={setFilters} hide={["project"]} />
      {error && <ErrorNotice message={error} onRetry={load} />}
      {loading && !data && <Loading label="Loading the project…" />}

      {data && (data.kpis.bookings === 0 ? (
        <Empty title="No travel for this project" description={sheetKey ? "No bookings in the uploaded sheets name this project for these filters." : "No bookings match these filters."} />
      ) : (
        <div className={`page-stack ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
          {sheetKey && sheet && (
            <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
              <Kpi label="Total spend" value={formatMoney(data.kpis.spend + claimTotal, cur)} detail={`Travel ${formatMoney(data.kpis.spend, cur)} + claims ${formatMoney(claimTotal, cur)}`} />
              <Kpi label="Team" value={count(data.kpis.travellers)} detail="People who travelled on it" />
              <Kpi label="Expense claims" value={count(sheet.claims.length)} detail={sheet.claims.length ? `${formatMoney(claimTotal, cur)} counted` : "None tagged with this project"} />
              <Kpi label="Travel requests" value={count(sheet.requests.length)} detail={`${sheet.requests.filter((r) => r.status === "pending").length} waiting`} />
            </div>
          )}
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <Kpi label="Travel spend" value={formatMoney(data.kpis.spend, cur)} detail={data.kpis.costed_bookings ? `${formatMoney(data.kpis.spend / data.kpis.costed_bookings, cur)} per costed booking` : "No costs recorded"} />
            <Kpi label="Bookings" value={count(data.kpis.bookings)} detail={dateRange(data.kpis.first_date, data.kpis.last_date)} />
            <Kpi label="Travellers" value={count(data.kpis.travellers)} />
            <Kpi label="Places" value={count(data.kpis.places)} detail="Distinct destinations" />
          </div>
          <DataQuality kpis={data.kpis} currency={cur} others={data.other_currencies} />
          {data.kpis.savings !== undefined && <ProjectSavings data={data} currency={cur} />}

          <div className="grid gap-4 lg:grid-cols-3">
            <Panel title="Travel by month" note={`Spend in ${cur} (bars), bookings (line)`} className="lg:col-span-2">
              <ResponsiveContainer width="100%" height={240}>
                <ComposedChart data={months} margin={{ left: 0, right: 8, top: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--line)" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--ink-soft)" }} />
                  <YAxis yAxisId="s" tick={{ fontSize: 11, fill: "var(--ink-soft)" }} tickFormatter={(v: number) => compact.format(v)} width={48} />
                  <YAxis yAxisId="b" orientation="right" tick={{ fontSize: 11, fill: "var(--ink-soft)" }} width={32} allowDecimals={false} />
                  <Tooltip formatter={(v: number, name: string) => (name === "Spend" ? formatMoney(v, cur) : count(v))} />
                  <Bar yAxisId="s" dataKey="spend" name="Spend" fill="var(--saffron)" radius={[4, 4, 0, 0]} maxBarSize={56} />
                  <Line yAxisId="b" dataKey="bookings" name="Bookings" stroke="var(--blue)" strokeWidth={2} dot={{ r: 3 }} />
                </ComposedChart>
              </ResponsiveContainer>
            </Panel>
            <Panel title="By travel type">
              <ul className="grid gap-3 mt-2">
                {data.categories.map((c, i) => (
                  <li key={c.category} className="text-sm">
                    <div className="flex justify-between gap-2"><span>{labelFor(c.category)} <span className="opacity-60">· {c.bookings}</span></span><strong>{formatMoney(c.spend, cur)}</strong></div>
                    <ShareBar value={Number(c.spend)} max={Number(data.categories[0]?.spend ?? 0)} color={BI_PALETTE[i % BI_PALETTE.length]} />
                  </li>
                ))}
              </ul>
              {data.purposes.some((x) => x.purpose !== "Not recorded") && (
                <>
                  <h3 className="card-kicker mt-4 mb-1">Purpose (as written in the sheet)</h3>
                  <ul className="text-sm grid gap-1">
                    {data.purposes.map((x) => <li key={x.purpose} className="flex justify-between gap-2"><span>{x.purpose}</span><span className="opacity-70">{x.bookings}</span></li>)}
                  </ul>
                </>
              )}
            </Panel>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title={sheetKey ? "Team" : "Who travelled"} note="Open a name for that person's full travel history">
              <table className="bi-table">
                <thead><tr><th>Employee</th><th className="text-right">Bookings</th><th className="text-right">Spend</th>{data.kpis.savings !== undefined && <th className="text-right">Savings</th>}<th>Travel</th></tr></thead>
                <tbody>
                  {data.employees.map((e) => (
                    <tr key={e.employee_id}>
                      <td><Link href={`/travel/employees/${e.employee_id}`} className="font-semibold hover:underline">{e.full_name}</Link><div className="table-subline">{e.department}</div></td>
                      <td className="text-right">{e.bookings}{e.without_cost > 0 && <div className="table-subline">{e.without_cost} without cost</div>}</td>
                      <td className="text-right">{formatMoney(e.spend, cur)}</td>
                      {data.kpis.savings !== undefined && <td className="text-right">{e.savings ? formatMoney(e.savings, cur) : <span className="opacity-60">—</span>}</td>}
                      <td className="text-xs whitespace-nowrap">{dateRange(e.first_date, e.last_date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
            <div className="grid gap-4">
              <Panel title="Routes">
                {data.routes.length === 0 ? <p className="text-sm opacity-70">No routes recorded (hotel stays and cabs have a place only).</p> : (
                  <table className="bi-table">
                    <thead><tr><th>Route</th><th className="text-right">Bookings</th><th className="text-right">Spend</th></tr></thead>
                    <tbody>{data.routes.map((r) => <tr key={`${r.origin}-${r.destination}`}><td>{routeLabel(r.origin, r.destination)}</td><td className="text-right">{r.bookings}</td><td className="text-right">{formatMoney(r.spend, cur)}</td></tr>)}</tbody>
                  </table>
                )}
              </Panel>
              <Panel title="Airlines, hotels and providers">
                <table className="bi-table">
                  <thead><tr><th>Provider</th><th className="text-right">Bookings</th><th className="text-right">Spend</th></tr></thead>
                  <tbody>{data.providers.map((v) => <tr key={`${v.provider}-${v.category}`}><td>{v.provider}<div className="table-subline">{labelFor(v.category)}</div></td><td className="text-right">{v.bookings}</td><td className="text-right">{formatMoney(v.spend, cur)}</td></tr>)}</tbody>
                </table>
              </Panel>
            </div>
          </div>

          {sheetKey && sheet && <ProjectClaimsAndRequests claims={sheet.claims} requests={sheet.requests} currency={cur} />}

          <div className="panel table-panel">
            <div className="table-toolbar flex-wrap">
              <div>
                <h2 className="section-heading">Every booking behind these figures</h2>
                <p className="text-xs opacity-70">
                  {plural(data.ledger_total, "booking")}{data.ledger_total > data.ledger.length ? ` (showing the latest ${data.ledger.length}; download for all)` : ""}.
                </p>
              </div>
              <label className="toolbar-filters relative">
                <Search size={14} className="absolute left-2 top-1/2 -translate-y-1/2 opacity-60" aria-hidden />
                <input type="search" className="pl-7" placeholder="Search name, place, PNR or provider" aria-label="Search bookings" value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
            </div>
            <div className="responsive-table">
              <table>
                <thead><tr><th>Date</th><th>Traveller</th><th>Trip</th><th>Provider / PNR</th><th>Project</th><th className="text-right">Cost</th>{data.kpis.savings !== undefined && <th>Saved</th>}</tr></thead>
                <tbody>
                  {ledger.map((r) => (
                    <tr key={r.id}>
                      <td className="whitespace-nowrap">{formatDate(r.departure_date)}{r.return_date && r.return_date !== r.departure_date && <div className="table-subline">to {formatDate(r.return_date)}</div>}</td>
                      <td><Link href={`/travel/employees/${r.employee_id}`} className="hover:underline">{r.full_name}</Link><div className="table-subline">{r.employee_code}</div></td>
                      <td>{routeLabel(r.origin, r.destination)}<div className="table-subline">{labelFor(r.category)}{r.status !== "completed" && r.status !== "confirmed" ? ` · ${r.status.replace(/_/g, " ")}` : ""}</div></td>
                      <td>{r.provider ?? "—"}<div className="table-subline">{r.booking_reference ?? ""}</div></td>
                      <td className="text-xs">{r.project_raw ? `“${r.project_raw}”` : <span className="opacity-60">No project</span>}{r.purpose && <div className="table-subline">{r.purpose}</div>}{r.source_sheet && <div className="table-subline">Sheet: {r.source_sheet}</div>}</td>
                      <td className="text-right whitespace-nowrap"><CostCell amount={r.amount} currency={r.currency} state={r.cost_state} status={r.status} />{r.cost_lines > 1 && <div className="table-subline">{r.cost_lines} charges</div>}</td>
                      {data.kpis.savings !== undefined && <td className="text-xs">{r.savings_amount ? <><strong>{formatMoney(r.savings_amount, r.currency)}</strong>{r.savings_reason && <div className="table-subline">{r.savings_reason}</div>}</> : <span className="opacity-60">—</span>}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ))}
      {sheetKey && sheet && data?.kpis.bookings === 0 && <ProjectClaimsAndRequests claims={sheet.claims} requests={sheet.requests} currency={cur} />}
      {editing && p && <EditProjectDialog project={p} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load(); }} />}
    </div>
  );
}

/** Money the Travel Desk saved on this project's trips, and how. */
function ProjectSavings({ data, currency }: { data: ProjectDetail; currency: string }) {
  const saved = data.ledger.filter((r) => Number(r.savings_amount ?? 0) > 0);
  const total = data.kpis.savings ?? 0;
  const spend = data.kpis.spend;
  // What the trips would have cost without the savings.
  const share = spend + total > 0 ? Math.round((total / (spend + total)) * 1000) / 10 : 0;
  return (
    <Panel title="Savings" note="Typed by the Travel Desk on each trip, with how the money was saved">
      {saved.length === 0 ? (
        <p className="text-sm opacity-70">No savings recorded for this project yet. Add one on the Travel Desk: open a trip, then fill in Savings and How was it saved?</p>
      ) : (
        <>
          <div className="grid gap-3 grid-cols-1 sm:grid-cols-3 mb-3">
            <Kpi label="Total saved" value={formatMoney(total, currency)} detail={share ? `${share}% of what these trips would have cost` : undefined} />
            <Kpi label="Trips with a saving" value={count(data.kpis.saved_bookings ?? saved.length)} detail={`of ${count(data.kpis.bookings)} bookings`} />
            <Kpi label="People" value={count(new Set(saved.map((r) => r.employee_id)).size)} detail="Whose trips saved money" />
          </div>
          <table className="bi-table">
            <thead><tr><th>Date</th><th>Traveller</th><th>Trip</th><th className="text-right">Saved</th><th>How it was saved</th></tr></thead>
            <tbody>
              {saved.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap">{formatDate(r.departure_date)}</td>
                  <td><Link href={`/travel/employees/${r.employee_id}`} className="hover:underline">{r.full_name}</Link><div className="table-subline">{r.employee_code}</div></td>
                  <td>{routeLabel(r.origin, r.destination)}<div className="table-subline">{labelFor(r.category)}{r.status === "cancelled" ? " · cancelled, not counted" : ""}</div></td>
                  <td className="text-right whitespace-nowrap font-semibold">{formatMoney(Number(r.savings_amount), r.currency)}</td>
                  <td>{r.savings_reason ?? <span className="opacity-60">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Panel>
  );
}

const REQUEST_STATUS: Record<string, string> = { pending: "Waiting", approved: "Approved", rejected: "Rejected", cancelled: "Cancelled", booked: "Booked", completed: "Completed" };

/** Claims and travel requests tagged with the project. */
function ProjectClaimsAndRequests({ claims, requests, currency }: { claims: ProjectClaim[]; requests: TravelRequest[]; currency: string }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="Expense claims" note="Claims employees tagged with this project">
        {claims.length === 0 ? <p className="text-sm opacity-70 inline-flex items-center gap-2"><Receipt size={14} aria-hidden /> No claims for this project.</p> : (
          <table className="bi-table">
            <thead><tr><th>Date</th><th>Employee</th><th>Claim</th><th className="text-right">Amount</th></tr></thead>
            <tbody>
              {claims.slice(0, 50).map((c) => (
                <tr key={c.id}>
                  <td className="whitespace-nowrap">{formatDate(c.spend_date)}</td>
                  <td><Link href={`/travel/employees/${c.employee_id}`} className="hover:underline">{c.employee_name}</Link><div className="table-subline">{c.employee_code}</div></td>
                  <td>{CATEGORY_LABELS[c.category as keyof typeof CATEGORY_LABELS] ?? labelFor(c.category)}<div className="table-subline">{c.description ?? ""}{c.status ? ` · ${c.status}` : ""}</div></td>
                  <td className="text-right whitespace-nowrap">{c.amount == null ? "—" : formatMoney(Number(c.amount), c.currency || currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {claims.length > 50 && <p className="text-xs opacity-70 mt-2">Showing the latest 50 of {claims.length}. <Link href="/travel/expenses/all" className="underline">See all expenses</Link></p>}
      </Panel>
      <Panel title="Travel requests" note="Requests with this project as the Project / site">
        {requests.length === 0 ? <p className="text-sm opacity-70 inline-flex items-center gap-2"><ClipboardList size={14} aria-hidden /> No travel requests for this project.</p> : (
          <table className="bi-table">
            <thead><tr><th>Travel date</th><th>Employee</th><th>Trip</th><th>Status</th></tr></thead>
            <tbody>
              {requests.slice(0, 50).map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap">{formatDate(r.departure_date)}</td>
                  <td><Link href={`/travel/employees/${r.employee_id}`} className="hover:underline">{r.employee?.full_name ?? "Employee"}</Link><div className="table-subline">{r.employee?.employee_id ?? ""}</div></td>
                  <td>{routeLabel(r.origin, r.destination)}<div className="table-subline">{labelFor(r.travel_type)}{r.estimated_cost != null ? ` · est. ${formatMoney(Number(r.estimated_cost), r.currency || currency)}` : ""}</div></td>
                  <td>{REQUEST_STATUS[r.status] ?? r.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="text-xs opacity-70 mt-2"><Link href="/travel/approvals" className="underline">Open the requests desk</Link></p>
      </Panel>
    </div>
  );
}

/** Builds the team report for one project and downloads it as Excel or PDF. */
export async function downloadTeamReport(data: ProjectDetail, projectName: string, filters: BiFilters, format: "xlsx" | "pdf") {
  const doc = buildProjectTeamReport(data, { projectName, filters: describeTeamFilters(filters, data) });
  const files = await import("../../lib/reportFiles");
  await (format === "xlsx" ? files.downloadExcel(doc) : files.downloadPdf(doc));
  void recordReportGenerated("project_report").catch(() => undefined);
}

function EditProjectDialog({ project, onClose, onSaved }: { project: Project; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<Project>(project);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof Project) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await updateProject(form);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the project.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalPortal><div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="project-dialog-title">
      <form className="confirm-dialog max-w-2xl w-full text-left max-h-[90vh] overflow-y-auto" onSubmit={submit}>
        <button type="button" className="icon-button dialog-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <span className="card-kicker">PROJECT DETAILS</span>
        <h2 id="project-dialog-title">Edit {project.name}</h2>
        <p className="text-xs opacity-70 mt-1">These details are not in the travel sheets. Only fill in what you know; blanks stay blank.</p>
        <div className="grid gap-3 sm:grid-cols-2 mt-4">
          <label className="field sm:col-span-2"><span>Name</span><input value={form.name} onChange={set("name")} required maxLength={200} /></label>
          <label className="field"><span>Type</span>
            <select value={form.kind} onChange={set("kind")}>{(Object.keys(KIND_LABEL) as ProjectKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select>
          </label>
          <label className="field"><span>Status</span>
            <select value={form.status} onChange={set("status")}>{(Object.keys(STATUS_LABEL) as ProjectStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
          </label>
          <label className="field"><span>Project code</span><input value={form.code ?? ""} onChange={set("code")} maxLength={64} /></label>
          <label className="field"><span>Client</span><input value={form.client ?? ""} onChange={set("client")} maxLength={200} /></label>
          <label className="field"><span>Site</span><input value={form.site ?? ""} onChange={set("site")} maxLength={200} /></label>
          <label className="field"><span>Country</span><input value={form.country ?? ""} onChange={set("country")} maxLength={80} /></label>
          <label className="field"><span>Start date</span><input type="date" value={form.start_date ?? ""} onChange={set("start_date")} /></label>
          <label className="field"><span>End date</span><input type="date" value={form.end_date ?? ""} onChange={set("end_date")} min={form.start_date ?? undefined} /></label>
          <label className="field sm:col-span-2"><span>Notes</span><textarea value={form.notes ?? ""} onChange={set("notes")} maxLength={2000} /></label>
        </div>
        {error && <p className="text-sm text-red-600 mt-3" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="button button-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="button button-primary" disabled={saving}>{saving ? "Saving…" : "Save details"}</button>
        </div>
      </form>
    </div></ModalPortal>
  );
}

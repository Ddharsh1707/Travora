import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, Clock3, XCircle } from "lucide-react";
import { Link } from "wouter";
import { toast } from "sonner";
import type { TravelRequest } from "../../lib/data/travel";
import { URGENT_DAYS, getCompanyMd, setCompanyMd, tripStartsIn, urgentSlotFor, urgentWaitingFor, waitingUrgent, type CompanyMd } from "../../lib/data/urgentTrips";
import { formatDate, routeLabel } from "./common";

/**
 * Urgent trips (20261204230000_urgent_trip_approvals.sql): a trip within 7 days
 * needs the MD and a Director. These pieces show that on the request cards.
 */

function when(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function UrgentBadge({ r }: { r: TravelRequest }) {
  if (!r.is_urgent) return null;
  return <span className="status-badge status-rejected" title={`The trip starts within ${URGENT_DAYS} days`}><AlertTriangle size={12} /> Urgent</span>;
}

function Slot({ label, decision, name, at, comment }: {
  label: string;
  decision: "approved" | "rejected" | null | undefined;
  name: string | null | undefined;
  at: string | null | undefined;
  comment: string | null | undefined;
}) {
  return (
    <div className="grid gap-0.5">
      <div className="flex items-start gap-2">
        {decision === "approved" ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-green-600" />
          : decision === "rejected" ? <XCircle size={16} className="mt-0.5 shrink-0 text-red-600" />
          : <Clock3 size={16} className="mt-0.5 shrink-0 text-amber-600" />}
        <span>
          <strong>{label}:</strong>{" "}
          {decision ? <>{decision === "approved" ? "Approved" : "Rejected"} by {name || label}{at ? ` on ${when(at)}` : ""}</> : "Waiting"}
        </span>
      </div>
      {comment && <div className="pl-6 whitespace-pre-wrap break-words">“{comment}”</div>}
    </div>
  );
}

/** Both approvals on an urgent request: decision, name and time for each. */
export function UrgentApprovals({ r, forEmployee = true }: { r: TravelRequest; forEmployee?: boolean }) {
  if (!r.is_urgent) return null;
  const waiting = urgentWaitingFor(r);
  return (
    <div className="grid gap-1.5 text-sm">
      <div className="flex items-start gap-2">
        <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" />
        <span>
          Urgent trip (starts within {URGENT_DAYS} days). {r.status === "pending"
            ? <>Sent straight to the MD and the Directors. Both the MD and a Director must approve{waiting.length ? `; waiting for ${waiting.join(" and ")}` : ""}.{forEmployee ? " You will see each decision here." : " Tickets can be added once both approve."}</>
            : "It needed both the MD and a Director."}
        </span>
      </div>
      <div className="pl-6 grid gap-1">
        <Slot label="MD" decision={r.urgent_md_decision} name={r.urgent_md_name} at={r.urgent_md_at} comment={r.urgent_md_comment} />
        <Slot label="Director" decision={r.urgent_dir_decision} name={r.urgent_dir_name} at={r.urgent_dir_at} comment={r.urgent_dir_comment} />
      </div>
    </div>
  );
}

/** Who the MD is. Directors can change it; the Travel Desk only sees it. */
export function useCompanyMd() {
  const [info, setInfo] = useState<CompanyMd | null>(null);
  const load = useCallback(async () => {
    try { setInfo(await getCompanyMd()); } catch { setInfo(null); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return { info, setInfo, reload: load };
}

export function MdPicker({ info, canChange, onSaved }: { info: CompanyMd | null; canChange: boolean; onSaved: (next: CompanyMd) => void }) {
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setChoice(info?.md_profile_id ?? ""); }, [info?.md_profile_id]);
  if (!info) return null;

  async function save() {
    setBusy(true);
    try {
      const next = await setCompanyMd(choice || null);
      onSaved(next);
      toast.success(next.md_name ? `${next.md_name} is now the MD for urgent trips.` : "No MD set. Any two Directors can approve urgent trips.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the MD.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel p-3 flex flex-wrap items-center gap-2 text-sm">
      <AlertTriangle size={15} className="shrink-0 text-amber-600" />
      <span className="flex-1 min-w-[220px]">
        Urgent trips (within {URGENT_DAYS} days) need the MD and a Director.{" "}
        {info.md_name ? <>The MD is <strong>{info.md_name}</strong>.</> : "No MD is set yet, so any two different Directors can approve them."}
        {!canChange && " They reach the Travel Desk only once both have approved."}
      </span>
      {canChange && (
        <span className="flex flex-wrap items-center gap-2">
          <label className="field m-0">
            <span className="sr-only">MD</span>
            <select value={choice} onChange={(e) => setChoice(e.target.value)}>
              <option value="">No MD set</option>
              {info.directors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
            </select>
          </label>
          <button type="button" className="button button-ghost" disabled={busy || choice === (info.md_profile_id ?? "")} onClick={() => void save()}>Save MD</button>
        </span>
      )}
    </div>
  );
}

/**
 * Director dashboard: urgent trips (within 7 days) still waiting, kept at the
 * top as an important notice. Says which ones need this Director's approval
 * and pops a notice when a new one comes in while the page is open.
 */
export function UrgentTripsAlert({ requests, profileId, loaded }: { requests: TravelRequest[]; profileId: string; loaded: boolean }) {
  const { info } = useCompanyMd();
  const rows = useMemo(() => waitingUrgent(requests), [requests]);
  const md = info?.md_profile_id ?? null;
  const mine = useMemo(() => rows.filter((r) => urgentSlotFor(r, { profileId, isDirector: true }, md) !== null), [rows, profileId, md]);
  const seen = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (!loaded) return;
    if (seen.current) {
      const fresh = rows.filter((r) => !seen.current!.has(r.id));
      if (fresh.length) toast.warning(`New urgent trip request${fresh.length === 1 ? "" : "s"}`, { description: `${fresh[0].employee?.full_name ?? "Employee"} · ${routeLabel(fresh[0].origin, fresh[0].destination)} · travels ${tripStartsIn(fresh[0].departure_date)}.` });
    }
    seen.current = new Set(rows.map((r) => r.id));
  }, [rows, loaded]);

  // Always on the Director home, so the MD and Directors know where urgent trips appear.
  if (!rows.length) {
    return (
      <section className="panel p-4 min-w-0 flex flex-wrap items-center gap-2" aria-label="Urgent trip requests">
        <AlertTriangle size={18} className="shrink-0" style={{ color: "var(--saffron)" }} />
        <span className="flex-1 min-w-0 text-sm">
          <strong>Urgent trips</strong>
          <span className="opacity-70"> · {loaded ? "No urgent trip requests waiting." : "Checking for urgent trip requests…"} Trips starting within {URGENT_DAYS} days show here first, for the MD and a Director to approve.</span>
        </span>
        <Link href="/travel/approvals" className="text-xs underline flex items-center gap-1">Travel requests <ArrowRight size={13} /></Link>
      </section>
    );
  }
  return (
    <section className="panel p-4 min-w-0" style={{ borderColor: "var(--red)", borderLeftWidth: 4 }} aria-label="Urgent trip requests">
      <div className="flex flex-wrap items-center gap-2">
        <AlertTriangle size={18} className="shrink-0" style={{ color: "var(--red)" }} />
        <span className="flex-1 min-w-0 text-sm">
          <strong>{rows.length} urgent trip request{rows.length === 1 ? "" : "s"} waiting</strong>
          <span className="opacity-70"> · trips within {URGENT_DAYS} days need the MD and a Director{mine.length ? ` · ${mine.length} need${mine.length === 1 ? "s" : ""} your approval` : ""}</span>
        </span>
        <Link href="/travel/approvals" className="text-xs underline flex items-center gap-1">Review now <ArrowRight size={13} /></Link>
      </div>
      <ul className="mt-2 space-y-2">
        {rows.slice(0, 6).map((r) => {
          const waiting = urgentWaitingFor(r);
          const yours = mine.includes(r);
          return (
            <li key={r.id} className="text-sm">
              <Link href="/travel/approvals" className="flex items-start gap-2 min-w-0 hover:underline">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold truncate">{r.employee?.full_name ?? "Employee"} · {routeLabel(r.origin, r.destination)}</div>
                  <div className="text-xs opacity-70 truncate">Travels {formatDate(r.departure_date)} ({tripStartsIn(r.departure_date)}){r.project_name ? ` · ${r.project_name}` : ""}{waiting.length ? ` · waiting for ${waiting.join(" and ")}` : ""}</div>
                </div>
                {yours && <span className="status-badge status-rejected shrink-0">Your approval</span>}
              </Link>
            </li>
          );
        })}
      </ul>
      {rows.length > 6 && <p className="text-xs opacity-60 mt-2"><Link href="/travel/approvals" className="underline">See all {rows.length} urgent requests</Link></p>}
    </section>
  );
}

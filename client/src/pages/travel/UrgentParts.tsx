import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock3, XCircle } from "lucide-react";
import { toast } from "sonner";
import type { TravelRequest } from "../../lib/data/travel";
import { URGENT_DAYS, getCompanyMd, setCompanyMd, urgentWaitingFor, type CompanyMd } from "../../lib/data/urgentTrips";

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

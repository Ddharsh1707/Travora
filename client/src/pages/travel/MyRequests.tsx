import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Plus, Send, XCircle } from "lucide-react";
import { toast } from "sonner";
import { useLiveRefresh } from "../../lib/data/reports";
import { cancelMyRequest, listMyRequests, type TravelRequest } from "../../lib/data/travel";
import { Empty, ErrorNotice, Loading, PageHeader, Stat, labelFor } from "./common";
import { AssignmentBadge, RequestDecision, RequestDetails, RequestStatusBadge } from "./RequestParts";
import { respondToTrip } from "../../lib/data/assignedTrips";
import { RequestTickets, useRequestTickets } from "./RequestTickets";
import { NewTripRequestDialog } from "./NewTripRequestDialog";
import { UrgentBadge } from "./UrgentParts";
import { PolicyBadge, PolicyNotice } from "./PolicyParts";

const FILTERS = [
  { key: "all", label: "All" },
  { key: "pending", label: "Waiting" },
  { key: "approved", label: "Approved" },
  { key: "booked", label: "Booked" },
  { key: "rejected", label: "Rejected" },
] as const;

/**
 * The employee's side of travel: describe the trip, send it, and see what the
 * Director or Travel Desk decided. The request goes to both of them at the same time.
 */
export default function MyRequests({ profileId }: { profileId: string }) {
  const [rows, setRows] = useState<TravelRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("all");
  // Trips the Travel Desk or Director assigned: accept, or decline with a reason.
  const [declining, setDeclining] = useState<string | null>(null);
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [answering, setAnswering] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError("");
    try {
      setRows(await listMyRequests(profileId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your requests.");
    } finally {
      setLoading(false);
    }
  }, [profileId]);

  useEffect(() => { void load(); }, [load]);
  // A decision by the Director or Travel Desk shows up without reloading the page.
  useLiveRefresh(["travel_requests"], load);

  const counts = useMemo(() => ({
    pending: rows.filter((r) => r.status === "pending").length,
    approved: rows.filter((r) => r.status === "approved" || r.status === "booked" || r.status === "completed").length,
    rejected: rows.filter((r) => r.status === "rejected").length,
  }), [rows]);
  const shown = filter === "all" ? rows : rows.filter((r) => r.status === filter);
  const waitingForMe = rows.filter((r) => r.assignment_status === "awaiting" && (r.status === "approved" || r.status === "booked")).length;

  async function answer(id: string, accept: boolean) {
    setAnswering(id);
    try {
      await respondToTrip(id, accept, replies[id]);
      toast.success(accept ? "Trip accepted. The Travel Desk has been told." : "Trip declined. The Travel Desk has been told.");
      setDeclining(null);
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not send your answer.");
    } finally {
      setAnswering(null);
    }
  }
  // Tickets the Director or Travel Desk uploaded for approved trips.
  const { byRequest } = useRequestTickets(rows);

  async function cancel(id: string) {
    if (!window.confirm("Cancel this request?")) return;
    try {
      await cancelMyRequest(id);
      toast.success("Request cancelled");
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not cancel the request.");
    }
  }

  return (
    <div className="page-stack animate-page">
      <PageHeader
        eyebrow="MY TRAVEL"
        title="My travel requests"
        description="Tell us about the trip. Your request goes to the Director and the Travel Desk at the same time, and their decision shows here."
        actions={<button type="button" className="button button-primary" onClick={() => setOpen(true)}><Plus size={16} /> New travel request</button>}
      />
      {error && <ErrorNotice message={error} onRetry={load} />}

      {waitingForMe > 0 && (
        <div className="panel p-4 flex items-start gap-2 text-sm" role="status">
          <Send size={16} className="mt-0.5 shrink-0" />
          <span><strong>{waitingForMe === 1 ? "A trip was assigned to you." : `${waitingForMe} trips were assigned to you.`}</strong> Please accept or decline {waitingForMe === 1 ? "it" : "each one"} below.</span>
        </div>
      )}

      <div className="grid gap-3 grid-cols-3">
        <Stat label="Waiting" value={String(counts.pending)} detail="Pending MD approval" />
        <Stat label="Approved" value={String(counts.approved)} detail="Including booked trips" />
        <Stat label="Rejected" value={String(counts.rejected)} detail="See the reason below" />
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter requests">
        {FILTERS.map((f) => (
          <button key={f.key} type="button" role="tab" aria-selected={filter === f.key} className={`button ${filter === f.key ? "button-primary" : "button-ghost"}`} onClick={() => setFilter(f.key)}>{f.label}</button>
        ))}
      </div>

      {loading ? <div className="panel"><Loading /></div> : shown.length === 0 ? (
        <div className="panel"><Empty title={rows.length ? "Nothing here" : "No requests yet"} description={rows.length ? "No requests with this status." : "Use “New travel request” to ask for a trip."} /></div>
      ) : (
        <div className="grid gap-3">
          {shown.map((r) => (
            <article key={r.id} className="panel p-4 grid gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="text-base">{r.origin} → {r.destination}</strong>
                <span className="text-xs opacity-70">{labelFor(r.travel_type)}</span>
                <span className="ml-auto flex flex-wrap items-center gap-2"><UrgentBadge r={r} /><PolicyBadge r={r} /><AssignmentBadge r={r} forEmployee /><RequestStatusBadge status={r.status} /></span>
              </div>
              <RequestDetails r={r} />
              <PolicyNotice r={r} />
              <div className="border-t pt-3 flex flex-wrap items-start gap-3" style={{ borderColor: "var(--line)" }}>
                <div className="flex-1 min-w-0"><RequestDecision r={r} /></div>
                {r.status === "pending" && !r.assignment_status && <button type="button" className="table-action table-action-danger" onClick={() => cancel(r.id)}>Cancel request</button>}
              </div>
              {r.assignment_status === "awaiting" && (r.status === "pending" || r.status === "approved" || r.status === "booked") && (
                <div className="grid gap-2 md:grid-cols-[1fr_auto] md:items-end border-t pt-3" style={{ borderColor: "var(--line)" }}>
                  <label className="field m-0">
                    <span>{declining === r.id ? "Why can't you take this trip? (the Travel Desk will see it)" : "Note for the Travel Desk (optional)"}</span>
                    <input value={replies[r.id] ?? ""} onChange={(e) => setReplies((c) => ({ ...c, [r.id]: e.target.value }))} maxLength={1000} placeholder={declining === r.id ? "e.g. On leave that week" : "e.g. Please book a window seat"} />
                  </label>
                  <div className="flex gap-2">
                    {declining === r.id ? (
                      <>
                        <button type="button" className="button button-ghost" disabled={answering === r.id} onClick={() => setDeclining(null)}>Back</button>
                        <button type="button" className="button button-primary" disabled={answering === r.id} onClick={() => answer(r.id, false)}><XCircle size={15} /> Decline trip</button>
                      </>
                    ) : (
                      <>
                        <button type="button" className="button button-primary" disabled={answering === r.id} onClick={() => answer(r.id, true)}><CheckCircle2 size={15} /> Accept</button>
                        <button type="button" className="button button-ghost" disabled={answering === r.id} onClick={() => setDeclining(r.id)}><XCircle size={15} /> Decline</button>
                      </>
                    )}
                  </div>
                </div>
              )}
              <RequestTickets request={r} docs={byRequest[r.id] ?? []} canUpload={false} />
            </article>
          ))}
        </div>
      )}

      {open && <NewTripRequestDialog profileId={profileId} onClose={() => setOpen(false)} onSent={() => void load()} />}
    </div>
  );
}

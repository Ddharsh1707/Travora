import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Plus, Send, X, XCircle } from "lucide-react";
import { toast } from "sonner";
import { useLiveRefresh } from "../../lib/data/reports";
import { TIMES_OF_DAY, cancelMyRequest, createMyRequest, listMyRequests, type TravelRequest } from "../../lib/data/travel";
import { Empty, ErrorNotice, Loading, PageHeader, Stat, labelFor } from "./common";
import { AssignmentBadge, RequestDecision, RequestDetails, RequestStatusBadge } from "./RequestParts";
import { respondToTrip } from "../../lib/data/assignedTrips";
import { RequestTickets, useRequestTickets } from "./RequestTickets";
import ModalPortal from "../../components/ModalPortal";
import { AlertTriangle } from "lucide-react";
import { URGENT_DAYS, isUrgentDate } from "../../lib/data/urgentTrips";
import { UrgentBadge } from "./UrgentParts";

const BLANK = {
  origin: "", destination: "", departure_date: "", return_date: "", purpose: "", travel_type: "flight", estimated_cost: "",
  project_name: "", preferred_time: "", return_preferred_time: "", hotel_required: false, hotel_city: "", hotel_check_in: "", hotel_check_out: "",
  contact_phone: "", notes: "", cab_required: false, cab_details: "",
};
type Form = typeof BLANK;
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
  const [form, setForm] = useState<Form>(BLANK);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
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

  const set = (key: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const value = e.target instanceof HTMLInputElement && e.target.type === "checkbox" ? e.target.checked : e.target.value;
    setForm((f) => ({ ...f, [key]: value }));
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFormError("");
    try {
      await createMyRequest(profileId, { ...form, estimated_cost: form.estimated_cost === "" ? undefined : form.estimated_cost } as never);
      if (isUrgentDate(form.departure_date)) toast.success("Urgent request sent straight to the MD and the Directors");
      else toast.success("Request sent to the Director and Travel Desk");
      setForm(BLANK);
      setOpen(false);
      void load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not submit the request.");
    } finally {
      setSaving(false);
    }
  }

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
                <span className="ml-auto flex flex-wrap items-center gap-2"><UrgentBadge r={r} /><AssignmentBadge r={r} forEmployee /><RequestStatusBadge status={r.status} /></span>
              </div>
              <RequestDetails r={r} />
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

      {open && (
        <ModalPortal><div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="new-request-title">
          <form className="confirm-dialog max-w-2xl w-full text-left max-h-[90vh] overflow-y-auto" onSubmit={submit}>
            <button type="button" className="icon-button dialog-close" onClick={() => setOpen(false)} aria-label="Close"><X size={18} /></button>
            <span className="card-kicker">TRAVEL REQUEST</span>
            <h2 id="new-request-title">Tell us about your trip</h2>
            <p className="text-xs opacity-70 mt-1">The Director and the Travel Desk both get this request. The MD (Director) approves it, then the Travel Desk books the tickets.</p>

            <h3 className="card-kicker mt-4">Journey</h3>
            <div className="grid gap-3 sm:grid-cols-2 mt-2">
              <label className="field"><span>From</span><input value={form.origin} onChange={set("origin")} required maxLength={120} placeholder="City or station" /></label>
              <label className="field"><span>To</span><input value={form.destination} onChange={set("destination")} required maxLength={120} placeholder="City or station" /></label>
              <label className="field"><span>Travel date</span><input type="date" value={form.departure_date} onChange={set("departure_date")} required /></label>
              <label className="field"><span>Preferred time</span>
                <select value={form.preferred_time} onChange={set("preferred_time")}>
                  <option value="">No preference</option>
                  {TIMES_OF_DAY.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
                </select>
              </label>
              {isUrgentDate(form.departure_date) && (
                <p className="sm:col-span-2 text-xs flex items-start gap-1.5 m-0"><AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-600" /> This trip starts within {URGENT_DAYS} days, so it is urgent: it goes straight to the MD and the Directors, and both the MD and a Director must approve it.</p>
              )}
              <label className="field"><span>Return date (leave empty for one way)</span><input type="date" value={form.return_date} onChange={set("return_date")} min={form.departure_date || undefined} /></label>
              <label className="field"><span>Return time</span>
                <select value={form.return_preferred_time} onChange={set("return_preferred_time")} disabled={!form.return_date}>
                  <option value="">No preference</option>
                  {TIMES_OF_DAY.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
                </select>
              </label>
              <label className="field"><span>Mode</span>
                <select value={form.travel_type} onChange={set("travel_type")}>
                  {["flight", "train", "bus", "cab", "hotel", "multi_modal", "other"].map((t) => <option key={t} value={t}>{labelFor(t)}</option>)}
                </select>
              </label>
              <label className="field"><span>Estimated cost (₹, optional)</span><input type="number" min="0" step="1" inputMode="numeric" value={form.estimated_cost} onChange={set("estimated_cost")} /></label>
            </div>

            <h3 className="card-kicker mt-4">Work</h3>
            <div className="grid gap-3 sm:grid-cols-2 mt-2">
              <label className="field"><span>Project / site</span><input value={form.project_name} onChange={set("project_name")} maxLength={200} placeholder="e.g. HRRL Refinery" /></label>
              <label className="field"><span>Phone during travel</span><input type="tel" value={form.contact_phone} onChange={set("contact_phone")} maxLength={20} placeholder="+91 98480 12345" /></label>
              <label className="field sm:col-span-2"><span>Purpose of the trip</span><textarea value={form.purpose} onChange={set("purpose")} required minLength={3} maxLength={2000} rows={2} /></label>
            </div>

            <h3 className="card-kicker mt-4">Stay</h3>
            <label className="flex items-center gap-2 text-sm mt-2"><input type="checkbox" checked={form.hotel_required} onChange={set("hotel_required")} /> I need a hotel</label>
            {form.hotel_required && (
              <div className="grid gap-3 sm:grid-cols-3 mt-2">
                <label className="field"><span>Hotel city</span><input value={form.hotel_city} onChange={set("hotel_city")} maxLength={120} placeholder={form.destination || "City"} /></label>
                <label className="field"><span>Check-in</span><input type="date" value={form.hotel_check_in} onChange={set("hotel_check_in")} /></label>
                <label className="field"><span>Check-out</span><input type="date" value={form.hotel_check_out} onChange={set("hotel_check_out")} min={form.hotel_check_in || undefined} /></label>
              </div>
            )}
            <label className="flex items-center gap-2 text-sm mt-2"><input type="checkbox" checked={form.cab_required} onChange={set("cab_required")} /> I need a cab</label>
            {form.cab_required && (
              <label className="field mt-2"><span>Cab details: where and when</span><input value={form.cab_details} onChange={set("cab_details")} maxLength={500} placeholder="e.g. Airport to site office, pick up 7 am on arrival" /></label>
            )}
            <label className="field mt-3"><span>Anything else (seat, meal, ID proof, special needs)</span><textarea value={form.notes} onChange={set("notes")} maxLength={2000} rows={2} /></label>

            {formError && <p className="text-sm text-red-600 mt-3" role="alert">{formError}</p>}
            <div className="dialog-actions">
              <button type="button" className="button button-ghost" onClick={() => setOpen(false)}>Cancel</button>
              <button type="submit" className="button button-primary" disabled={saving}>{saving ? "Sending…" : "Send request"}</button>
            </div>
          </form>
        </div></ModalPortal>
      )}
    </div>
  );
}

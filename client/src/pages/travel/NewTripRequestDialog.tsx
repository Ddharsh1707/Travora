import { useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { toast } from "sonner";
import ModalPortal from "../../components/ModalPortal";
import { TIMES_OF_DAY, createMyRequest } from "../../lib/data/travel";
import { URGENT_DAYS, isUrgentDate } from "../../lib/data/urgentTrips";
import { labelFor } from "./common";
import { policyReasonMissing } from "../../lib/data/travelPolicy";
import { PolicyBox, usePolicyPreview } from "./PolicyParts";

const BLANK = {
  origin: "", destination: "", departure_date: "", return_date: "", purpose: "", travel_type: "flight", estimated_cost: "",
  project_name: "", preferred_time: "", return_preferred_time: "", hotel_required: false, hotel_city: "", hotel_check_in: "", hotel_check_out: "",
  contact_phone: "", notes: "", cab_required: false, cab_details: "", policy_reason: "",
};
type Form = typeof BLANK;

/**
 * The "New travel request" form, shared by the employee portal (My travel
 * requests) and the site manager portal. The person sends their own trip; the
 * database routes it (MD approval, urgent trips to the MD and a Director).
 */
export function NewTripRequestDialog({ profileId, onClose, onSent }: { profileId: string; onClose: () => void; onSent?: () => void }) {
  const [form, setForm] = useState<Form>(BLANK);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  // Travel policy (20261205140000_travel_policy.sql): what this person may book, and any flags.
  const policy = usePolicyPreview({
    employeeId: profileId, travelType: form.travel_type, departureDate: form.departure_date,
    hotelRequired: form.hotel_required, city: form.hotel_city || form.destination,
  });
  const outOfPolicy = (policy?.flags.length ?? 0) > 0;

  const set = (key: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const value = e.target instanceof HTMLInputElement && e.target.type === "checkbox" ? e.target.checked : e.target.value;
    setForm((f) => ({ ...f, [key]: value }));
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (policyReasonMissing(policy?.flags, form.policy_reason)) {
      setFormError("This trip is outside the travel policy. Please say why you need it.");
      return;
    }
    setSaving(true);
    setFormError("");
    try {
      await createMyRequest(profileId, { ...form, policy_reason: outOfPolicy ? form.policy_reason : "", estimated_cost: form.estimated_cost === "" ? undefined : form.estimated_cost } as never);
      if (isUrgentDate(form.departure_date)) toast.success("Urgent request sent straight to the MD and the Directors");
      else toast.success("Request sent to the Director and Travel Desk");
      setForm(BLANK);
      onClose();
      onSent?.();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not submit the request.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalPortal><div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="new-request-title">
      <form className="confirm-dialog max-w-2xl w-full text-left max-h-[90vh] overflow-y-auto" onSubmit={submit}>
        <button type="button" className="icon-button dialog-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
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

        <PolicyBox preview={policy} hotelRequired={form.hotel_required} />
        {outOfPolicy && (
          <label className="field mt-3"><span>Why do you need this trip outside the travel policy? (required)</span>
            <textarea value={form.policy_reason} onChange={set("policy_reason")} required maxLength={1000} rows={2} placeholder="e.g. The client called an urgent meeting at site" />
          </label>
        )}
        {formError && <p className="text-sm text-red-600 mt-3" role="alert">{formError}</p>}
        <div className="dialog-actions">
          <button type="button" className="button button-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="button button-primary" disabled={saving}>{saving ? "Sending…" : "Send request"}</button>
        </div>
      </form>
    </div></ModalPortal>
  );
}

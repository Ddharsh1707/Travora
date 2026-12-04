import { useEffect, useState } from "react";
import { Search, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import ModalPortal from "../../components/ModalPortal";
import { assignTrip, cleanGuests, lettersOnlyPlace, type OneTimeTraveller } from "../../lib/data/assignedTrips";
import { TIMES_OF_DAY, listEmployees, type EmployeeSummary } from "../../lib/data/travel";
import { labelFor } from "./common";

const BLANK = {
  origin: "", destination: "", departure_date: "", return_date: "", purpose: "", travel_type: "flight", estimated_cost: "",
  project_name: "", preferred_time: "", return_preferred_time: "", hotel_required: false, hotel_city: "", hotel_check_in: "", hotel_check_out: "",
  cab_required: false, cab_details: "",
  notes: "",
};
type Form = typeof BLANK;

/**
 * The Travel Desk or the Director assigns one trip to one or more employees.
 * Each person gets their own approved request and accepts or declines it.
 */
export function AssignTripDialog({ profileId, onClose, onSaved }: { profileId: string; onClose: () => void; onSaved: () => void }) {
  const [people, setPeople] = useState<EmployeeSummary[]>([]);
  const [loadingPeople, setLoadingPeople] = useState(true);
  const [q, setQ] = useState("");
  const [chosen, setChosen] = useState<Record<string, string>>({});
  // People not in the employee list who travel once: typed by name.
  const [guests, setGuests] = useState<OneTimeTraveller[]>([]);
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [guestError, setGuestError] = useState("");
  const [form, setForm] = useState<Form>(BLANK);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  // Searches the whole company (not just the first page), a moment after typing stops.
  useEffect(() => {
    let cancelled = false;
    setLoadingPeople(true);
    const timer = window.setTimeout(() => {
      listEmployees({ status: "current", q: q.trim() || undefined, limit: 200 })
        .then(({ rows }) => { if (!cancelled) setPeople(rows.filter((p) => p.employee_id !== profileId)); })
        .catch((err) => { if (!cancelled) setFormError(err instanceof Error ? err.message : "Could not load employees."); })
        .finally(() => { if (!cancelled) setLoadingPeople(false); });
    }, q ? 250 : 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [profileId, q]);

  const shown = people;
  const chosenIds = Object.keys(chosen);

  const toggle = (p: EmployeeSummary) =>
    setChosen((c) => {
      const next = { ...c };
      if (next[p.employee_id]) delete next[p.employee_id];
      else next[p.employee_id] = p.employee_name;
      return next;
    });
  const addGuest = (name = guestName) => {
    setGuestError("");
    try {
      const next = cleanGuests([...guests, { name, phone: guestPhone }]);
      if (next.length === guests.length) {
        setGuestError("That name is already on the list.");
        return;
      }
      setGuests(next);
      setGuestName("");
      setGuestPhone("");
    } catch (err) {
      setGuestError(err instanceof Error ? err.message : "Check the name.");
    }
  };
  // A name typed in the box counts even if "Add" was not pressed.
  const typedName = guestName.trim().length >= 2 && !guests.some((g) => g.name.toLowerCase() === guestName.trim().replace(/\s+/g, " ").toLowerCase());
  const travellers = chosenIds.length + guests.length + (typedName ? 1 : 0);

  const chooseAllShown = () => setChosen((c) => ({ ...c, ...Object.fromEntries(shown.map((p) => [p.employee_id, p.employee_name])) }));

  const set = (key: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const value = e.target instanceof HTMLInputElement && e.target.type === "checkbox" ? e.target.checked : e.target.value;
    setForm((f) => ({ ...f, [key]: value }));
  };
  // From and To take letters only: digits and symbols are dropped as they are typed or pasted.
  const setPlace = (key: "origin" | "destination") => (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = lettersOnlyPlace(e.target.value);
    setForm((f) => ({ ...f, [key]: value }));
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFormError("");
    try {
      const allGuests = typedName ? [...guests, { name: guestName, phone: guestPhone }] : guests;
      const count = await assignTrip(chosenIds, { ...form, estimated_cost: form.estimated_cost === "" ? undefined : form.estimated_cost } as never, allGuests);
      if (count < travellers) {
        toast.warning(`Only ${count} of ${travellers} trips were saved. The one-time travellers need the latest database update (supabase db push).`, { duration: 12000 });
      } else {
        toast.success(count === 1 ? "Trip assigned." : `Trip assigned to ${count} people.`);
      }
      onSaved();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not assign the trip.";
      setFormError(message);
      // The message is at the foot of a long form: show it where it is seen too.
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalPortal><div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="assign-trip-title">
      <form className="confirm-dialog max-w-2xl w-full text-left max-h-[90vh] overflow-y-auto" onSubmit={submit}>
        <button type="button" className="icon-button dialog-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <span className="card-kicker">ASSIGN A TRIP</span>
        <h2 id="assign-trip-title">Send a trip to employees</h2>
        <p className="text-xs opacity-70 mt-1">Each person gets their own approved request in My travel requests and is asked to accept or decline it. You can book it as usual.</p>

        <h3 className="card-kicker mt-4">Who is travelling{travellers ? ` (${travellers})` : ""}</h3>
        {travellers > 0 && (
          <div className="flex flex-wrap gap-1 mt-2">
            {chosenIds.map((id) => (
              <button key={id} type="button" className="table-action" onClick={() => setChosen((c) => { const n = { ...c }; delete n[id]; return n; })} aria-label={`Remove ${chosen[id]}`}>
                {chosen[id]} <X size={13} />
              </button>
            ))}
            {guests.map((g) => (
              <button key={g.name} type="button" className="table-action" onClick={() => setGuests((list) => list.filter((x) => x !== g))} aria-label={`Remove ${g.name}`}>
                {g.name} <span className="opacity-60">(one-time)</span> <X size={13} />
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 mt-2">
          <label className="flex items-center gap-2 field m-0 flex-1 min-w-[200px]">
            <span className="sr-only">Search employees</span>
            <Search size={14} className="opacity-60" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or employee ID" />
          </label>
          <button type="button" className="button button-ghost" onClick={chooseAllShown} disabled={!shown.length}>Choose all shown</button>
        </div>
        <div className="mt-2 max-h-48 overflow-y-auto border rounded" style={{ borderColor: "var(--line)" }}>
          {loadingPeople ? <p className="text-sm opacity-70 p-3">Loading employees…</p> : shown.length === 0 ? (
            <div className="text-sm p-3 flex flex-wrap items-center gap-2">
              <span className="opacity-70">No employees match.</span>
              {q.trim().length >= 2 && (
                <button type="button" className="table-action" onClick={() => { addGuest(q); setQ(""); }}>
                  <UserPlus size={13} /> Add “{q.trim()}” as a one-time traveller
                </button>
              )}
            </div>
          ) : shown.map((p) => (
            <label key={p.employee_id} className="flex items-center gap-2 px-3 py-2 text-sm cursor-pointer border-b last:border-b-0" style={{ borderColor: "var(--line)" }}>
              <input type="checkbox" checked={!!chosen[p.employee_id]} onChange={() => toggle(p)} />
              <span className="font-medium">{p.employee_name}</span>
              <span className="text-xs opacity-60">{p.employee_code}{p.department ? ` · ${p.department}` : ""}</span>
            </label>
          ))}
        </div>

        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end">
          <label className="field m-0"><span>Not in the list? Type their name (one-time traveller)</span>
            <input value={guestName} onChange={(e) => setGuestName(e.target.value)} maxLength={120} placeholder="Full name"
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addGuest(); } }} />
          </label>
          <label className="field m-0"><span>Phone (optional)</span>
            <input type="tel" value={guestPhone} onChange={(e) => setGuestPhone(e.target.value)} maxLength={20} placeholder="+91 98480 12345" />
          </label>
          <button type="button" className="button button-ghost" onClick={() => addGuest()} disabled={guestName.trim().length < 2}><UserPlus size={15} /> Add</button>
        </div>
        {guestError && <p className="text-xs text-red-600 mt-1" role="alert">{guestError}</p>}
        <p className="text-xs opacity-70 mt-1">One-time travellers are added as temporary workers without a login, so their trip is ready to book straight away.</p>

        <h3 className="card-kicker mt-4">Journey</h3>
        <div className="grid gap-3 sm:grid-cols-2 mt-2">
          <label className="field"><span>From</span><input value={form.origin} onChange={setPlace("origin")} required maxLength={120} placeholder="City or station" /></label>
          <label className="field"><span>To</span><input value={form.destination} onChange={setPlace("destination")} required maxLength={120} placeholder="City or station" /></label>
          <label className="field"><span>Travel date</span><input type="date" value={form.departure_date} onChange={set("departure_date")} required /></label>
          <label className="field"><span>Preferred time</span>
            <select value={form.preferred_time} onChange={set("preferred_time")}>
              <option value="">No preference</option>
              {TIMES_OF_DAY.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
          </label>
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
          <label className="field"><span>Estimated cost per person (₹, optional)</span><input type="number" min="0" step="1" inputMode="numeric" value={form.estimated_cost} onChange={set("estimated_cost")} /></label>
        </div>

        <h3 className="card-kicker mt-4">Work</h3>
        <div className="grid gap-3 sm:grid-cols-2 mt-2">
          <label className="field sm:col-span-2"><span>Project / site</span><input value={form.project_name} onChange={set("project_name")} maxLength={200} placeholder="e.g. HRRL Refinery" /></label>
          <label className="field sm:col-span-2"><span>Purpose of the trip</span><textarea value={form.purpose} onChange={set("purpose")} required minLength={3} maxLength={2000} rows={2} /></label>
        </div>

        <h3 className="card-kicker mt-4">Stay</h3>
        <label className="flex items-center gap-2 text-sm mt-2"><input type="checkbox" checked={form.hotel_required} onChange={set("hotel_required")} /> A hotel is needed</label>
        {form.hotel_required && (
          <div className="grid gap-3 sm:grid-cols-3 mt-2">
            <label className="field"><span>Hotel city</span><input value={form.hotel_city} onChange={set("hotel_city")} maxLength={120} placeholder={form.destination || "City"} /></label>
            <label className="field"><span>Check-in</span><input type="date" value={form.hotel_check_in} onChange={set("hotel_check_in")} /></label>
            <label className="field"><span>Check-out</span><input type="date" value={form.hotel_check_out} onChange={set("hotel_check_out")} min={form.hotel_check_in || undefined} /></label>
          </div>
        )}
        <label className="flex items-center gap-2 text-sm mt-2"><input type="checkbox" checked={form.cab_required} onChange={set("cab_required")} /> A cab is needed</label>
        {form.cab_required && (
          <label className="field mt-2"><span>Cab details: where and when</span><input value={form.cab_details} onChange={set("cab_details")} maxLength={500} placeholder="e.g. Airport to site office, pick up 7 am on arrival" /></label>
        )}
        <label className="field mt-3"><span>Note for the employees (optional)</span><textarea value={form.notes} onChange={set("notes")} maxLength={2000} rows={2} placeholder="e.g. Report to the site office on arrival" /></label>

        {formError && <p className="text-sm text-red-600 mt-3" role="alert">{formError}</p>}
        <div className="dialog-actions">
          <button type="button" className="button button-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="button button-primary" disabled={saving || travellers === 0}>
            {saving ? "Assigning…" : travellers > 1 ? `Assign to ${travellers} people` : "Assign trip"}
          </button>
        </div>
      </form>
    </div></ModalPortal>
  );
}

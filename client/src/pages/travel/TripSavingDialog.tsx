import { useState } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import ModalPortal from "../../components/ModalPortal";
import { saveTripSaving, type TripSaving } from "../../lib/data/tripSavings";
import { formatDate, formatMoney, routeLabel } from "./common";

/** The Travel Desk types how much was saved on one trip, and how. */
export function TripSavingDialog({ trip, saving, onClose, onSaved }: {
  trip: { id: string; departure_date: string; origin: string | null; destination: string; amount: number | string | null; currency: string };
  saving: TripSaving | null;
  onClose: () => void;
  onSaved: (s: TripSaving) => void;
}) {
  const [amount, setAmount] = useState(saving?.savings_amount != null ? String(saving.savings_amount) : "");
  const [reason, setReason] = useState(saving?.savings_reason ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const had = saving?.savings_amount != null;

  async function save(a: string, r: string) {
    setBusy(true);
    setError("");
    try {
      const s = await saveTripSaving(trip.id, a, r);
      toast.success(s.savings_amount == null ? "Saving removed" : "Saving recorded");
      onSaved(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalPortal><div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="trip-saving-title">
      <form className="confirm-dialog max-w-lg w-full text-left" onSubmit={(e) => { e.preventDefault(); void save(amount, reason); }}>
        <button type="button" className="icon-button dialog-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <span className="card-kicker">SAVINGS</span>
        <h2 id="trip-saving-title">{had ? "Edit the saving on this trip" : "Add a saving to this trip"}</h2>
        <p className="text-xs opacity-70 mt-1">
          {formatDate(trip.departure_date)} · {routeLabel(trip.origin, trip.destination)} · cost {formatMoney(trip.amount, trip.currency)}
        </p>
        <div className="grid gap-3 mt-4">
          <label className="field"><span>Saved ({trip.currency})</span>
            <input type="number" min="0" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required autoFocus placeholder="e.g. 1500" />
          </label>
          <label className="field"><span>How did we save it?</span>
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} required={Number(amount) > 0} maxLength={500} rows={3}
              placeholder="e.g. Booked 3 weeks early, train instead of flight, corporate fare" />
          </label>
        </div>
        {error && <p className="text-sm text-red-600 mt-3" role="alert">{error}</p>}
        <div className="dialog-actions">
          {had && <button type="button" className="button button-ghost mr-auto" disabled={busy} onClick={() => void save("", "")}>Remove saving</button>}
          <button type="button" className="button button-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="button button-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </div></ModalPortal>
  );
}

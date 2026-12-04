import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { saveTripSaving, type TripSaving } from "../../lib/data/tripSavings";
import type { DetailedTrip } from "../../lib/data/employeeSpend";
import { formatDate, formatMoney, labelFor, routeLabel } from "./common";

export type SavingsState = "loading" | "ok" | "missing" | "error";

/**
 * Savings on one person's trips: a form where the Travel Desk types how much
 * was saved on a trip and how, and the list of savings recorded so far.
 */
export function TripSavingsPanel({ trips, savings, state, canManage, onSaved }: {
  trips: DetailedTrip[];
  savings: Map<string, TripSaving> | null;
  state: SavingsState;
  canManage: boolean;
  onSaved: (tripId: string, s: TripSaving) => void;
}) {
  const latestFirst = useMemo(() => [...trips].sort((a, b) => b.departure_date.localeCompare(a.departure_date)), [trips]);
  const [tripId, setTripId] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Picking a trip that already has a saving fills it in, so it can be changed.
  useEffect(() => {
    const s = savings?.get(tripId);
    setAmount(s?.savings_amount != null ? String(s.savings_amount) : "");
    setReason(s?.savings_reason ?? "");
    setError("");
  }, [tripId, savings]);

  const recorded = latestFirst.filter((t) => Number(savings?.get(t.id)?.savings_amount ?? 0) > 0);
  const total = recorded.filter((t) => t.status !== "cancelled" && t.currency === "INR")
    .reduce((s, t) => s + Number(savings?.get(t.id)?.savings_amount ?? 0), 0);
  const chosen = latestFirst.find((t) => t.id === tripId);
  const hadSaving = Number(savings?.get(tripId)?.savings_amount ?? 0) > 0;

  if (!canManage && recorded.length === 0) return null;

  async function save(a: string, r: string) {
    if (!tripId) { setError("Choose the trip the saving is for."); return; }
    setBusy(true);
    setError("");
    try {
      const s = await saveTripSaving(tripId, a, r);
      toast.success(s.savings_amount == null ? "Saving removed" : "Saving recorded");
      onSaved(tripId, s);
      setTripId("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel p-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 className="section-heading m-0">Savings</h2>
        {recorded.length > 0 && <span className="text-xs opacity-70">{formatMoney(total)} saved on {recorded.length} trip{recorded.length === 1 ? "" : "s"}</span>}
      </div>

      {state === "missing" && (
        <p className="text-sm mt-2" role="status">
          Savings can't be recorded yet: the database update for savings hasn't been applied. Run <code>supabase db push</code> from the project folder, then reload this page.
        </p>
      )}
      {state === "error" && <p className="text-sm mt-2" role="alert">Could not load the savings. Reload the page to try again.</p>}

      {canManage && state === "ok" && (
        trips.length === 0 ? <p className="text-sm opacity-70 mt-2">Add a trip first, then record what was saved on it.</p> : (
          <form className="mt-3" onSubmit={(e) => { e.preventDefault(); void save(amount, reason); }}>
            <div className="form-grid grid gap-3 sm:grid-cols-[2fr_1fr]">
              <label className="field"><span>Trip</span>
                <select value={tripId} onChange={(e) => setTripId(e.target.value)} required>
                  <option value="">Choose a trip…</option>
                  {latestFirst.map((t) => {
                    const s = savings?.get(t.id);
                    return <option key={t.id} value={t.id}>
                      {formatDate(t.departure_date)} · {routeLabel(t.origin, t.destination)} · {labelFor(t.booking_type)} · {formatMoney(t.amount, t.currency)}{s?.savings_amount ? ` · saved ${formatMoney(s.savings_amount, t.currency)}` : ""}
                    </option>;
                  })}
                </select>
              </label>
              <label className="field"><span>Saved ({chosen?.currency ?? "INR"})</span>
                <input type="number" min="0" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required placeholder="e.g. 1500" />
              </label>
              <label className="field sm:col-span-2"><span>How did we save it?</span>
                <textarea value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={500} rows={3}
                  placeholder="e.g. Booked 3 weeks early, took the train instead of a flight, used the corporate fare" />
                <small className="opacity-60">{reason.length}/500</small>
              </label>
            </div>
            {error && <p className="text-sm text-red-600 mt-2" role="alert">{error}</p>}
            <div className="flex flex-wrap gap-2 mt-3">
              <button type="submit" className="button button-primary" disabled={busy}>{busy ? "Saving…" : hadSaving ? "Update saving" : "Save saving"}</button>
              {hadSaving && <button type="button" className="button button-ghost" disabled={busy} onClick={() => void save("", "")}>Remove saving</button>}
            </div>
          </form>
        )
      )}

      {recorded.length > 0 && (
        <div className="responsive-table mt-4">
          <table>
            <thead><tr><th>Date</th><th>Trip</th><th className="text-right">Cost</th><th className="text-right">Saved</th><th>How it was saved</th>{canManage && state === "ok" && <th><span className="sr-only">Actions</span></th>}</tr></thead>
            <tbody>
              {recorded.map((t) => {
                const s = savings!.get(t.id)!;
                return (
                  <tr key={t.id} className={t.status === "cancelled" ? "opacity-60" : ""}>
                    <td className="whitespace-nowrap">{formatDate(t.departure_date)}</td>
                    <td>{routeLabel(t.origin, t.destination)}<div className="table-subline">{labelFor(t.booking_type)}{t.status === "cancelled" ? " · cancelled, not counted" : ""}</div></td>
                    <td className="text-right">{formatMoney(t.amount, t.currency)}</td>
                    <td className="text-right font-semibold whitespace-nowrap">{formatMoney(s.savings_amount, t.currency)}</td>
                    <td className="whitespace-normal">{s.savings_reason ?? "—"}</td>
                    {canManage && state === "ok" && <td><button type="button" className="table-action" onClick={() => setTripId(t.id)}>Edit</button></td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

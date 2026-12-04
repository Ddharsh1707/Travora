import { useCallback, useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import ModalPortal from "../../components/ModalPortal";
import {
  addExpenseSaving, listExpenseSavings, numbersOnly, removeExpenseSaving, sumExpenseSavings,
  type ExpenseSaving, type SavingTarget, type SavingTotal,
} from "../../lib/data/expenseSavings";
import { useLiveRefresh } from "../../lib/data/reports";
import { formatMoney } from "./common";

/**
 * "Expense saved" next to each employee and each project: the entries, their
 * totals, and whether the database has the savings yet (`ready`).
 */
export function useExpenseSavings(enabled = true) {
  const [rows, setRows] = useState<ExpenseSaving[]>([]);
  const [ready, setReady] = useState(false);
  const reload = useCallback(() => {
    if (!enabled) return;
    listExpenseSavings()
      .then((r) => { setRows(r ?? []); setReady(r !== null); })
      .catch(() => { setRows([]); setReady(false); });
  }, [enabled]);
  useEffect(() => { reload(); }, [reload]);
  useLiveRefresh(["expense_savings"], reload, enabled);
  const sums = useMemo(() => sumExpenseSavings(rows), [rows]);
  return { rows, ready, sums, reload };
}

function whenTyped(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** The two boxes (amount, numbers only, and reason) with the running total under them. */
export function ExpenseSavingCell({ name, target, total, onSaved, onHistory }: {
  name: string;
  target: SavingTarget;
  total: SavingTotal | undefined;
  onSaved: () => void;
  onHistory: () => void;
}) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      await addExpenseSaving(target, amount, reason);
      toast.success(`Saving of ${formatMoney(Number(amount))} recorded for ${name}`);
      setAmount("");
      setReason("");
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="flex items-center gap-1 whitespace-nowrap">
      <input
        aria-label={`Expense saved for ${name} (₹, numbers only)`}
        value={amount}
        onChange={(e) => setAmount(numbersOnly(e.target.value))}
        inputMode="decimal"
        autoComplete="off"
        placeholder="₹ saved"
        disabled={busy}
        className="text-sm bg-transparent border rounded-lg px-2 py-1 w-[84px]"
      />
      <input
        aria-label={`Reason for the saving for ${name}`}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        autoComplete="off"
        maxLength={500}
        placeholder="Reason"
        disabled={busy}
        className="text-sm bg-transparent border rounded-lg px-2 py-1 w-[150px]"
      />
      <button type="submit" className="table-action" disabled={busy || !amount || !reason.trim()}>{busy ? "Saving…" : "Save"}</button>
      </div>
      <div className="table-subline">
        {total ? (
          <>{formatMoney(total.saved)} saved · <button type="button" className="table-action" onClick={onHistory}>{total.entries === 1 ? "1 entry" : `${total.entries} entries`}</button></>
        ) : "Nothing saved yet"}
      </div>
    </form>
  );
}

/** Every saving typed for one employee or project: how much, why, who and when. */
export function ExpenseSavingHistory({ name, entries, onClose, onChanged }: {
  name: string;
  entries: ExpenseSaving[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState("");
  const total = entries.reduce((s, e) => s + e.amount, 0);

  async function remove(e: ExpenseSaving) {
    if (!window.confirm(`Remove the saving of ${formatMoney(e.amount)} (${e.reason})?`)) return;
    setBusy(e.id);
    try {
      await removeExpenseSaving(e.id);
      toast.success("Saving removed");
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not remove the saving.");
    } finally {
      setBusy("");
    }
  }

  return (
    <ModalPortal><div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="expense-saving-history-title">
      <div className="confirm-dialog max-w-2xl w-full text-left">
        <button type="button" className="icon-button dialog-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <span className="card-kicker">EXPENSE SAVED</span>
        <h2 id="expense-saving-history-title">{name}</h2>
        <p className="text-xs opacity-70 mt-1">{formatMoney(total)} saved in {entries.length === 1 ? "1 entry" : `${entries.length} entries`}</p>
        {entries.length === 0 ? <p className="text-sm opacity-70 mt-4">No savings recorded.</p> : (
          <div className="mt-4 overflow-x-auto">
            <table className="bi-table">
              <thead><tr><th>Date</th><th className="text-right">Saved</th><th>Reason</th><th>Typed by</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id}>
                    <td className="whitespace-nowrap text-xs">{whenTyped(e.created_at)}</td>
                    <td className="text-right font-semibold whitespace-nowrap">{formatMoney(e.amount)}</td>
                    <td className="whitespace-normal">{e.reason}</td>
                    <td>{e.entered_by_name ?? "—"}</td>
                    <td><button type="button" className="table-action table-action-danger" disabled={busy === e.id} onClick={() => void remove(e)}>{busy === e.id ? "Removing…" : "Remove"}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="dialog-actions">
          <button type="button" className="button button-ghost" onClick={onClose}>Close</button>
        </div>
      </div>
    </div></ModalPortal>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Eye, HardHat, History, Upload, X } from "lucide-react";
import { toast } from "sonner";
import ModalPortal from "../../components/ModalPortal";
import { useLiveRefresh } from "../../lib/data/reports";
import type { TravelRequest } from "../../lib/data/travel";
import { ROUTE_LABEL, requestTitle } from "../../lib/data/siteManagers";
import {
  HISTORY_UPLOAD_TYPES, addHistoryDocument, getFileLink, getTicketSiteStatus, getTravelHistory, historyTypeLabel, needsHistoryCheck, tripLabel, uploaderLabel,
  type HistoryEntry, type HistoryUploadType, type TicketSiteStatus,
} from "../../lib/data/ticketSiteTeam";
import { Empty, ErrorNotice, Loading, formatDate } from "./common";
import { DemobStatusBadge, when } from "./SiteParts";
import { TICKET_READY } from "./RequestTickets";
import { changeLabel, listDocumentChanges, type DocumentChange } from "../../lib/data/documentEdits";

/** Opens a file in a new tab, or saves it with its own name. */
export async function openFile(storagePath: string, downloadAs?: string) {
  try {
    const url = await getFileLink(storagePath, downloadAs);
    if (downloadAs) {
      const a = document.createElement("a");
      a.href = url;
      a.download = downloadAs;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  } catch (err) {
    toast.error(err instanceof Error ? err.message : "The file could not be opened.");
  }
}

/** "Travel history" button that opens the employee's Travel History (Travel Desk and MD/Director). */
export function TravelHistoryButton({ employeeId, employeeName, primary = false }: { employeeId: string; employeeName: string; primary?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={`button ${primary ? "button-primary" : "button-ghost"}`} onClick={() => setOpen(true)}>
        <History size={15} /> Travel history
      </button>
      {open && <TravelHistoryDialog employeeId={employeeId} employeeName={employeeName} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * Every document uploaded for one employee, oldest first: type, file (view or
 * download), when and who. New files are added; earlier ones always stay.
 */
export function TravelHistoryDialog({ employeeId, employeeName, onClose }: { employeeId: string; employeeName: string; onClose: () => void }) {
  const [rows, setRows] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [type, setType] = useState<HistoryUploadType>("passport");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setError("");
    try {
      setRows(await getTravelHistory(employeeId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the travel history.");
    } finally {
      setLoading(false);
    }
  }, [employeeId]);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(["documents"], load);
  // Replaced, deleted and renamed files: shown under the file name.
  const [changes, setChanges] = useState<Record<string, DocumentChange>>({});
  useEffect(() => { void listDocumentChanges(employeeId).then(setChanges, () => setChanges({})); }, [employeeId, rows]);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      await addHistoryDocument(employeeId, file, type);
      toast.success(`${historyTypeLabel(type)} added to ${employeeName}'s travel history.`);
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "The file could not be uploaded.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  const first = employeeName.split(" ")[0] || employeeName;

  return (
    <ModalPortal><div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="travel-history-title">
      <div className="confirm-dialog w-full text-left max-h-[90vh] overflow-y-auto" style={{ width: "min(960px, 100%)", maxWidth: "min(960px, 100%)" }}>
        <button type="button" className="icon-button dialog-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <span className="card-kicker">TRAVEL HISTORY</span>
        <h2 id="travel-history-title">{employeeName}</h2>
        <p className="text-sm opacity-70 mt-2">Every ticket, passport and other document uploaded for {first}, oldest first. Earlier files are kept when new ones are added. Only the Travel Desk and the MD/Director can see this.</p>

        <div className="flex flex-wrap items-center gap-2 mt-4">
          <label className="sr-only" htmlFor="travel-history-type">Document type</label>
          <select id="travel-history-type" className="button button-ghost" value={type} onChange={(e) => setType(e.target.value as HistoryUploadType)} disabled={busy}>
            {HISTORY_UPLOAD_TYPES.map((t) => <option key={t} value={t}>{historyTypeLabel(t)}</option>)}
          </select>
          <button type="button" className="button button-ghost" disabled={busy} onClick={() => input.current?.click()}>
            <Upload size={15} /> {busy ? "Uploading…" : "Add a document"}
          </button>
          <input ref={input} type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/*" onChange={(e) => void onFile(e.target.files?.[0])} />
          {!loading && rows.length > 0 && <span className="ml-auto text-xs opacity-70">{rows.length} document{rows.length === 1 ? "" : "s"}</span>}
        </div>

        {error && <div className="mt-3"><ErrorNotice message={error} onRetry={load} /></div>}

        <div className="mt-3">
          {loading ? <Loading /> : rows.length === 0 ? (
            error ? null : <Empty title="No previous uploads" description={`Nothing has been uploaded for ${first} yet. Tickets, passports and other documents appear here as soon as they are added.`} />
          ) : (
            <div className="responsive-table">
              <table>
                <thead><tr><th>Uploaded</th><th>Document type</th><th>File</th><th>Uploaded by</th><th>Trip</th></tr></thead>
                <tbody>
                  {rows.map((d) => (
                    <tr key={d.id}>
                      <td className="whitespace-nowrap">{when(d.uploaded_at)}</td>
                      <td><span className="font-semibold">{historyTypeLabel(d.document_type)}</span></td>
                      <td>
                        <span className="break-words">{d.original_filename}</span>
                        {changes[d.id] && <span className="table-subline">{changeLabel(changes[d.id], when)}</span>}
                        <div className="flex flex-wrap gap-2 mt-1">
                          <button type="button" className="table-action" onClick={() => void openFile(d.storage_path)} aria-label={`View ${d.original_filename}`}><Eye size={12} className="inline" /> View</button>
                          <button type="button" className="table-action" onClick={() => void openFile(d.storage_path, d.original_filename)} aria-label={`Download ${d.original_filename}`}><Download size={12} className="inline" /> Download</button>
                        </div>
                      </td>
                      <td>{uploaderLabel(d.uploaded_by_name, d.uploaded_by_role)}</td>
                      <td>{d.travel_request_id ? <>{tripLabel(d.trip_origin, d.trip_destination) || "Trip"}<div className="table-subline">{formatDate(d.trip_date)}</div></> : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="dialog-actions">
          <button type="button" className="button button-ghost" onClick={onClose}>Close</button>
        </div>
      </div>
    </div></ModalPortal>
  );
}

/** Site manager and site action for each approved request on the desk, kept fresh. */
export function useTicketSiteStatus(requests: TravelRequest[]): Record<string, TicketSiteStatus> {
  const [byRequest, setByRequest] = useState<Record<string, TicketSiteStatus>>({});
  const key = requests.filter((r) => TICKET_READY.has(r.status)).map((r) => r.id).join(",");
  const load = useCallback(async () => {
    const ids = key ? key.split(",") : [];
    try {
      setByRequest(ids.length ? await getTicketSiteStatus(ids) : {});
    } catch {
      setByRequest({});
    }
  }, [key]);
  useEffect(() => { void load(); }, [load]);
  useLiveRefresh(["demobilization_requests", "site_manager_assignments"], load);
  return byRequest;
}

/**
 * On an approved request: who the employee's site manager is, what the site
 * team asked for (Demobilize or Other), and the Travel History to check
 * before booking.
 */
export function SiteActionNotice({ request, status, hasTicket }: { request: TravelRequest; status: TicketSiteStatus | undefined; hasTicket: boolean }) {
  if (!TICKET_READY.has(request.status)) return null;
  const name = request.employee?.full_name ?? "Employee";
  const check = needsHistoryCheck(status);
  return (
    <div className="ticket-strip" style={check ? { borderColor: "var(--saffron)", background: "var(--saffron-soft)" } : undefined}>
      <div className="ticket-strip-head">
        <span className="card-kicker flex items-center gap-1.5"><HardHat size={13} /> Site team</span>
        <TravelHistoryButton employeeId={request.employee_id} employeeName={name} primary={check} />
      </div>
      {check && status?.site_request_type ? (
        <div className="grid gap-1 text-sm">
          <span className="flex flex-wrap items-center gap-2">
            <strong>{requestTitle({ request_type: status.site_request_type, request_label: status.site_request_label })}</strong>
            {status.site_request_status && <DemobStatusBadge status={status.site_request_status} />}
          </span>
          <span className="text-xs opacity-70">
            Asked by {status.site_manager_name ?? "the site manager"}{status.site_request_route ? `, sent to the ${ROUTE_LABEL[status.site_request_route]}` : ""}{status.site_request_submitted_at ? ` on ${when(status.site_request_submitted_at)}` : ""}. Check the travel history before booking.
          </span>
        </div>
      ) : (
        <p className="text-xs opacity-70">
          {status?.site_manager_name
            ? hasTicket
              ? `Site manager ${status.site_manager_name} has the ticket and can ask for Demobilize or Other from their Site team page.`
              : `Site manager ${status.site_manager_name} gets the ticket as soon as you upload it.`
            : "No site manager for this employee. Tickets go only to the employee."}
        </p>
      )}
    </div>
  );
}

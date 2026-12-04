import { useCallback, useEffect, useMemo, useState } from "react";
import { ClipboardList, Download, FileCheck2, Search, UserMinus } from "lucide-react";
import { useLiveRefresh } from "../../lib/data/reports";
import { requestTitle, type RequestType } from "../../lib/data/siteManagers";
import { groupTicketsByTrip, historyTypeLabel, listSiteTeamTickets, tripActionState, tripLabel, type SiteTicket, type SiteTrip } from "../../lib/data/ticketSiteTeam";
import { Empty, ErrorNotice, Loading, formatDate } from "./common";
import { DemobStatusBadge, RouteBadge, when } from "./SiteParts";
import { openFile } from "./TravelHistory";
import { DocumentActions } from "./DocumentActions";

/**
 * Site manager: tickets the Travel Desk attached to approved requests of the
 * employees on their team. From each trip they can send a Demobilize or Other
 * request (to the MD/Director or the Travel Desk, chosen in the next step).
 */
export function SiteTickets({ onAction, reloadKey }: { onAction: (trip: SiteTrip, type: RequestType) => void; reloadKey?: number }) {
  const [rows, setRows] = useState<SiteTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      setRows(await listSiteTeamTickets());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the tickets for your team.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load, reloadKey]);
  // A new ticket arrives as a notification; the site manager cannot read the documents table itself.
  useLiveRefresh(["notifications", "demobilization_requests", "site_manager_assignments"], load);

  const trips = useMemo(() => {
    const term = q.trim().toLowerCase();
    return groupTicketsByTrip(rows).filter((t) => !term || [t.employee_name, t.employee_code, t.trip_origin, t.trip_destination]
      .some((v) => (v ?? "").toLowerCase().includes(term)));
  }, [rows, q]);

  if (loading) return <div className="panel"><Loading /></div>;

  return (
    <>
      {error && <ErrorNotice message={error} onRetry={load} />}
      <div className="panel p-4 flex flex-wrap gap-2 items-center">
        <div className="search-field flex-1 min-w-[200px] max-w-none"><Search size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Employee or place" aria-label="Search tickets" maxLength={80} /></div>
      </div>
      {trips.length === 0 ? (
        <div className="panel"><Empty title={rows.length ? "No tickets match" : "No tickets yet"} description={rows.length ? "Change the search." : "When the Travel Desk adds a ticket for someone on your team, it appears here and you get a notification."} /></div>
      ) : (
        <div className="grid gap-3">
          {trips.map((t) => {
            const state = tripActionState(t);
            return (
              <article key={t.travel_request_id} className="panel p-4 grid gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{t.employee_name}</span>
                  <span className="text-xs opacity-60">{t.employee_code ?? ""} · {tripLabel(t.trip_origin, t.trip_destination) || "Trip"} · {formatDate(t.trip_date)}{t.trip_return_date ? ` to ${formatDate(t.trip_return_date)}` : ""}</span>
                  {state === "done" && t.site_request_route && <span className="ml-auto flex flex-wrap gap-2"><RouteBadge route={t.site_request_route} />{t.site_request_status && <DemobStatusBadge status={t.site_request_status} />}</span>}
                </div>

                <div className="ticket-strip">
                  <div className="ticket-strip-head">
                    <span className="card-kicker flex items-center gap-1.5"><FileCheck2 size={13} /> Tickets from the Travel Desk</span>
                  </div>
                  <ul className="ticket-list">
                    {t.tickets.map((d) => (
                      <li key={d.document_id}>
                        <button type="button" className="ticket-chip" onClick={() => void openFile(d.storage_path)} title={`Open ${d.original_filename}`}>
                          <span className="ticket-chip-type">{historyTypeLabel(d.document_type)}</span>
                          <span className="ticket-chip-name">{d.original_filename}</span>
                          <span className="ticket-chip-date">{when(d.uploaded_at)}</span>
                          <Download size={14} />
                        </button>
                        <DocumentActions doc={{ id: d.document_id, employee_id: d.employee_id, original_filename: d.original_filename }} onChanged={() => void load()} />
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="border-t pt-3 flex flex-wrap items-center gap-2" style={{ borderColor: "var(--line)" }}>
                  {state === "done" ? (
                    <span className="text-sm"><strong>{requestTitle({ request_type: t.site_request_type ?? "demobilization", request_label: t.site_request_label })}</strong> sent for this trip.</span>
                  ) : state === "busy" ? (
                    <span className="text-xs opacity-70">{t.employee_name} already has an open request. You can send another once it is decided or withdrawn.</span>
                  ) : (
                    <>
                      <span className="text-sm opacity-80 mr-auto">Site team action for this trip:</span>
                      <button type="button" className="button button-primary" onClick={() => onAction(t, "demobilization")}><UserMinus size={15} /> Demobilize</button>
                      <button type="button" className="button button-ghost" onClick={() => onAction(t, "other")}><ClipboardList size={15} /> Other</button>
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}

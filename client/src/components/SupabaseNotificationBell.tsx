import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { AlertTriangle, Bell, BellOff, BellRing, CheckCircle2, Clock3, Download, FileText, Plane, Receipt, Ticket, Users, XCircle } from "lucide-react";
import {
  disablePush,
  enablePush,
  getPushState,
  listNotifications,
  markNotificationsRead,
  notificationTime,
  refreshPushRegistration,
  safeNotificationLink,
  unreadNotificationCount,
  type AppNotification,
  type PushState,
} from "../lib/data/notifications";
import { useLiveRefresh } from "../lib/data/reports";
import { canPromptInstall, isInstalledApp, onInstallAvailabilityChange, promptInstall, pushNeedsInstallFirst } from "../lib/pwa";

/**
 * The bell in the top bar for the Supabase portals. Same look as the original
 * bell (index.css .notification-*). Shows the person's inbox, updates live,
 * and lets them turn on notifications on this phone or computer.
 */

// Colour family per kind, reusing the original bell's classes.
function toneClass(kind: string): string {
  if (kind === "request_urgent") return "notification-type-request_rejected";
  if (/rejected|cancelled|trip_declined/.test(kind)) return "notification-type-request_rejected";
  if (kind === "trip_accepted") return "notification-type-request_approved";
  if (/approved|booking_created|ticket_sent|reimbursed/.test(kind)) return "notification-type-request_approved";
  return "";
}

function kindIcon(kind: string): ReactNode {
  if (kind === "request_urgent") return <AlertTriangle size={14} />;
  if (kind.startsWith("expense")) return <Receipt size={14} />;
  if (kind === "ticket_sent") return <Ticket size={14} />;
  if (kind === "document_received") return <FileText size={14} />;
  if (kind === "booking_created" || kind === "trip_assigned") return <Plane size={14} />;
  if (kind === "trip_accepted") return <CheckCircle2 size={14} />;
  if (kind === "trip_declined") return <XCircle size={14} />;
  if (/rejected|cancelled/.test(kind)) return <XCircle size={14} />;
  if (/approved/.test(kind)) return <CheckCircle2 size={14} />;
  if (kind === "request_submitted") return <Users size={14} />;
  return <Bell size={14} />;
}

// Unread urgent trips (within 7 days) stay at the top until they are opened.
const isUrgentUnread = (n: AppNotification) => n.kind === "request_urgent" && !n.read_at;
function urgentUnreadFirst(list: AppNotification[]): AppNotification[] {
  return [...list.filter(isUrgentUnread), ...list.filter((n) => !isUrgentUnread(n))];
}

export function SupabaseNotificationBell() {
  const [, navigate] = useLocation();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [push, setPush] = useState<PushState>("unsupported");
  const [installable, setInstallable] = useState(canPromptInstall());

  const loadCount = useCallback(() => {
    unreadNotificationCount().then(setUnread).catch(() => undefined);
  }, []);

  const refresh = useCallback(async () => {
    const [next, count] = await Promise.all([listNotifications(), unreadNotificationCount()]);
    setItems(urgentUnreadFirst(next));
    setUnread(count);
  }, []);

  useEffect(() => {
    loadCount();
    getPushState().then(setPush).catch(() => undefined);
    refreshPushRegistration().catch(() => undefined);
    const timer = setInterval(loadCount, 60_000);
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "trapple-notification") loadCount();
    };
    navigator.serviceWorker?.addEventListener("message", onMessage);
    const offInstall = onInstallAvailabilityChange(() => setInstallable(canPromptInstall()));
    return () => {
      clearInterval(timer);
      navigator.serviceWorker?.removeEventListener("message", onMessage);
      offInstall();
    };
  }, [loadCount]);

  // New rows arrive live; the panel refreshes too while it is open.
  useLiveRefresh(["notifications"], () => (open ? refresh().catch(() => undefined) : loadCount()));

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError("");
    refresh()
      .catch((e) => setError(e instanceof Error ? e.message : "Notifications are unavailable right now."))
      .finally(() => setLoading(false));
  }, [open, refresh]);

  async function openItem(item: AppNotification) {
    if (!item.read_at) {
      setItems((list) => list.map((n) => (n.id === item.id ? { ...n, read_at: new Date().toISOString() } : n)));
      setUnread((n) => Math.max(0, n - 1));
      markNotificationsRead([item.id]).catch(() => loadCount());
    }
    const link = safeNotificationLink(item.link);
    if (link) {
      setOpen(false);
      navigate(link);
    }
  }

  async function markAll() {
    setBusy("all");
    try {
      await markNotificationsRead();
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Notifications could not be marked as read.");
    } finally {
      setBusy(null);
    }
  }

  async function togglePush() {
    setBusy("push");
    try {
      const next = push === "on" ? await disablePush() : await enablePush();
      setPush(next);
      if (next === "on") toast.success("Notifications are on for this device.");
      else if (next === "blocked") toast.error("Notifications are blocked. Allow them for Trapple in your phone or browser settings.");
      else if (push === "on") toast.success("Notifications are off for this device.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Notifications could not be changed.");
    } finally {
      setBusy(null);
    }
  }

  async function install() {
    const done = await promptInstall().catch(() => false);
    setInstallable(canPromptInstall());
    if (done) toast.success("Trapple is installed. Open it from your home screen.");
  }

  function pushFooter(): ReactNode {
    if (pushNeedsInstallFirst()) {
      return (
        <p className="push-settings-hint">
          To get notifications on this iPhone, tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>, and open Trapple from there.
        </p>
      );
    }
    if (push === "unsupported" || push === "not-configured") return null;
    if (push === "blocked") {
      return <p className="push-settings-hint">Notifications are blocked for Trapple. Allow them in your phone or browser settings.</p>;
    }
    return (
      <button type="button" className="button button-ghost push-settings-button" disabled={busy === "push"} onClick={togglePush}>
        {push === "on" ? <BellOff size={14} /> : <BellRing size={14} />}
        {busy === "push" ? "Updating…" : push === "on" ? "Turn off notifications on this device" : "Turn on notifications on this device"}
      </button>
    );
  }

  const footer = pushFooter();
  const showInstall = installable && !isInstalledApp();

  return (
    <div className="notification-wrap">
      <button
        type="button"
        className="icon-button notification-button"
        aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Bell size={18} />
        {unread > 0 && <span className="notification-count">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <>
          <button type="button" className="notification-dismiss" aria-label="Close notifications" onClick={() => setOpen(false)} />
          <section className="notification-panel" aria-label="Notifications">
            <div className="notification-panel-header">
              <div>
                <span className="card-kicker">TRAPPLE INBOX</span>
                <h2>Notifications</h2>
              </div>
              {unread > 0 && (
                <button type="button" className="text-link" disabled={busy === "all"} onClick={markAll}>
                  {busy === "all" ? "Updating…" : "Mark all as read"}
                </button>
              )}
            </div>
            {loading && !items.length ? (
              <div className="notification-state"><Clock3 size={18} /> Loading notifications…</div>
            ) : error ? (
              <div className="notification-state notification-error"><XCircle size={18} />{error}</div>
            ) : items.length ? (
              <div className="notification-list">
                {items.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    className={`notification-item ${item.read_at ? "read" : "unread"}`}
                    onClick={() => openItem(item)}
                  >
                    <span className={`notification-type ${toneClass(item.kind)}`}>{kindIcon(item.kind)}</span>
                    <span className="notification-copy">
                      <strong>{item.title}</strong>
                      {item.body && <span>{item.body}</span>}
                      <small>{notificationTime(item.created_at)}</small>
                    </span>
                    {!item.read_at && <span className="notification-unread-dot" />}
                  </button>
                ))}
              </div>
            ) : (
              <div className="notification-state">
                <Bell size={20} />
                <strong>You’re all caught up</strong>
                <span>Important travel activity will appear here.</span>
              </div>
            )}
            {(footer || showInstall) && (
              <div className="push-settings">
                {footer}
                {showInstall && (
                  <button type="button" className="button button-ghost push-settings-button" onClick={install}>
                    <Download size={14} /> Install Trapple on this device
                  </button>
                )}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

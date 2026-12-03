import { z } from "zod";
import { getSupabase } from "../supabase";
import { pushSupported } from "../pwa";
import { friendlyError } from "./travel";

/**
 * The notification inbox (the bell) and phone / browser push.
 * Rows are written by the database when something happens (a request is
 * raised, approved, booked, a ticket is attached …); see
 * supabase/migrations/20261203120000_notifications.sql. People only ever read
 * their own, mark them read, and turn push on or off for their own devices.
 */

export type AppNotification = {
  id: string;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  read_at: string | null;
  created_at: string;
};

const COLUMNS = "id, kind, title, body, link, read_at, created_at";

export async function listNotifications(limit = 30): Promise<AppNotification[]> {
  const { data, error } = await getSupabase()
    .from("notifications")
    .select(COLUMNS)
    .order("created_at", { ascending: false })
    .limit(Math.min(Math.max(limit, 1), 100));
  if (error) throw friendlyError(error, "Notifications are unavailable right now.");
  return (data ?? []) as AppNotification[];
}

export async function unreadNotificationCount(): Promise<number> {
  const { count, error } = await getSupabase()
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .is("read_at", null);
  if (error) throw friendlyError(error, "Notifications are unavailable right now.");
  return count ?? 0;
}

const idList = z.array(z.string().uuid()).max(100);

/** Marks the given notifications as read, or all of them when no ids are passed. */
export async function markNotificationsRead(ids?: string[]): Promise<void> {
  const p_ids = ids ? idList.parse(ids) : null;
  const { error } = await getSupabase().rpc("notifications_mark_read", { p_ids });
  if (error) throw friendlyError(error, "Notifications could not be marked as read.");
}

// ---------------------------------------------------------------------------
// Push
// ---------------------------------------------------------------------------
const env = ((typeof import.meta !== "undefined" && import.meta.env) || {}) as Record<string, string | undefined>;
const VAPID_PUBLIC_KEY = (env.VITE_VAPID_PUBLIC_KEY ?? "").trim();

/** Push is set up for this build (the public key is in the Amplify settings). */
export function pushConfigured(): boolean {
  return /^[A-Za-z0-9_-]{80,100}$/.test(VAPID_PUBLIC_KEY);
}

function keyBytes(base64url: string): ArrayBuffer {
  const padded = base64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64url.length / 4) * 4, "=");
  const raw = atob(padded);
  const buffer = new ArrayBuffer(raw.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return buffer;
}

export type PushState = "unsupported" | "not-configured" | "blocked" | "off" | "on";

export async function getPushState(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  if (!pushConfigured()) return "not-configured";
  if (Notification.permission === "denied") return "blocked";
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === "granted" ? "on" : "off";
}

const subscriptionSchema = z.object({
  endpoint: z.string().url().startsWith("https://").max(1000),
  keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
});

/** Asks permission (must be called from a tap) and registers this device. */
export async function enablePush(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  if (!pushConfigured()) return "not-configured";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "blocked" : "off";

  const reg = (await navigator.serviceWorker.getRegistration("/")) ?? (await navigator.serviceWorker.register("/sw.js", { scope: "/" }));
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription())
    ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) }));
  const parsed = subscriptionSchema.parse(sub.toJSON());

  const { error } = await getSupabase().rpc("push_subscribe", {
    p_endpoint: parsed.endpoint,
    p_p256dh: parsed.keys.p256dh,
    p_auth: parsed.keys.auth,
    p_user_agent: navigator.userAgent.slice(0, 300),
  });
  if (error) throw friendlyError(error, "This device could not be registered for notifications.");
  return "on";
}

/** Stops notifications on this device. */
export async function disablePush(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    const { error } = await getSupabase().rpc("push_unsubscribe", { p_endpoint: sub.endpoint });
    await sub.unsubscribe().catch(() => false);
    if (error) throw friendlyError(error, "Notifications could not be turned off.");
  }
  return "off";
}

/**
 * Re-registers this device with the signed-in person when push is already on
 * (after signing in, or when a different person signs in on the same phone).
 */
export async function refreshPushRegistration(): Promise<void> {
  if (!pushSupported() || !pushConfigured() || Notification.permission !== "granted") return;
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  const parsed = subscriptionSchema.safeParse(sub.toJSON());
  if (!parsed.success) return;
  await getSupabase().rpc("push_subscribe", {
    p_endpoint: parsed.data.endpoint,
    p_p256dh: parsed.data.keys.p256dh,
    p_auth: parsed.data.keys.auth,
    p_user_agent: navigator.userAgent.slice(0, 300),
  });
}

/** "2 min ago", "3 h ago", "Yesterday", "12 Dec" (en-IN). */
export function notificationTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  const diff = Math.max(0, now.getTime() - then.getTime());
  const min = Math.floor(diff / 60000);
  if (min < 1) return "Just now";
  if (min < 60) return `${min} min ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} h ago`;
  if (hours < 48) return "Yesterday";
  return then.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

/** Only in-app paths are followed; anything else opens the home screen. */
export function safeNotificationLink(link: string | null | undefined): string | null {
  return link && /^\/[A-Za-z0-9/_?=&.-]*$/.test(link) && !link.startsWith("//") ? link : null;
}

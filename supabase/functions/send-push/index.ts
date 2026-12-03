// POST /functions/v1/send-push
// Body: { "notification_id": "<uuid>" }
// Header: x-push-secret: <PUSH_WEBHOOK_SECRET>
//
// Called by the database (private.dispatch_push, through pg_net) right after a
// notification row is written. Sends it as a Web Push message to every phone
// or browser the person turned notifications on for, and forgets devices the
// push service says are gone. Browsers and people never call this function:
// it only accepts the shared secret that is saved in private.push_config.
//
// Secrets (Supabase function secrets, never in the repo):
//   PUSH_WEBHOOK_SECRET  same value as private.push_config.webhook_secret
//   VAPID_KEYS_JSON      {"publicKey":{…},"privateKey":{…}} from scripts/generate-vapid-keys.mjs
//   VAPID_CONTACT        e.g. mailto:traveldesk@mahathiinfra.com
import * as webpush from "jsr:@negrel/webpush@0.5.0";
import { adminClient } from "../_shared/auth.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

/** Compares two strings without leaking where they differ through timing. */
function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// Built on every call (cheap), so a key changed in Supabase secrets is used at
// once instead of a copy kept by a warm worker.
async function appServer(): Promise<webpush.ApplicationServer> {
  const raw = Deno.env.get("VAPID_KEYS_JSON");
  if (!raw) throw new Error("VAPID_KEYS_JSON is not set");
  const vapidKeys = await webpush.importVapidKeys(JSON.parse(raw), { extractable: false });
  return await webpush.ApplicationServer.new({
    contactInformation: Deno.env.get("VAPID_CONTACT") || "mailto:traveldesk@example.com",
    vapidKeys,
  });
}

/** What the push service answered, for the logs (never the message itself). */
async function describeFailure(e: unknown): Promise<string> {
  if (e instanceof webpush.PushMessageError) {
    const body = await e.response.text().catch(() => "");
    return `push service answered ${e.response.status} ${e.response.statusText} ${body.slice(0, 300)}`.trim();
  }
  if (e instanceof Error) return `${e.name}: ${e.message}`;
  return String(e);
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });

  const expected = Deno.env.get("PUSH_WEBHOOK_SECRET") ?? "";
  if (expected.length < 32 || !sameSecret(req.headers.get("x-push-secret") ?? "", expected)) {
    return reply(401, { error: "Not allowed" });
  }

  let id: unknown;
  try {
    id = (await req.json())?.notification_id;
  } catch {
    return reply(400, { error: "Invalid request" });
  }
  if (typeof id !== "string" || !UUID.test(id)) return reply(400, { error: "Invalid request" });

  try {
    const db = adminClient();
    const { data: note, error } = await db
      .from("notifications")
      .select("id, recipient_id, kind, title, body, link, created_at")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    if (!note) return reply(404, { error: "Not found" });

    const { data: devices, error: devError } = await db
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth_key")
      .eq("profile_id", note.recipient_id);
    if (devError) throw devError;
    if (!devices?.length) return reply(200, { sent: 0 });

    const server = await appServer();
    const message = JSON.stringify({
      id: note.id,
      kind: note.kind,
      title: note.title,
      body: note.body,
      url: note.link || "/",
    });

    let sent = 0;
    const gone: string[] = [];
    const used: string[] = [];
    await Promise.all(devices.map(async (d) => {
      try {
        const subscriber = server.subscribe({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth_key } });
        await subscriber.pushTextMessage(message, { ttl: 24 * 60 * 60, urgency: webpush.Urgency.High, topic: note.kind.slice(0, 32) });
        sent++;
        used.push(d.id);
      } catch (e) {
        if (e instanceof webpush.PushMessageError && (e.isGone() || e.response.status === 404)) {
          gone.push(d.id);
        } else {
          console.error(`push failed (${new URL(d.endpoint).host}): ${await describeFailure(e)}`);
        }
      }
    }));

    if (gone.length) await db.from("push_subscriptions").delete().in("id", gone);
    if (used.length) await db.from("push_subscriptions").update({ last_used_at: new Date().toISOString() }).in("id", used);
    if (sent) await db.from("notifications").update({ pushed_at: new Date().toISOString() }).eq("id", note.id);

    return reply(200, { sent, removed: gone.length });
  } catch (e) {
    console.error("send-push", e instanceof Error ? e.message : String(e));
    return reply(500, { error: "Push could not be sent" });
  }
});

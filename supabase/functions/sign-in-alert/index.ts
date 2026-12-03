// POST /functions/v1/sign-in-alert
// Body: { alert_id, email, name, device, ip, at }
// Header: x-alert-secret: <SIGN_IN_ALERT_SECRET>
//
// Called by the database (private.on_new_session, through pg_net) when a login
// signs in from a device it has not used before. Emails the person through
// Resend. Browsers and people never call this function: it only accepts the
// shared secret that is saved in private.sign_in_alert_config.
//
// Secrets (Supabase function secrets, never in the repo):
//   SIGN_IN_ALERT_SECRET  same value as private.sign_in_alert_config.webhook_secret (32+ characters)
//   RESEND_API_KEY        from resend.com > API Keys (sending access only)
//   ALERT_FROM_EMAIL      e.g. "Trapple <security@mahathiinfra.com>" (a domain verified in Resend)
//   APP_URL               optional, the website address shown in the email
import { buildAlertEmail, parseAlert } from "./email.ts";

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

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });

  const expected = Deno.env.get("SIGN_IN_ALERT_SECRET") ?? "";
  if (expected.length < 32 || !sameSecret(req.headers.get("x-alert-secret") ?? "", expected)) {
    return reply(401, { error: "Not allowed" });
  }

  let alert;
  try {
    alert = parseAlert(await req.json());
  } catch {
    return reply(400, { error: "Invalid request" });
  }
  if (!alert) return reply(400, { error: "Invalid request" });

  const apiKey = Deno.env.get("RESEND_API_KEY") ?? "";
  const from = Deno.env.get("ALERT_FROM_EMAIL") ?? "";
  if (!apiKey || !from) {
    console.error("sign-in-alert: RESEND_API_KEY or ALERT_FROM_EMAIL is not set");
    return reply(503, { error: "Email is not set up" });
  }
  const appUrl = Deno.env.get("APP_URL") || "https://main.d27refhdsen811.amplifyapp.com";
  const email = buildAlertEmail(alert, appUrl);

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [alert.email], subject: email.subject, text: email.text, html: email.html }),
    });
    if (!res.ok) {
      console.error("sign-in-alert: Resend answered", res.status, (await res.text()).slice(0, 300));
      return reply(502, { error: "Email could not be sent" });
    }
    return reply(200, { sent: true });
  } catch (e) {
    console.error("sign-in-alert", e instanceof Error ? e.message : String(e));
    return reply(502, { error: "Email could not be sent" });
  }
});

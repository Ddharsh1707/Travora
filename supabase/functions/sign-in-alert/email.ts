// The "new sign-in to Trapple" email. Plain functions with no Deno APIs, so
// the app's test suite can check them (client/src/__tests__/sign_in_security.test.ts).

export type SignInAlert = {
  email: string;
  name: string;
  device: string;
  ip: string;
  at: string; // ISO time of the sign-in
};

const EMAIL = /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/;

/** Checks the body the database sends; returns null when anything is off. */
export function parseAlert(body: unknown): SignInAlert | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const alert: SignInAlert = {
    email: text(b.email, 254).toLowerCase(),
    name: text(b.name, 120),
    device: text(b.device, 80) || "an unknown device",
    ip: text(b.ip, 64),
    at: text(b.at, 64),
  };
  if (!EMAIL.test(alert.email)) return null;
  if (!alert.at || Number.isNaN(Date.parse(alert.at))) return null;
  return alert;
}

/** Escapes text for HTML. Every value from the database goes through this. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** "3 Dec 2026, 1:19 pm IST" */
export function formatIndianTime(iso: string): string {
  const when = new Date(iso);
  const text = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(when);
  return `${text} IST`;
}

export function buildAlertEmail(alert: SignInAlert, appUrl: string): { subject: string; text: string; html: string } {
  const greeting = alert.name ? `Hi ${alert.name.split(/\s+/)[0]},` : "Hi,";
  const when = formatIndianTime(alert.at);
  const where = alert.ip ? ` (network address ${alert.ip})` : "";
  const subject = "New sign-in to Trapple";
  const text = [
    greeting,
    "",
    `Your Trapple account was just signed in to from a device it hasn't seen before: ${alert.device}, on ${when}${where}.`,
    "",
    "If this was you, there's nothing to do.",
    "",
    "If it wasn't you, change your password straight away and tell the Travel Desk, so they can sign the device out and check your account.",
    "",
    `Trapple: ${appUrl}`,
  ].join("\n");
  const e = escapeHtml;
  const html = `<!doctype html>
<html><body style="margin:0;padding:24px;background:#f6f4ef;font-family:Arial,Helvetica,sans-serif;color:#1c2731">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e4e0d6;border-radius:10px;padding:24px">
    <p style="margin:0 0 4px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#8a6a1f">Trapple security</p>
    <h1 style="margin:0 0 16px;font-size:20px">New sign-in to your account</h1>
    <p style="margin:0 0 12px">${e(greeting)}</p>
    <p style="margin:0 0 12px">Your Trapple account was just signed in to from a device it hasn't seen before.</p>
    <table style="border-collapse:collapse;margin:0 0 16px;font-size:14px">
      <tr><td style="padding:4px 16px 4px 0;color:#5d6b76">Device</td><td style="padding:4px 0"><strong>${e(alert.device)}</strong></td></tr>
      <tr><td style="padding:4px 16px 4px 0;color:#5d6b76">When</td><td style="padding:4px 0">${e(when)}</td></tr>
      ${alert.ip ? `<tr><td style="padding:4px 16px 4px 0;color:#5d6b76">Network address</td><td style="padding:4px 0">${e(alert.ip)}</td></tr>` : ""}
    </table>
    <p style="margin:0 0 12px">If this was you, there's nothing to do.</p>
    <p style="margin:0 0 20px"><strong>If it wasn't you,</strong> change your password straight away and tell the Travel Desk, so they can sign the device out and check your account.</p>
    <p style="margin:0;font-size:12px;color:#5d6b76">Sent by <a href="${e(appUrl)}" style="color:#1b7f79">Trapple</a> for ${e(alert.email)}.</p>
  </div>
</body></html>`;
  return { subject, text, html };
}

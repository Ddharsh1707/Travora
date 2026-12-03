import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { notificationTime, pushConfigured, safeNotificationLink } from "../lib/data/notifications.ts";
import { isInstalledApp, pushNeedsInstallFirst } from "../lib/pwa.ts";

const root = path.resolve(import.meta.dirname, "../../..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");

describe("Notification helpers", () => {
  test("times read like the rest of the app (en-IN)", () => {
    const now = new Date("2026-12-03T12:00:00+05:30");
    assert.equal(notificationTime("2026-12-03T11:59:40+05:30", now), "Just now");
    assert.equal(notificationTime("2026-12-03T11:45:00+05:30", now), "15 min ago");
    assert.equal(notificationTime("2026-12-03T09:00:00+05:30", now), "3 h ago");
    assert.equal(notificationTime("2026-12-02T09:00:00+05:30", now), "Yesterday");
    assert.match(notificationTime("2026-11-20T09:00:00+05:30", now), /20 Nov/);
    assert.equal(notificationTime("2026-12-03T12:05:00+05:30", now), "Just now", "clock skew never shows a negative time");
  });

  test("only in-app links are followed", () => {
    assert.equal(safeNotificationLink("/travel/requests"), "/travel/requests");
    assert.equal(safeNotificationLink("/travel/approvals?status=pending"), "/travel/approvals?status=pending");
    for (const bad of ["//evil.example", "https://evil.example", "javascript:alert(1)", "/travel/<script>", "", null, undefined]) {
      assert.equal(safeNotificationLink(bad as string | null | undefined), null, String(bad));
    }
  });

  test("push stays off until the public key is set for the build", () => {
    assert.equal(pushConfigured(), false);
  });

  test("outside a browser it is never treated as the installed app", () => {
    assert.equal(isInstalledApp(), false);
    assert.equal(pushNeedsInstallFirst(), false);
  });
});

describe("Installable app files", () => {
  test("manifest is valid and its icons exist", () => {
    const manifest = JSON.parse(read("client/public/manifest.webmanifest"));
    assert.equal(manifest.short_name, "Trapple");
    assert.equal(manifest.display, "standalone");
    assert.ok(manifest.icons.some((i: { sizes: string }) => i.sizes === "512x512"));
    assert.ok(manifest.icons.some((i: { purpose: string }) => i.purpose === "maskable"));
    for (const icon of manifest.icons) assert.ok(fs.existsSync(path.join(root, "client/public", icon.src)), icon.src);
  });

  test("the page links the manifest and the iPhone icon", () => {
    const html = read("client/index.html");
    assert.ok(html.includes('rel="manifest" href="/manifest.webmanifest"'));
    assert.ok(html.includes('rel="apple-touch-icon"'));
    assert.ok(fs.existsSync(path.join(root, "client/public/icons/apple-touch-icon.png")));
  });

  test("the service worker never caches app code or travel data", () => {
    const sw = read("client/public/sw.js");
    assert.ok(!/caches\.open|cache\.put|cache\.addAll/.test(sw), "no Cache Storage writes");
    assert.ok(sw.includes('req.mode !== "navigate"'), "only page loads are handled");
    assert.ok(sw.includes('data.url.startsWith("/")'), "a notification can only open an in-app page");
  });

  test("Amplify serves the worker and manifest as files, not the app page", () => {
    const rewrite = read("deploy/aws/amplify-rewrites.json");
    for (const ext of ["js", "png", "webmanifest"]) assert.ok(rewrite.includes(ext), ext);
  });

  test("a browser tab still keeps the session only until the tab closes", () => {
    const src = read("client/src/lib/supabase.ts");
    assert.ok(src.includes("isInstalledApp() ? window.localStorage : window.sessionStorage"));
  });

  test("signing out stops this device getting the person's notifications", () => {
    const src = read("client/src/lib/supabaseAuth.ts");
    const signOut = src.slice(src.indexOf("export async function supabaseSignOut"));
    assert.ok(signOut.indexOf("disablePush") < signOut.indexOf("auth.signOut"));
  });
});

describe("Notification events (database)", () => {
  const sql = read("supabase/migrations/20261203120000_notifications.sql");
  test("every event the old bell had is covered, plus tickets, expenses and group bookings", () => {
    for (const kind of [
      "request_submitted", "request_approved", "request_rejected", "booking_created", "booking_cancelled",
      "ticket_sent", "document_received", "expense_submitted", "expense_approved", "expense_rejected",
      "expense_reimbursed", "expense_withdrawn",
    ]) {
      assert.ok(sql.includes(`'${kind}'`), kind);
    }
  });
  test("a notification failure never blocks the action", () => {
    const fns = sql.match(/create or replace function private\.notify_on_[a-z_]+\(\)[\s\S]*?\$\$;/g) ?? [];
    assert.equal(fns.length, 5);
    for (const fn of fns) assert.ok(fn.includes("exception when others then"), fn.slice(0, 60));
  });
  test("send-push only accepts the shared secret and is deployed", () => {
    const fn = read("supabase/functions/send-push/index.ts");
    assert.ok(fn.includes("x-push-secret") && fn.includes("sameSecret("));
    assert.ok(read(".github/workflows/deploy-functions.yml").includes("document-extract send-push"));
    assert.ok(read("supabase/config.toml").includes("[functions.send-push]"));
  });
});

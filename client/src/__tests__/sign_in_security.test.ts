import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isSessionEnded, ssoErrorFromUrl, weakPasswordReasons } from "../lib/supabaseAuth.ts";
import { isCaptchaEnabled } from "../lib/turnstile.ts";
import { buildAlertEmail, escapeHtml, formatIndianTime, parseAlert } from "../../../supabase/functions/sign-in-alert/email.ts";

const root = path.resolve(process.cwd());
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");

describe("Google sign-in", () => {
  test("no error in the address: nothing to show", () => {
    assert.equal(ssoErrorFromUrl("?sso=google&code=abc", ""), null);
  });
  test("cancelled at Google", () => {
    assert.equal(ssoErrorFromUrl("?sso=google&error=access_denied&error_description=The+user+denied", ""), "Google sign-in was cancelled.");
  });
  test("an account Supabase will not create (sign-ups off, outside domain) gets a clear message", () => {
    const msg = ssoErrorFromUrl("?sso=google", "#error=server_error&error_code=signup_disabled&error_description=Signups+not+allowed+for+this+instance");
    assert.match(msg ?? "", /company Google account/);
  });
  test("any other failure asks to try again", () => {
    assert.equal(ssoErrorFromUrl("?error=server_error&error_description=Unable+to+exchange+external+code", ""), "Google sign-in did not finish. Please try again.");
  });
  test("the login page only offers Google when it is switched on, and comes back to /login", () => {
    const src = read("client/src/lib/supabaseAuth.ts");
    assert.match(src, /VITE_ENABLE_GOOGLE_SIGNIN === "true"/);
    assert.match(src, /provider: "google"/);
    assert.match(src, /\/login\?sso=google/);
  });
  test("Google accounts only get a record for allowed company domains (database)", () => {
    const sql = read("supabase/migrations/20261203170000_sign_in_security.sql");
    assert.match(sql, /v_meta ->> 'signup_source' = 'self' or v_google/);
    assert.match(sql, /private\.signup_domain_allowed\(new\.email\)/);
    assert.match(sql, /'employee',\s+-- always the lowest role/);
  });
});

describe("Leaked-password protection", () => {
  test("reads Supabase's reasons from an error or a sign-in answer", () => {
    assert.deepEqual(weakPasswordReasons({ code: "weak_password", reasons: ["pwned"] }), ["pwned"]);
    assert.deepEqual(weakPasswordReasons({ weakPassword: { reasons: ["pwned", "length"] } }), ["pwned", "length"]);
    assert.deepEqual(weakPasswordReasons({ weak_password: { reasons: ["characters"] } }), ["characters"]);
    assert.deepEqual(weakPasswordReasons({ message: "Invalid login credentials" }), []);
    assert.deepEqual(weakPasswordReasons(null), []);
  });
  test("sign-up, new password and sign-in all handle a breached password", () => {
    const src = read("client/src/lib/supabaseAuth.ts");
    assert.ok((src.match(/includes\("pwned"\)/g) ?? []).length >= 3);
  });
});

describe("CAPTCHA (Cloudflare Turnstile)", () => {
  test("off when no site key is set, so the build still works before setup", () => {
    assert.equal(isCaptchaEnabled, false);
  });
  test("the token goes to Supabase on sign-in, sign-up, resend and reset", () => {
    const src = read("client/src/lib/supabaseAuth.ts");
    assert.ok((src.match(/captchaToken/g) ?? []).length >= 8, "captchaToken is passed through");
    const page = read("client/src/pages/LoginPage.tsx");
    for (const action of ["sign_in", "sign_up", "resend"]) assert.ok(page.includes(`action="${action}"`), action);
  });
  test("the site allows Cloudflare's script and frame and nothing else new", () => {
    for (const f of ["customHttp.yml", "vercel.json"]) {
      const src = read(f);
      assert.match(src, /script-src 'self' https:\/\/challenges\.cloudflare\.com;/, f);
      assert.match(src, /frame-src 'self' blob: data: https:\/\/\*\.supabase\.co https:\/\/challenges\.cloudflare\.com;/, f);
    }
  });
  test("only the public site key reaches the browser", () => {
    const src = read("client/src/lib/turnstile.ts");
    assert.match(src, /VITE_TURNSTILE_SITE_KEY/);
    assert.ok(!/SECRET/.test(src.replace(/secret key lives only in Supabase/g, "")));
  });
});

describe("Sign-out when access changes", () => {
  test("Supabase answers for an ended session sign the person out", () => {
    assert.equal(isSessionEnded({ status: 403, code: "session_not_found", message: "Session from session_id claim in JWT does not exist" }), true);
    assert.equal(isSessionEnded({ status: 404, code: "user_not_found", message: "User not found" }), true);
    assert.equal(isSessionEnded({ status: 401, message: "invalid JWT: unable to parse or verify signature" }), true);
  });
  test("network problems do not sign anyone out", () => {
    assert.equal(isSessionEnded(null), false);
    assert.equal(isSessionEnded({ status: 0, message: "Failed to fetch" }), false);
    assert.equal(isSessionEnded({ status: 500, message: "Internal server error" }), false);
  });
  test("the database ends sessions on leaving, merging, role change and unlinking", () => {
    const sql = read("supabase/migrations/20261203170000_sign_in_security.sql");
    assert.match(sql, /after update of role, active, user_id, merged_into on public\.profiles/);
    for (const reason of ["login_unlinked", "left", "merged", "role_changed"]) assert.ok(sql.includes(`'${reason}'`), reason);
  });
  test("sign-out on role change is switched off until turned back on", () => {
    const off = read("supabase/migrations/20261203200000_role_change_signout_off.sql");
    assert.match(off, /end_sessions_on_role_change boolean not null default false/);
    assert.match(off, /v_reason = 'role_changed'\s+and not coalesce/);
  });
});

describe("New-device sign-in email", () => {
  const good = { alert_id: "x", email: "Ravi@Mahathi.example", name: "Ravi Kumar", device: "Safari on iPhone", ip: "49.36.1.2", at: "2026-12-03T07:49:00Z" };

  test("accepts the database's body and tidies the address", () => {
    const alert = parseAlert(good);
    assert.ok(alert);
    assert.equal(alert?.email, "ravi@mahathi.example");
  });
  test("refuses a body with no usable address or time", () => {
    assert.equal(parseAlert({ ...good, email: "not-an-email" }), null);
    assert.equal(parseAlert({ ...good, email: "a@b.c<script>" }), null);
    assert.equal(parseAlert({ ...good, at: "yesterday" }), null);
    assert.equal(parseAlert(null), null);
  });
  test("times are shown in India time", () => {
    assert.match(formatIndianTime("2026-12-03T07:49:00Z"), /3 Dec 2026, 1:19\s?pm IST/i);
  });
  test("the email names the device and time, and says what to do", () => {
    const alert = parseAlert(good)!;
    const mail = buildAlertEmail(alert, "https://trapple.example");
    assert.equal(mail.subject, "New sign-in to Trapple");
    assert.match(mail.text, /^Hi Ravi,/);
    assert.match(mail.text, /Safari on iPhone/);
    assert.match(mail.text, /If it wasn't you, change your password/);
    assert.match(mail.html, /49\.36\.1\.2/);
  });
  test("nothing from the database can inject HTML", () => {
    assert.equal(escapeHtml(`<img src=x onerror="a">'`), "&lt;img src=x onerror=&quot;a&quot;&gt;&#39;");
    const mail = buildAlertEmail(parseAlert({ ...good, name: "<b>Eve</b>", device: "<script>x</script>" })!, "https://trapple.example");
    assert.ok(!mail.html.includes("<script>"));
    assert.ok(!mail.html.includes("<b>Eve"));
  });
  test("the function is deployed and only the database can call it", () => {
    assert.match(read(".github/workflows/deploy-functions.yml"), /send-push sign-in-alert/);
    assert.match(read("supabase/config.toml"), /\[functions\.sign-in-alert\]\s*\nverify_jwt = false/);
    const sql = read("supabase/migrations/20261203170000_sign_in_security.sql");
    assert.match(sql, /'x-alert-secret', v_cfg\.webhook_secret/);
    assert.match(sql, /revoke all on private\.sign_in_alert_config from public, anon, authenticated/);
  });
});

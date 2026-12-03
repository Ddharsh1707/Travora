# Sign-in security: setup guide

Five protections for signing in to Trapple. The code is in the app; each one
also needs a one-time setting in Supabase, Google, Cloudflare or Resend. Until
a step is done, that protection is simply off and sign-in works as before.

| Protection | What the person sees | Setup needed |
| --- | --- | --- |
| Sign in with Google | A **Continue with Google** button on the login page | Google Cloud + Supabase + Amplify (step 1) |
| Leaked-password protection | Passwords found in data breaches are refused at sign-up and on reset; a warning after sign-in if their current one is leaked | One switch in Supabase (step 2) |
| CAPTCHA | Usually nothing (Cloudflare checks in the background); sometimes a tick box | Cloudflare + Supabase + Amplify (step 3) |
| Sign out when access changes | Signed out within about a minute when marked as left (role changes: off for now) | `supabase db push` (step 4) |
| New-device sign-in emails | "New sign-in to Trapple" email from a device they haven't used before | Resend + GitHub secrets + one SQL row (step 5) |

After changing any `VITE_` setting in Amplify, click **Redeploy this version**:
those values are built into the website.

---

## 1. Sign in with Google (Google Workspace)

**a. Google Cloud: create the sign-in client**

1. Open https://console.cloud.google.com with an admin account of the company's Google Workspace.
2. Create (or pick) a project, e.g. "Trapple".
3. **APIs & Services → OAuth consent screen**: choose **Internal**. Only accounts
   in the company's Google Workspace can then sign in, which is the strongest
   restriction. App name "Trapple", support email, save.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**
   - Authorised JavaScript origins: `https://main.d27refhdsen811.amplifyapp.com`
   - Authorised redirect URIs: `https://lbxqiifssfgpfqgdvbmh.supabase.co/auth/v1/callback`
5. Copy the **Client ID** and **Client secret**.

**b. Supabase: switch Google on**

1. Supabase dashboard → **Authentication → Sign In / Providers → Google**.
2. Turn it on, paste the Client ID and Client secret, save.
3. **Authentication → URL Configuration → Redirect URLs** must include
   `https://main.d27refhdsen811.amplifyapp.com/**` (it already does if self sign-up was set up).

**c. Amplify: show the button**

App settings → Environment variables:

- `VITE_ENABLE_GOOGLE_SIGNIN` = `true`
- `VITE_GOOGLE_WORKSPACE_DOMAIN` = the company domain, e.g. `mahathiinfra.com` (optional; Google then only offers that domain's accounts)

Redeploy.

**Who gets in.** A Google sign-in is linked to the employee record with the same
email, keeping that person's role. When there is no record yet, one is created as
**Employee**, but only if the email domain is on the sign-up allowlist
(`private.signup_allowed_domains`, see `docs/SIGNUP.md`). Anyone else is shown
"This Google account can't sign in to Trapple".

## 2. Leaked-password protection

Supabase dashboard → **Authentication → Attack Protection** (or **Policies**
on older dashboards) → turn on **Prevent use of leaked passwords**.

This needs the Supabase **Pro** plan or higher. Supabase checks passwords
against the Have I Been Pwned list without sending the password itself.

The app then:
- refuses a breached password on sign-up and when setting a new password, with a clear message;
- after sign-in with a breached password, shows a warning asking the person to change it.

## 3. CAPTCHA (Cloudflare Turnstile)

1. Sign in at https://dash.cloudflare.com (a free account is enough) → **Turnstile → Add widget**.
2. Widget name "Trapple", hostname `main.d27refhdsen811.amplifyapp.com`
   (add `localhost` for local testing), widget mode **Managed**.
3. Copy the **Site key** and the **Secret key**.
4. Supabase dashboard → **Authentication → Attack Protection → Enable CAPTCHA protection**:
   provider **Turnstile by Cloudflare**, paste the **Secret key**, save.
5. Amplify environment variable `VITE_TURNSTILE_SITE_KEY` = the **Site key**. Redeploy.

**Order matters.** Do step 5 (site key in Amplify, redeploy) **before** step 4.
Once Supabase requires a CAPTCHA, every password sign-in without one is refused.

The CAPTCHA protects password sign-in, account creation and the confirmation
email. Google sign-in does not need it (Google checks the person itself).
Logins the Travel Desk creates are not affected. The site's security headers
(`customHttp.yml`) already allow Cloudflare's script.

## 4. Sign out when someone leaves or their role changes

Apply the migration: `supabase db push` (it adds
`20261203170000_sign_in_security.sql`).

From then on, when the Travel Desk or Director:
- marks someone as left,
- merges their record into another, or
- unlinks their login,

every session of that login is ended, and an `end_sessions` entry is written to
the audit log. Their data access stops at once anyway (the database checks the
profile on every request); the app now also signs them out within about a minute
and asks them to sign in again.

**Role changes are switched off for now** (`20261203200000_role_change_signout_off.sql`):
changing someone's role, including making them a site manager, does not sign
them out. To turn it on, run in the SQL Editor:

```sql
update private.security_settings set end_sessions_on_role_change = true;
```

(and `= false` to turn it off again).

**Check it worked** (Supabase → SQL Editor):

```sql
select tgname from pg_trigger where tgname = 'profiles_end_sessions';
```

## 5. New-device sign-in emails (Resend)

**a. Resend**

1. Create an account at https://resend.com.
2. **Domains → Add domain**: the company domain (e.g. `mahathiinfra.com`). Add
   the DNS records Resend shows at the domain's DNS provider and wait until it
   says **Verified**.
3. **API Keys → Create API key** with **Sending access** only. Copy it.

**b. A shared secret** between the database and the email function. Make one
of at least 32 characters, e.g. in a terminal:

```bash
openssl rand -hex 32
```

**c. GitHub repository secrets** (Settings → Secrets and variables → Actions):

- `RESEND_API_KEY` = the Resend key
- `ALERT_FROM_EMAIL` = e.g. `Trapple <security@mahathiinfra.com>` (must use the verified domain)
- `SIGN_IN_ALERT_SECRET` = the shared secret

Then run **Actions → Deploy Supabase functions → Run workflow**. It saves the
secrets in Supabase and deploys the `sign-in-alert` function.

**d. Tell the database where to send alerts** (Supabase → SQL Editor, use the same secret):

```sql
insert into private.sign_in_alert_config (id, function_url, webhook_secret)
values (1, 'https://lbxqiifssfgpfqgdvbmh.supabase.co/functions/v1/sign-in-alert', '<the shared secret>')
on conflict (id) do update set function_url = excluded.function_url, webhook_secret = excluded.webhook_secret;
```

**How it decides.** Each sign-in records the browser and system ("Chrome on
Windows", "Safari on iPhone"). Browser updates don't count as new. A login's
very first device is recorded without an email; after that, each new one sends
an email with the device, the time (IST) and the network address.

**Check it worked:**

```sql
-- the trigger on Supabase's sessions table exists
select tgname from pg_trigger where tgname = 'sessions_new_device_alert';
-- recent alerts (queued = true means the email was handed to the function)
select device, ip, created_at, queued from private.sign_in_alerts order by created_at desc limit 20;
```

If the first query returns nothing, Supabase did not allow a trigger on
`auth.sessions` in this project; `supabase db push` prints a warning saying so.
Everything else in this guide still works.

Function logs: Supabase → **Edge Functions → sign-in-alert → Logs**.

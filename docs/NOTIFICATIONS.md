# Notifications and the installable app

Trapple can be installed on phones and computers straight from the website
(no app store), and tells people when something happens that concerns them,
both in the bell at the top of every screen and as a phone / browser
notification. Everything here is free: no store accounts and no paid services.

## What people get

| When this happens | Who is told |
| --- | --- |
| A travel request is raised | Travel Desk and Director |
| A request is raised for someone else | That employee |
| A request is approved | The employee, plus the Travel Desk / Director ("ready to book") |
| A request is rejected | The employee, with the reason |
| A request is booked | The employee |
| A request is cancelled | The employee and the Travel Desk / Director |
| A ticket is attached to a request | The employee |
| The desk files a ticket in someone's documents | That employee |
| An employee uploads a document | Travel Desk and Director |
| A trip is added by hand or from a scanned ticket | That employee |
| An expense claim is submitted or withdrawn | Travel Desk and Director |
| An expense is approved, rejected or reimbursed | The employee |
| Someone is added to a group booking | That employee |

The person who did the action is never notified about it. Spreadsheet uploads
notify nobody (they would flood the inbox). Lock-screen messages carry names,
routes and dates, never amounts, PNRs or ticket numbers.

How it works: triggers in `supabase/migrations/20261203120000_notifications.sql`
write a row to `public.notifications`; the bell reads it (live). A second
trigger asks the `send-push` Edge Function, through `pg_net`, to deliver it to
the devices the person turned notifications on for (Web Push, VAPID).

## Installing Trapple (for staff)

- **Android (Chrome):** open the site, tap the bell, then **Install Trapple on
  this device** (or Chrome menu → **Install app**).
- **iPhone (Safari, iOS 16.4 or newer):** open the site, tap **Share** →
  **Add to Home Screen**, then open Trapple from the home screen.
- **Computer (Chrome / Edge):** the install icon in the address bar.

Then tap the bell → **Turn on notifications on this device** and allow them.
On iPhone this button only appears inside the home-screen app; that is an
Apple rule.

In the installed app people stay signed in. In a normal browser tab the
session still ends when the tab closes, as before. Signing out turns
notifications off for that device.

## One-time setup on the live site

Until steps 2–6 are done, the bell works but no phone notifications are sent.

1. **Apply the migration** to the live database (`supabase db push`, or paste
   the file into the Supabase SQL editor). In Supabase → Database →
   Extensions, check that **pg_net** is enabled (the migration enables it).
2. **Create the push keys** (once, on any computer with Node):
   ```bash
   node scripts/generate-vapid-keys.mjs
   ```
   It prints `VAPID_KEYS_JSON` (private) and `VITE_VAPID_PUBLIC_KEY` (public).
3. **Create a shared secret** for the database → function call:
   ```bash
   openssl rand -hex 32
   ```
4. **GitHub** → Settings → Secrets and variables → Actions → New repository secret:
   - `VAPID_KEYS_JSON`: the JSON from step 2
   - `PUSH_WEBHOOK_SECRET`: the value from step 3
   - `VAPID_CONTACT`: e.g. `mailto:traveldesk@mahathiinfra.com`

   Then run Actions → **Deploy Supabase functions** → Run workflow (it also
   runs by itself when this change is merged). It saves the secrets in
   Supabase and deploys `send-push`.
5. **Supabase SQL editor**: tell the database where to send pushes (use the
   secret from step 3):
   ```sql
   insert into private.push_config (id, function_url, webhook_secret)
   values (1, 'https://lbxqiifssfgpfqgdvbmh.supabase.co/functions/v1/send-push', '<secret from step 3>')
   on conflict (id) do update
     set function_url = excluded.function_url, webhook_secret = excluded.webhook_secret;
   ```
6. **AWS Amplify** → the app → Hosting → Environment variables → add
   `VITE_VAPID_PUBLIC_KEY` = the public key from step 2, then redeploy `main`.
7. **Test:** install Trapple on a phone as an employee, turn notifications on,
   lock the phone, and raise or approve a request from another account.

### If a phone gets no notification

- Bell shows the notification but the phone does not: check `pushed_at` on
  the row (`select kind, pushed_at from notifications order by created_at desc limit 5;`),
  the `send-push` logs in Supabase → Edge Functions, and that the secret in
  `private.push_config` matches `PUSH_WEBHOOK_SECRET`.
- Nothing in the bell either: check the migration is applied and the person
  has a login (`profiles.user_id` is set).
- iPhone: must be iOS 16.4+, opened from the home-screen icon, with
  notifications allowed in Settings → Trapple.
- To rotate the keys, repeat steps 2, 4 and 6; everyone then taps
  "Turn on notifications" once more.

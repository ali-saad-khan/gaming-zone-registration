# Gaming Zone QR Registration

A small web app for a gaming zone. A QR code on the tables opens a mobile registration form; each submission is saved as one row in a **private Google Sheet**, and the customer sees a thank-you page.

<p align="center"><img src="docs/registration-form.png" alt="The mobile registration form" width="300"></p>

Built as a template: the zone name, logo and sheet are configuration, so it can be adapted to a venue, a club, an event or a class in an afternoon. MIT licensed.

- Next.js 15 (App Router), TypeScript (strict), Tailwind CSS 3
- Form posts to a server Route Handler (`/api/register`), which validates and forwards the row to **Google Apps Script**
- No database, no auth, no paid services, no CAPTCHA
- Deploys to Vercel

## Why Google Apps Script (and not the Sheets API)

For one form and one sheet, Apps Script is the simplest reliable option:

| | Apps Script (chosen) | Sheets API + service account |
|---|---|---|
| Setup | Paste one script, deploy | Google Cloud project, enable API, create key, share sheet with a robot email |
| Secrets to manage | One shared secret | A private key (a more valuable secret) |
| Sheet ownership | Client's own Google account, nothing shared | Sheet must be shared with the service account |
| Cost | Free | Free |

Trade-off: an Apps Script web app must be reachable by "Anyone" for a server to call it, so a long URL is **not** protection. The script therefore refuses every request that does not carry the shared secret (checked in constant time), and `GET` requests reveal nothing. See "Security notes".

## 1. Prerequisites

- Node.js 18.18 or newer (20 LTS recommended), npm
- A Google account (the client's, or yours for the demo) to own the sheet
- A GitHub account and a Vercel account for deployment

## 2. Local installation

```bash
npm install
cp .env.example .env.local   # then fill it in (see section 5)
npm run dev                  # http://localhost:3000
```

Without Google configured the form validates and then shows "Registration is not available right now" (HTTP 503). It never claims success without a saved row.

## 3. Create the Google Sheet

1. Go to <https://sheets.google.com> and create a new blank spreadsheet, for example "Gaming Zone Registrations". Keep it **private** (the default). Do not share it publicly.
2. You do **not** need to type the headers. The script creates a tab named `Registrations` with these columns on the first submission:

| A | B | C | D | E | F |
|---|---|---|---|---|---|
| Submission ID | Submission timestamp (UTC) | Full name | Phone number | Email address | Marketing consent |

   Timestamps are ISO 8601 UTC, for example `2026-12-12T18:04:11.532Z`. Marketing consent is `Yes` or `No`. Columns are stored as plain text so nothing can be interpreted as a formula.

## 4. Google Apps Script setup, authorisation and security

1. In the sheet: **Extensions > Apps Script**.
2. Replace the contents of `Code.gs` with the file `apps-script/Code.gs` from this repository. Save.
3. **Project Settings (gear icon) > Script properties > Add script property**
   - `SHARED_SECRET` = a long random value. Generate one with `openssl rand -hex 32`. Keep it, you will paste the same value into Vercel.
   - (optional) `SHEET_NAME` = tab name, default `Registrations`.
4. **Deploy > New deployment > type: Web app**
   - Description: `registration v1`
   - Execute as: **Me** (the sheet owner)
   - Who has access: **Anyone**
   - Click **Deploy**, then **Authorize access** and approve the Google permission prompt (the script needs access to the spreadsheet it is attached to). On the "Google hasn't verified this app" screen choose Advanced > Go to project. This is your own script.
5. Copy the **Web app URL** (ends in `/exec`). That is `APPS_SCRIPT_URL`.
6. Quick check, replace the URL: `curl -s "<WEB_APP_URL>"` must return `{"ok":false,"error":"not_found"}`. A POST with a wrong secret must return `unauthorized` (do not add `-X POST`: with `-L`, curl would repeat the POST on Google's redirect and get an HTML error page; Apps Script answers the redirected GET):
   ```bash
   curl -sL "<WEB_APP_URL>" -H 'Content-Type: text/plain' -d '{"secret":"wrong","dedupeKey":"x","row":[]}'
   ```

**Changing the script later:** Deploy > Manage deployments > edit (pencil) > Version: New version > Deploy. The URL stays the same. Saving the code alone does not update the live web app.

## 5. Environment variables

| Name | Where | Secret? | Purpose |
|---|---|---|---|
| `APPS_SCRIPT_URL` | server only | treat as secret | Apps Script `/exec` URL |
| `APPS_SCRIPT_SECRET` | server only | **yes** | Must equal `SHARED_SECRET` in Script Properties |
| `NEXT_PUBLIC_ZONE_NAME` | public | no | Name shown on the pages. Default `Your Gaming Zone` |
| `SITE_URL` | local, QR script only | no | Deployed public URL for `npm run qr` |

- **Local development:** put them in `.env.local` (git-ignored).
- **Vercel:** Project > Settings > Environment Variables. Add the same names for Production (and Preview if you want to test there). Redeploy after changing them.
- **Google side:** only `SHARED_SECRET` (and optional `SHEET_NAME`) live in Apps Script Script Properties.
- Never prefix the Google values with `NEXT_PUBLIC_`; that would ship them to every visitor's browser. Never commit `.env*` files (only `.env.example` is tracked).

## 6. Tests, lint, type check

```bash
npm test          # Vitest, Google calls are mocked, nothing is written to a real sheet
npm run lint
npm run typecheck
npm run build
```

Covered: valid submissions and row shape (UTC timestamp, server-generated ID), missing fields, invalid emails, over-long and malformed input, Google failures (rejected, unreachable, temporary then recovered), duplicate submissions (same form, simultaneous), the "already registered" answer, and the Apps Script uniqueness rules (phone formats, Gmail aliases) run against the real `Code.gs`, formula injection, rate limiting, request-size/origin/content-type checks, honeypot, no personal data in responses or logs, and that the thank-you page is only reachable after a successful save.

## 7. Deploy to Vercel

1. Push this repository to GitHub.
2. <https://vercel.com/new> > import the repository. Framework preset: Next.js (auto-detected). No build settings to change.
3. Add the environment variables from section 5 (at least `APPS_SCRIPT_URL`, `APPS_SCRIPT_SECRET`, `NEXT_PUBLIC_ZONE_NAME`).
4. Deploy. Note the production URL (or attach the client's own domain under Settings > Domains).
5. Every push to `main` redeploys automatically.

CLI alternative: `npx vercel login`, `npx vercel link`, `npx vercel env add ...`, `npx vercel --prod`.

## 8. Generate the production QR code

After the site is live, using its real URL (a localhost or private address is refused, and so is plain `http`):

```bash
npm run qr -- https://your-zone.vercel.app
# or set SITE_URL in .env.local and run: npm run qr
```

Output in `./qr/` (git-ignored):

- `registration-qr.svg` is vector. Give this one to the printer. It stays sharp at any size.
- `registration-qr.png` is 2000 x 2000 px, for quick use.

Print at least 3 x 3 cm (5 x 5 cm on a table is comfortable), dark on light, keep the white border. **Scan the printed copy with two different phones before putting it out.** If the URL ever changes, generate and reprint the code.

## 9. Test a full registration from a phone

1. Open the deployed URL (or scan the QR).
2. Submit with test details (use your own number and email).
3. You should land on "You're registered!". Open the sheet and confirm a new row appeared with the six columns filled.
4. Submit again with the same email or the same phone number (even written differently, e.g. `0312 4875936` and `+92 312 4875936`): the form shows "already registered" and no second row is added.
5. Delete your test rows from the sheet before handing over.

## 10. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| "Registration is not available right now" | `APPS_SCRIPT_URL` / `APPS_SCRIPT_SECRET` not set on Vercel. Add them and redeploy. |
| "We couldn't save your registration" | Secret mismatch (Script Properties vs Vercel), deployment not set to "Anyone", or you saved the script but did not publish a **new version**. Test with the curl checks in section 4. |
| Script returns a Google sign-in HTML page | Web app access is not "Anyone", or authorisation was not completed. Redeploy and authorise. |
| No new rows but success shown | Impossible by design. Success is only returned after the script answers `ok`. If you suspect it, check the Apps Script **Executions** log. |
| Many "Too many attempts" | The per-IP limiter (30 per 10 minutes). Everyone on the venue's own Wi-Fi shares one public IP, so a very busy night could hit it. Raise `REGISTRATION_LIMIT` in `src/lib/limiter.ts`. |
| Thank-you page bounces back to the form | You opened `/thank-you` directly. It only opens right after a successful save. |
| QR script refuses the URL | It must be a public `https://` URL. |
| Phone number saved as `'+...` | A leading apostrophe appears only on values that started with `= + - @` and were neutralised. A normal `+` country code is kept as is. |

## 11. Limits and known limitations

- **Rate limiting is in-memory and per serverless instance.** Vercel can run many instances and recycles them, so the limiter slows a casual spammer or a stuck retry loop but is **not** a global limit and will not stop a determined attacker. A global limit needs shared storage (Upstash Redis / Vercel KV), deliberately left out of this MVP. The honeypot field and the same-origin check add light protection; there is no CAPTCHA.
- **One registration per email and per phone number.** The Apps Script checks the sheet itself, under the same lock that serialises writes, so two simultaneous submissions cannot both pass and every server instance sees the same answer. Phones are compared on their last 10 digits (so national and international formats match); emails are compared case-insensitively, and for Gmail/Googlemail dots and `+tags` are ignored. A repeat gets HTTP 409 and an "already registered" message; nothing is written. A double tap of the same form is answered with success without a second write. Limits: this stops casual repeats, not someone with a different real email *and* a different number; it does not prove the person owns the contact details (that needs an OTP, which costs money for SMS and adds friction at the desk). The "already registered" answer also confirms that a contact is on the list, which the rate limiter makes slow to harvest. If the owner deletes a row, that person can register again.
- **Apps Script quotas:** Google applies daily quotas and a simultaneous-execution limit to web apps (see Google's current Apps Script quota page). The script serialises writes with a lock (10 s wait). A gaming zone's volume is small compared with these limits, but check the quota page for your account type. A Google Sheet holds about 10 million cells (about 1.6 million rows of 6 columns).
- Apps Script adds latency, typically 1 to 3 seconds per submission.
- A "Anyone" web app is reachable by URL; only the shared secret protects writes. Rotate it if it leaks (change it in Script Properties and in Vercel, then redeploy both).
- Dependency audit: `npm audit` reports advisories in build/test tooling (PostCSS inside Next's CSS build, and the Vitest runner). They run only on a developer machine or at build time on trusted input; this app processes no user-supplied CSS and ships no test code. Update Next.js and Vitest when convenient.
- Data protection: the form collects name, phone and email only. Marketing consent is an opt-in checkbox, unchecked by default. The zone is responsible for its own privacy notice and for honouring opt-outs and deletion requests. Nothing personal is logged by the app (only an error category on failures) and nothing is put in a URL.

## 12. Hand over to the client

1. The client creates (or you transfer) the Google Sheet in **their** Google account: open the sheet > Share > give them **Editor**, then Share > Ownership, make them the owner (or have them make a copy and repeat section 4 under their account, which gives them a new `/exec` URL and a new secret).
2. The Apps Script is bound to the sheet and runs as the owner, so it moves with the sheet. A new owner must re-deploy it (section 4, step 4) and authorise it once.
3. Vercel: either transfer the project (Settings > Transfer) to the client's team, or have the client import the repository on their own account and add the environment variables.
4. Update `APPS_SCRIPT_URL` and `APPS_SCRIPT_SECRET` on Vercel if the script was re-deployed, set `NEXT_PUBLIC_ZONE_NAME`, replace the placeholder logo in `src/components/Logo.tsx`, redeploy, regenerate the QR (section 8).
5. Remove your own access to the sheet and Vercel project afterwards. Give the client this README.

## 13. Client setup checklist (with WhatsApp verification)

Use this for a new client. Tick each box in order; every step says how to check it worked. Nothing here needs the developer's own accounts: the client owns the sheet, the Vercel project, the WhatsApp number and the server.

### A. What you need from the client
- [ ] **A Google account** (Gmail is fine) that will own the sheet and the script.
- [ ] **A WhatsApp number** dedicated to sending codes, on a phone that can scan a QR code (or enter a pairing code) once. It must not be the client's personal or main business number. A new number should be used for normal chats for a week or two before going live.
- [ ] **A server for the bridge**: a small always-on Linux machine (1 GB RAM, about $4-6 a month), in the client's name. Vercel cannot run it (see "WhatsApp verification").
- [ ] **A Vercel account** (the free Hobby plan is enough for a demo; a paid client site should use a Pro team).
- [ ] The **zone name**, a **logo** file, and the **country** (Pakistan by default).
- [ ] The client has been told in writing that WhatsApp may restrict a number used this way (see the risk note below) and has accepted it.

### B. Google sheet and script (client's Google account, about 15 minutes)
- [ ] Create the sheet, then Extensions > Apps Script, and paste `apps-script/Code.gs` (sections 3 and 4).
- [ ] Script Properties: set `SHARED_SECRET` to a new random value (`openssl rand -hex 32`). Never reuse another client's.
- [ ] Deploy > New deployment > Web app: execute as **Me**, access **Anyone**. Authorise once. Copy the `/exec` URL.
- [ ] Check: opening the `/exec` URL in a browser shows only `not_found`.
- [ ] Redeploy after any later change to `Code.gs`: Deploy > Manage deployments > pencil > Version > **New version** > Deploy. Choosing "New version" is the step people miss; saving alone changes nothing live.

### C. Portal on Vercel (about 10 minutes)
- [ ] Import the repository on the client's Vercel account (or transfer the project).
- [ ] Generate a bridge token: `openssl rand -hex 32`. Keep it for steps C and D; it must be identical in both.
- [ ] Add these Production environment variables, then redeploy:

| Name | Value |
|---|---|
| `APPS_SCRIPT_URL` | the `/exec` URL from step B |
| `APPS_SCRIPT_SECRET` | the `SHARED_SECRET` from step B |
| `VERIFICATION_MODE` | `whatsapp-otp` (use `none` until the bridge works) |
| `WHATSAPP_BRIDGE_TOKEN` | the bridge token |
| `NEXT_PUBLIC_ZONE_NAME` | the zone's name |
| `NEXT_PUBLIC_DEFAULT_PHONE_COUNTRY` | `PK` (change for another country; this one is read at build time) |

- [ ] Replace the placeholder logo in `src/components/Logo.tsx`, commit and redeploy.
- [ ] Check: the page loads, shows the zone name, and a fake number such as `0333 3333333` is refused.

### D. Bridge on the server (about 30 minutes)
- [ ] Install Node 18 or newer and Google Chrome (`/usr/bin/google-chrome`, or set `CHROME_PATH`).
- [ ] Copy the `poll-bridge` folder from the `whatsapp-web-js-bridges` repository to the server (for example `/home/ubuntu/poll-bridge`) and run `npm ci`.
- [ ] Create `.env` in that folder (file mode 600, never committed):

```
POLL_BRIDGE_TOKEN=<another random 32+ character value, only used locally>
VERIFY_URL=https://<client-portal>.vercel.app/api/whatsapp/outbox
VERIFY_TOKEN=<the bridge token from step C>
VERIFY_OUTBOX=1
PAIR_PHONE=<the sending number, digits only, optional: gives a pairing code instead of a QR>
```

- [ ] Install the service from `poll-bridge/systemd/wwebjs-poll-bridge.service` (adjust the user and folder), then `sudo systemctl enable --now wwebjs-poll-bridge`. Keep `TimeoutStopSec=90`: a short stop timeout can corrupt the linked session.
- [ ] Link the number once: read the QR code or pairing code from `journalctl -u wwebjs-poll-bridge -f`, then on the phone open WhatsApp > Linked devices and scan or enter it.
- [ ] Check: the log shows `verification outbox enabled` and then `state: ready`.
- [ ] Never put the token in a chat, a ticket or the repository.

### E. Switch on and test (10 minutes)
- [ ] Set `VERIFICATION_MODE=whatsapp-otp` on Vercel and redeploy.
- [ ] From a **different** phone (a WhatsApp number cannot message itself), register with a real number and email. The code should arrive within about 10 seconds. Enter it: the thank-you page appears and exactly one row is in the sheet.
- [ ] Try the same email, then the same number written another way (`03xx` and `+92 3xx`): both must be refused as already registered.
- [ ] Enter a wrong code: the page shows the tries left. Wait for "Send again" (60 seconds) and check the new code works and the old one does not.
- [ ] Delete the test rows from the sheet.
- [ ] Generate the QR code for the final URL (section 8), print one, and scan it with a phone camera.

### F. Handover
- [ ] Give the client: the sheet, the Vercel project, the server login, this README, and the one-page rule for staff: "if codes stop arriving, check the bridge; to keep taking registrations meanwhile, set `VERIFICATION_MODE=none` on Vercel and redeploy".
- [ ] Remove the developer's own access to the sheet, the Vercel project and the server.
- [ ] Agree who watches the bridge (`journalctl -u wwebjs-poll-bridge`), who re-scans the linked device if the session drops, and who pays for the server.

### Staying out of trouble with WhatsApp
The bridge already sends one message at a time, 3 to 8 seconds apart, at most 30 an hour and 150 a day, only to numbers that are on WhatsApp, and the portal caps a single number at 5 codes per 6 hours. That reduces the risk; it does not remove it. Do not raise the caps, do not use the number for anything else automated, do not add links or promotional text to the code message, and use the official WhatsApp Business Cloud API (about $0.015 per code in Pakistan, per third-party sources; confirm on Meta's rate card) if the number is ever restricted or volume grows.

## Security notes

- Validation runs on the server (the same rules as the browser): required fields, length limits, email and phone formats, strict types.
- Request limits: 4 KB body, JSON only, same-origin only, per-IP rate limit (30 per 10 minutes).
- Formula injection: values starting with `=`, `+`, `-`, `@`, tab or carriage return get a leading `'` (a clean `+digits` phone number is kept), and the script writes the columns as plain text.
- Credentials stay on the server. The browser only ever talks to `/api/register`.
- Errors shown to people are generic. No stack traces or Google messages are returned.
- The success page needs an HttpOnly cookie set only after a confirmed save. It contains no personal data and expires after 5 minutes. No personal data is placed in any URL.
- Security headers: `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`.

## Project structure

```
src/app/page.tsx                 registration page
src/app/thank-you/page.tsx       thank-you page (gated on a successful save)
src/app/api/register/route.ts    request checks, validation, calls the service
src/components/                  RegistrationForm (client), Logo (placeholder)
src/lib/validation.ts            shared validation rules
src/lib/sanitize.ts              formula-injection guard
src/lib/register.ts              duplicate protection and the save flow
src/lib/sheets.ts                Apps Script client (timeout, one safe retry)
src/lib/rateLimit.ts, limiter.ts in-memory limiter
apps-script/Code.gs              paste into the Google Sheet's Apps Script
scripts/generate-qr.mjs          print-ready QR generator
tests/                           Vitest suite (Google is mocked)
```

## WhatsApp verification (optional)

Set `VERIFICATION_MODE=whatsapp-otp` and each customer proves their number before anything is saved. The default, `none`, stores the typed number as is (after format checking).

1. The form asks for **name, mobile number and email**. The number can be typed the local way (`0312 4875936`, `3124875936`) or internationally (`+92 312 4875936`, `0092...`); it is stored in one canonical form, `+923124875936`. The default country is Pakistan (`NEXT_PUBLIC_DEFAULT_PHONE_COUNTRY`); for Pakistan only real mobile numbers are accepted (operator prefixes 300-349 and 355 followed by 7 digits), because the code goes to WhatsApp. Obviously fake numbers are refused before any code is sent: `0333 3333333`, `0300 0000000`, `0300 1234567`, `0345 7654321`, alternating patterns such as `0312 1212121`, and five or more of the same digit in a row.
2. The server checks that the email and number are not registered yet, generates a random 6-digit code, and parks the registration in the Apps Script cache. Only a **salted hash** of the code is kept. **Nothing is written to the sheet yet.**
3. The code is queued as a WhatsApp message. Vercel cannot reach the bridge (it listens only on its server's loopback), so the **bridge pulls** the queue every few seconds from `/api/whatsapp/outbox`, checks that the number is on WhatsApp, sends the message, and reports `sent` or `failed` to `/api/whatsapp/ack`. A number that is not on WhatsApp sends the customer back to the form with a clear message.
4. The customer copies the code from WhatsApp and pastes it into the page (it submits itself on the sixth digit). A right code writes the row with the number the code was sent to, and the customer lands on the thank-you page.

Rules: a code lives 10 minutes and works once; 5 wrong tries cancel it; "Send again" waits 60 seconds and allows 2 resends (3 codes per registration); one number receives at most 5 codes per roughly 6 hours (any spelling of the same number counts together) and all numbers together at most 200; the bridge sends at most 30 per hour and 150 per day, 3 to 8 seconds apart. The email and number are checked for duplicates again, under the script's lock, when the right code is entered.

**Read this before using it on a real business number.** The bridge uses `whatsapp-web.js`, which is **unofficial**: WhatsApp can restrict a number that uses it, the linked session can drop and need re-linking, and a number that messages people who never messaged it first is exactly what spam detection looks for (a plain code with no link is much less suspicious than a link, but it is not risk-free). Use a dedicated number, keep the caps low, and for a paying client's main number use the **official WhatsApp Business Cloud API** (an authentication template with a "copy code" button): only the bridge's send step changes. Auto-fill of codes from WhatsApp is not possible on phones (it only works for SMS), so customers copy and paste.

Settings: `VERIFICATION_MODE`, `WHATSAPP_BRIDGE_TOKEN` (at least 32 random characters), `NEXT_PUBLIC_DEFAULT_PHONE_COUNTRY`. Bridge (`whatsapp-web-js-bridges/poll-bridge`): `VERIFY_URL` (the portal's `/api/...` address), `VERIFY_TOKEN` (the same value as `WHATSAPP_BRIDGE_TOKEN`), `VERIFY_OUTBOX=1`.

Limits worth knowing:
- The bridge must run 24/7. If it is down no code arrives: customers see the code step and no message. Staff can set `VERIFICATION_MODE=none` to fall back to the plain form.
- Pending registrations and codes live in the Apps Script cache (best-effort). If an entry is evicted the page says the registration expired and the customer starts again. A message is handed to the bridge once; if the bridge crashes at that moment the customer uses "Send again".
- Uniqueness compares the last 10 digits of the number, and ignores dots and `+tags` in Gmail addresses. Someone with two WhatsApp numbers and two email addresses can still register twice. If the owner deletes a row, that person can register again.
- The registration page checks its status every 3 seconds only until the message is sent, not for ever.

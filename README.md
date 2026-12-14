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
4. Submit again with the same email or the same phone number (even written differently, e.g. `0300 1234567` and `+92 300 1234567`): the form shows "already registered" and no second row is added.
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

Two modes, chosen with `VERIFICATION_MODE` (default `none`: the typed phone is stored as is).

### `whatsapp-link`: we message the number typed in the form (the customer-friendly flow)

1. The form asks for **name, phone and email**. The server checks both are unused, then parks the details under a long single-use token. **Nothing is written to the sheet yet.**
2. A WhatsApp message with a link (`/v/<token>`) is queued for that number. Vercel cannot reach the bridge (it only listens on the server's loopback), so the **bridge pulls** the queue every few seconds from `/api/whatsapp/outbox`, checks the number is on WhatsApp, sends the message **with link preview off** (so nothing fetches the link early), and reports `sent` or `failed` to `/api/whatsapp/ack`.
3. The registration page shows "Check your WhatsApp" and follows the status. If the number is not on WhatsApp it says so and returns to the form.
4. The customer taps the link. The page confirms **by itself with a POST** (a link preview or scanner that only fetches the URL cannot confirm anything), the Apps Script re-checks uniqueness under its lock, and only then writes the row with the number the link was sent to. The form page moves on by itself.

Abuse controls, because this form makes your WhatsApp number message whatever number is typed in: at most 3 messages per number per ~6 hours (any spelling of the same number counts together), 150 messages per ~6 hours overall, 30 per hour and 150 per day in the bridge, 3 to 8 seconds between sends, the per-IP limit, and the honeypot. A customer who does not receive the message cannot register until they retry with a working number.

**Read this before using it on a real business number.** `whatsapp-web.js` is unofficial, and a number that sends links to people who never messaged it first is exactly what WhatsApp's spam detection looks for. Bans are possible even at low volume, and a new or low-trust number is at the most risk. Keep the daily caps low, use a dedicated number, and expect to re-link the session occasionally. For a paying client's main number, run the same flow through the **official WhatsApp Business Cloud API** (an approved template message with a URL button): only the bridge's send step changes.

### `whatsapp`: the customer messages us (no unsolicited messages)

The form has no phone field. After submitting, the page shows **Open WhatsApp and send**, which opens a chat with the zone number and `VERIFY ABCD-2345` ready to send. The bridge reads the sender's real number from WhatsApp (it arrives as an internal ID that the bridge resolves), and the portal saves the row with it. It cannot be used to message strangers, which makes it the safer choice for an unofficial bridge.

### Settings and limits

- Portal: `VERIFICATION_MODE`, `WHATSAPP_BRIDGE_TOKEN` (both modes), `WHATSAPP_NUMBER` (`whatsapp` mode only).
- Bridge: `VERIFY_URL`, `VERIFY_TOKEN`, `VERIFY_ZONE_NAME`, and `VERIFY_OUTBOX=1` for `whatsapp-link`.
- The bridge must run 24/7. If it is down, customers wait and then see an expiry message; staff can set `VERIFICATION_MODE=none`.
- Pending registrations live in the Apps Script cache (30 minutes, best-effort). If an entry is evicted the page says it expired and the customer starts again. A message is handed to the bridge once; if the bridge crashes at that moment it is lost and the customer retries.
- The number is stored with its country code. Uniqueness compares the last 10 digits, and Gmail dots and `+tags` are ignored for email.
- Someone with two WhatsApp numbers and two email addresses can still register twice. If the owner deletes a row, that person can register again.

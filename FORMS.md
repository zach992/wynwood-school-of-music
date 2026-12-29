# Forms Reference

Inventory of every form on the site, where it currently sends data, and where it needs to be wired up. Use this as the checklist when we set up real submission handling (email, database, Mailchimp, Zapier, etc.).

Last updated: 2026-09-10

---

## Status legend

- ⚠️  **Stubbed** — submit handler only `console.log`s and routes to a thank-you page. No email, no storage.
- ✅  **Wired** — fully connected to its production destination.

## Spam protection (already baked in)

Every form ships with two invisible spam guards via `src/components/FormGuard.tsx`:

1. **Honeypot field** — a hidden `<input name="website">` off-screen. Real users never see it; scripted bots fill every field they encounter.
2. **Time-to-submit check** — submissions arriving within 1.5 seconds of the form rendering are dropped. Bots fill forms in milliseconds.

Both checks run client-side today (silent no-op if either trips). When we wire the API routes, the **server must enforce them too** — client checks alone are bypassable.

### API contract

Each form's `handleSubmit` includes the guard fields in its payload:

```ts
{
  // ...real form fields...
  website: string,     // honeypot — should always be ""
  _elapsedMs: number,  // ms the visitor spent on the form, measured client-side
}
```

**`_elapsedMs` is a duration, not a timestamp — this matters.** The original design
sent `_renderedAt` (an absolute `Date.now()` from the browser) and the server compared
it against its own clock. A visitor whose device clock ran a few seconds fast therefore
passed the client-side check and was then silently discarded server-side — the lead
reached neither Airtable, Resend, nor Mailchimp, while the visitor was shown a success
message. A client-measured duration is immune to clock skew and gives up nothing: the
value was always client-supplied and equally spoofable. Caught by Codex review on PR #27.

Every route uses the shared helpers in `src/lib/form-utils.ts` — do not re-implement
these inline:

```ts
import { acceptedResponse, checkSpamGuard, discardedResponse } from "@/lib/form-utils";

if (checkSpamGuard(body)) return discardedResponse();   // 200, empty body
const { website: _hp, _elapsedMs: _t, ...payload } = body;  // strip guard fields
// ...forward payload to Airtable / Resend / Mailchimp / Zapier...
return acceptedResponse();                               // 200, { accepted: true }
```

### Why rejection returns 200 — and why the body matters

A tripped guard returns **200 with an empty body**: never tell a bot why it failed.
But that makes a bare `200` ambiguous, so `res.ok` alone is *not* a safe trigger for
reporting a conversion — it fires for discarded submissions too. Genuine acceptance
returns `{ accepted: true }`, and every client gates its analytics on that flag:

```ts
if (!res.ok) throw new Error(`Submission failed (${res.status})`);
const accepted = await res
  .json()
  .then((d: { accepted?: boolean } | null) => d?.accepted === true)
  .catch(() => false);
if (accepted) {
  posthog.capture("form_submitted", { form: "…" });
  reportConversion("…");  // Google Ads, where applicable
  reportLead("…");        // Meta
}
// The success message / redirect is NOT gated — a suspected bot should still
// see success, which is the entire point of the ambiguous 200.
```

Logging a rejection server-side is fine and useful for tuning.

---

## Form inventory

### 1. Contact Form

| | |
|---|---|
| **Page** | `/contact` |
| **Component** | `src/components/ContactForm.tsx` |
| **API route** | `src/app/api/contact/route.ts` |
| **Submit redirect** | `/thank-you` |
| **Squarespace formId** | `5d14ffd99951790001e3549b` (legacy) |
| **Status** | ✅ Wired |

**Active destinations** (all fired in parallel by `/api/contact`):
- 📊 **Airtable** — `ALL WSM Leads` base → `Leads` table, with `Form Source` set to `Contact Us Form`.
- 📧 **Resend email** — formatted HTML notification to `RESEND_NOTIFY_TO` (default `info@wynwoodschoolofmusic.com`).
- 📬 **Mailchimp** — adds parent as subscriber to audience "Wynwood School of Music" with tags `Lead — Contact Form` + per-instrument tags.
- 🔁 **Zapier** — webhook (`ZAPIER_CONTACT_WEBHOOK_URL`) → Basecamp to-do for the team.
- 🎯 **Google Ads conversion** — `Lead - Contact Form` (client-side, on submit success). See "Google Ads conversion tracking" below.
- 🔵 **Meta Pixel** — `Lead` event, `content_name: "contact"` (client-side, on submit success). See "Meta Pixel" below.

**Fields** (shared `LeadForm` component, `src/components/LeadForm.tsx`):
1. Are the lessons for you or your child? — radio: `Me` / `My child` — required (defaults to `My child`, so the full form is visible on load; `Me` hides the parent name fields)
2. Your Name / Child's Name (first + last) — required
3. Your Date of Birth / Child's Date of Birth — required (ages 6+)
4. Instrument(s) — dropdown with removable tags (17 instruments) — required (at least 1)
5. Parent / Guardian Name (first + last) — required for `My child` only (for `Me`, the student's own name fills the parent fields on submit)
6. Your Email / Parent/Guardian Email — required
7. Your Phone / Parent/Guardian Phone — required (valid 10–15 digit phone; invalid US numbers blocked)
8. How Did You Hear About Us? — select dropdown (Referred by a friend, Facebook, Instagram, Google, Print Advertising, Other) — optional
9. Anything Else? — textarea — optional

---

### 2. Repair Request

| | |
|---|---|
| **Page** | `/repair` (retired; archived at `src/app/_archive/repair/page.tsx`) |
| **Component** | `src/components/RepairForm.tsx` |
| **API route** | `/api/repair` (retired; archived at `src/app/_archive/repair-api/route.ts`) |
| **Submit behavior** | Inline "Thank You!" message (no redirect) |
| **Squarespace formId** | `5fa466058043f470711a8bc9` (legacy) |
| **Status** | Inactive — page and submission endpoint return 404; restore both archived files before reactivating |

**Former destinations** (used when `/api/repair` was active):
- 📊 Airtable → `Repair Requests` table.
- 📧 Resend email → `RESEND_NOTIFY_TO`.
- 📬 Mailchimp → tag `Lead — Repair Request`.
- 🔁 Zapier (`ZAPIER_REPAIR_WEBHOOK_URL`) → Basecamp to-do.
- 🔵 **Meta Pixel** — `Lead` event, `content_name: "repair"` (client-side, on submit success). See "Meta Pixel" below.

**Fields:**
1. Name (first + last) — required
2. Email — required
3. Phone — required
4. Which Repair Services Are You Inquiring About? — checkbox (21 services) — required

---

### 3. Summer Camp Interest Form

> ⚠️ **Read this before wiring anything camp-related.** The live camp form is the
> "Not quite ready?" interest form embedded **inline** in
> `src/app/musicperformancecamp/CampPageClient.tsx`, posting to `/api/camp-lead`.
>
> `src/components/CampSignupForm.tsx` + `/api/camp-signup` are the **old** full
> registration form. That component is imported only from `src/app/_archive/`, which
> Next.js excludes from routing entirely (underscore-prefixed folders are private), and
> `/camp-signup` 301s to `/musicperformancecamp` (`next.config.ts:57`). It is
> unreachable in production. Instrumenting it does nothing — a mistake already made
> once, caught in review on PR #27.

| | |
|---|---|
| **Page** | `/musicperformancecamp` |
| **Component** | inline in `src/app/musicperformancecamp/CampPageClient.tsx` |
| **API route** | `src/app/api/camp-lead/route.ts` |
| **Submit behavior** | Inline success message (no redirect) |
| **Status** | ✅ Wired |

**Active destinations** (fired by `/api/camp-lead`):
- 📊 Airtable → `AIRTABLE_CAMP_TABLE` (default `Summer Camp Signups`), Lead Source = Interest Form.
- 📧 Resend email → `RESEND_NOTIFY_TO`.
- 📬 Mailchimp → tags `Lead — Camp Interest` + `Website Lead <year>`.
- 🔵 **Meta Pixel** — `Lead` event, `content_name: "camp-interest"` (client-side, on submit success). See "Meta Pixel" below.

**Fields:** Parent name, email, phone (plus honeypot). Deliberately short — it's an
"ask a question" capture, not a registration.

The success message, PostHog event, and Meta `Lead` event all share the same confirmed
`{ accepted: true }` branch. Network and API failures keep the form available and show
a retryable error; duplicate submissions are blocked while the request is pending.

---

### 3b. Summer Camp Registration Form (ARCHIVED — not reachable)

| | |
|---|---|
| **Page** | ~~`/camp-signup`~~ → 301s to `/musicperformancecamp` |
| **Component** | `src/components/CampSignupForm.tsx` (imported only from `_archive/`) |
| **API route** | `src/app/api/camp-signup/route.ts` (still live, receives nothing) |
| **Squarespace formId** | `5ef50bf482b8e941cd6cec71` (legacy) |
| **Status** | 🗄️ Archived — no production traffic |

Kept in the tree in case full registration returns. Its `reportLead("camp-interest")`
call is inert today and would be correct if the page were restored. Registration is
currently handled by Stripe checkout on `/musicperformancecamp` instead.

---

### 4. Walt Grace Lesson Signups

| | |
|---|---|
| **Page** | `/wgv` |
| **Component** | `src/components/WgvForm.tsx` |
| **API route** | `src/app/api/wgv/route.ts` |
| **Submit behavior** | Inline "Thank You!" message (no redirect) |
| **Squarespace formId** | `604a6b309195fb6fdfc1ea04` (legacy) |
| **Status** | ✅ Wired |

**Active destinations** (all fired in parallel by `/api/wgv`):
- 📊 Airtable → `Walt Grace Lesson Signups` table.
- 📧 Resend email → `RESEND_NOTIFY_TO`.
- 📬 Mailchimp → tags `Lead — Walt Grace` + per-instrument tags.
- 🔁 Zapier (`ZAPIER_WGV_WEBHOOK_URL`) → Basecamp to-do.
- 🔵 **Meta Pixel** — `Lead` event, `content_name: "wgv"` (client-side, on submit success). See "Meta Pixel" below.

**Notes:** Co-branded landing page for Walt Grace Vintage customers redeeming a free lesson. May warrant a separate recipient (someone at WGV?) or a tag on the same recipient inbox to distinguish leads.

**Fields:**
1. Name (first + last) — required
2. Phone — required
3. Email — required
4. Date of Birth — required
5. Instrument — checkbox: Guitar / Bass / Ukulele — required
6. Experience level — radio: Beginner / Intermediate / Advanced — required
7. Additional info — textarea — optional

---

### 5. Private Lessons Landing Page Sign Up Form (Trial Lesson)

| | |
|---|---|
| **Page** | `/trial-music-lesson` |
| **Component** | `src/components/TrialLessonForm.tsx` |
| **API route** | `src/app/api/trial-lesson/route.ts` |
| **Submit redirect** | `/your-trial` |
| **Squarespace formId** | `684c72c06f323241b9c962df` (legacy) |
| **Status** | ✅ Wired |

**Active destinations** (all fired in parallel by `/api/trial-lesson`):
- 📊 Airtable → `Leads` table, with `Form Source` set to `Trial Lesson Form`.
- 📧 Resend email → `RESEND_NOTIFY_TO`.
- 📬 Mailchimp → tags `Lead — Trial Lesson` + `Instrument — <selected>`.
- 🔁 Zapier (`ZAPIER_TRIAL_WEBHOOK_URL`) → Basecamp to-do.
- 🎯 **Google Ads conversion** — `Lead - Free Trial` (client-side, on submit success). See "Google Ads conversion tracking" below.
- 🔵 **Meta Pixel** — `Lead` event, `content_name: "trial-lesson"` (client-side, on submit success). See "Meta Pixel" below.

**Notes:** This is the ad/landing-page funnel ("Play Your First Song in 30 Days"). Likely tied to paid traffic and may have its own analytics/conversion tracking requirements.

**Lead attribution:** Every visit retains its first landing page and external
referrer for the current browser session. Tagged visits additionally persist for
up to 90 days so later direct/internal navigation cannot erase a recent paid
click. Accepted Contact and Trial Lesson submissions send that context to Airtable.
Each new row receives a unique `Lead ID`, Google click IDs
(`GCLID`/`GBRAID`/`WBRAID`), UTMs, ValueTrack campaign/ad metadata when present,
landing page, referrer, and PostHog distinct ID. The same `Lead ID` is attached to
PostHog's `form_submitted` event, providing the non-PII join key for later
lifecycle events and offline conversion reporting.

**Fields** (shared `LeadForm` component, `src/components/LeadForm.tsx`):
1. Are the lessons for you or your child? — radio: `Me` / `My child` — required (defaults to `My child`, so the full form is visible on load; `Me` hides the parent name fields)
2. Your Name / Child's Name (first + last) — required
3. Your Date of Birth / Child's Date of Birth — required (ages 6+)
4. Instrument(s) — dropdown with removable tags (17 instruments) — required (at least 1)
5. Parent / Guardian Name (first + last) — required for `My child` only (for `Me`, the student's own name fills the parent fields on submit)
6. Your Email / Parent/Guardian Email — required
7. Your Phone / Parent/Guardian Phone — required (valid 10–15 digit phone; invalid US numbers blocked)
8. How Did You Hear About Us? — select dropdown (Referred by a friend, Facebook, Instagram, Google, Print Advertising, Other) — optional
9. Anything Else? — textarea — optional

---

### 6. Friends of WSM (external Google Form)

| | |
|---|---|
| **Page** | `/friendsofwsm` |
| **Component** | *(none — external Google Form)* |
| **External URL** | `https://docs.google.com/forms/d/e/1FAIpQLSecKLf56CCA-BO4XOjU-E3yn9u-nrZyxVLrWL0Yoyy7ljtr4g/viewform` |
| **Status** | ✅ Wired (already handled separately) |

**Notes:** This form is owned in Google, not Squarespace. Submissions go to whoever has edit access on that Google Form / its linked sheet. No work needed on our side.

---

## Staff text alerts for new leads (speed to lead)

When a lead is accepted by `/api/contact` or `/api/trial-lesson`, the server
texts the staff through the Quo API so someone can call back quickly. The alert
is sent only after the spam guard, field validation, phone check, and minimum-age
check pass (and, for the Trial form, after the Airtable save succeeds; for the
Contact form, unless both the Airtable write and the staff email fail). Honeypot
and too-fast submissions that are silently discarded never trigger an alert.

Each staff number gets its own 1:1 text (never a group thread), sent from the
Quo Sales line. The route waits for the sends to finish before responding, but
they are capped at about 5 seconds, and any failure is only logged. A failed or
slow text never changes the form's response.

Example text:

```
New WSM lead (Trial): Neha Saraiya for Inaaya Garg, age 6, Keyboard. Call (347) 348-1121 · neha22sa@gmail.com
Call within 5 min: leads called in 5 min are 100x more likely to be reached.
```

The first word in parentheses is `Contact` or `Trial`. For an adult learner
(`Me`), the text shows only that person's name, without "for <student>".
Multiple instruments are comma-separated. The whole text is kept to about 320
characters.

**Server env vars** (set in Railway; never commit them):

| Variable | Purpose |
|---|---|
| `QUO_API_KEY` | Quo API key. |
| `QUO_FROM_NUMBER` | Sender: the Quo phone number ID (e.g. the Sales line's `PN...` ID) or its E.164 number. |
| `LEAD_ALERT_PHONES` | Comma-separated staff numbers in E.164 format, e.g. `+1XXXXXXXXXX,+1YYYYYYYYYY`. |

If any of the three is missing, alerts are skipped and an info line is logged.
Code: `src/lib/lead-alert.ts`. Tests: `npm run test:lead-alert`.

---

## mailto links (no form, just `mailto:`)

| Address | Where it appears | Used for |
|---|---|---|
| `info@wynwoodschoolofmusic.com` | Footer + sidebar "Sign Up" CTA on every page | General school inbox |
| `info@friendsofwsm.org` | `/friendsofwsm` page only | Friends of WSM separate inbox |

---

## Google Ads conversion tracking

Google Ads account **AW-700940936**. The base gtag.js tag lives in `src/app/layout.tsx`,
gated on `NEXT_PUBLIC_ENABLE_GOOGLE_ADS=true` (set on Railway production). Conversion
labels and the reporting helper live in **`src/lib/google-ads.ts`** — that file is the
single source of truth for labels.

| Conversion action | Key | Label | Fires from |
|---|---|---|---|
| Lead - Free Trial | `free-trial` | `pWs0COa-ufIcEIiFns4C` | `TrialLessonForm.tsx` on submit success |
| Lead - Contact Form | `contact` | `temPCOm-ufIcEIiFns4C` | `ContactForm.tsx` on submit success |

**Not wired to Google Ads:** Repair, WGV, Camp Interest, and the Stripe camp deposit.
They have no conversion action in the Ads account yet. Feeding them into
`Lead - Contact Form` would mix unrelated intents into the signal Smart Bidding
optimizes on, so each needs its own action + label first.

### Rules for this integration

- **Fire on submit success, never on click.** Google's copy-paste snippet uses an
  `onclick="gtag_report_conversion(url)"` handler, which is built for a plain `<a href>`
  that needs its navigation delayed. Every form here POSTs via `fetch`, so a
  click-triggered conversion would also count visitors who failed validation, tripped
  the bot guard, or hit an API error — none of whom are leads.
- **Never paste Google's snippet verbatim.** The Ads UI emits an identically-named
  `gtag_report_conversion` function for *every* conversion action, so two of them in one
  codebase means the second silently overwrites the first. Add the label to
  `CONVERSION_LABELS` and call `reportConversion()` instead.
- **Keep the tag on `afterInteractive`.** `lazyOnload` waits for browser idle after load;
  a fast submit can beat it and drop the conversion outright.
- **No PII is sent.** Enhanced Conversions (hashed email/phone) are deliberately not
  enabled. Turning them on requires an account-side toggle in Google Ads *and* a
  privacy-policy update, and should be its own reviewed change.

### Adding a new conversion action

1. Get the conversion label from Google Ads → Goals → Conversions → *(action)* → Tag setup.
2. Add it to `CONVERSION_LABELS` in `src/lib/google-ads.ts`.
3. Call `reportConversion("<key>")` right after the `posthog.capture` on that form's
   submit-success path.
4. Add a row to the table above.

### Verifying

Google returns `200` for any label, valid or not, so a network hit alone doesn't prove the
label is right. Confirm end to end in **Google Ads → Goals → Conversions**, where the
action's status moves to "Recording conversions" (can lag a few hours). Google Tag
Assistant is the fastest way to watch a hit live.

---

## Meta Pixel

Pixel **1047538668081853**. Base snippet in `src/app/layout.tsx`, gated on
`NEXT_PUBLIC_ENABLE_META_PIXEL=true`. The `Lead` event and its parameters live in
**`src/lib/meta-pixel.ts`**, which mirrors `src/lib/google-ads.ts` — one module per ad
platform, so no form component ever contains vendor snippet code.

### PageView is automatic — do NOT add a route-change tracker

`fbevents.js` installs its own History API listener and re-fires `PageView` on
client-side route changes by itself. Verified against this site: a Next.js `<Link>`
navigation produces a second `ev=PageView` hit with the new `dl=` URL and no code from
us. **Adding a Next.js route-change PageView tracker would double-count every
navigation.** This is the opposite of PostHog, which needs `capture_pageview: false`
plus a manual tracker (`PostHogProvider.tsx`), and of Google Ads, which has no pageview
conversion at all. Three platforms, three different rules — don't copy one to another.

### Lead event

All five lead forms fire the same standard `Lead` event on submit success. Meta has one
`Lead` event rather than Google's per-action labels, so the form is distinguished by
parameter:

| Form | `content_name` |
|---|---|
| Contact | `contact` |
| Trial Lesson | `trial-lesson` |
| Repair | `repair` |
| Walt Grace (WGV) | `wgv` |
| Camp Interest | `camp-interest` |

All five also send `content_category: "lead-form"`.

This is why all five fire here while only two report to Google Ads: a Google conversion
action feeds Smart Bidding directly, so mixing intents corrupts it. Meta segmentation
happens *after* collection — to optimize on a subset, create a **Custom Conversion** in
Events Manager filtered on `content_name`. Keep these values stable; renaming one
orphans any Custom Conversion or audience already filtering on it.

### Rules for this integration

- **Fire on submit success, never on click.** Meta defines `Lead` as "a submission of
  information by a customer… for example, submitting a form or signing up for a trial" —
  a submission, not a click. Every form here POSTs via `fetch`, so a click-triggered
  event would also count visitors who failed validation, tripped the bot guard, or hit an
  API error.
- **No PII is sent.** Advanced Matching (hashed email/phone) is deliberately not enabled,
  matching the Google Ads decision. It needs an Events Manager toggle and a
  privacy-policy update, and should be its own reviewed change.
- **No Conversions API.** Pixel-only, so iOS/ad-blocker loss is expected. If CAPI is
  added later, `reportLead` must also send a shared `eventID` so Meta can dedupe the
  browser and server copies of the same lead.

### Not wired

The Stripe camp deposit fires no Meta event. `InitiateCheckout` and `Purchase` (with the
real deposit value) are the correct events and would let Meta optimize toward revenue
rather than lead volume — same gap as on the Google Ads side.

### Verifying

Use the **Meta Pixel Helper** Chrome extension, or Events Manager → Test Events. In
DevTools, look for requests to `facebook.com/tr/` — `ev=PageView` on load and on each
route change, and `ev=Lead` with `cd[content_name]=…` on submit.

---

## Wiring checklist (when ready)

When we sit down to actually wire these up, walk through this list:

### Per-form (do this for each of the 5 Squarespace forms)

1. [ ] Open Squarespace → Pages → click form page → Edit → click form block → Storage tab. Note:
   - Email recipient address(es)
   - Google Drive sheet name + Drive account owner
   - Each Zap name + what it does (open Zapier to inspect triggers + actions)
   - Mailchimp audience name + any tag/group
2. [ ] Decide which destinations to preserve on the new site:
   - Email always
   - Mailchimp if list-building still active
   - Sheet only if someone actually reads it
   - Zapier if any of the Zaps are load-bearing automation
3. [ ] Confirm whether different forms route to different recipients (likely — WGV and Trial Lesson may go to different inboxes than `/contact`)

### Site-wide infrastructure

1. [ ] Pick + set up email sender (Resend recommended — generous free tier, easy DKIM/SPF setup for `wynwoodschoolofmusic.com`)
2. [ ] Pick + set up structured store (Google Sheet, Supabase, Airtable, or Zapier webhook fan-out — pending account access decisions)
3. [ ] Verify domain DNS for the email sender
4. [ ] Add server env vars (Resend API key, Sheet/DB credentials)

### Per-form code changes

For each form component listed above, replace the `console.log(...)` in `handleSubmit` with a `fetch('/api/<form-name>', { method: 'POST', body: JSON.stringify(formData) })` and create the corresponding API route in `src/app/api/<form-name>/route.ts` that:

1. Validates the payload
2. Sends notification email via the chosen provider
3. (Optional) Writes to structured store
4. (Optional) Fires Zapier webhook
5. Returns 200 OK so the client can redirect to the thank-you page

### Verification after wiring

- [ ] Submit each form with test data
- [ ] Confirm email arrives at the configured recipient
- [ ] Confirm row appears in the structured store (if applicable)
- [ ] Confirm thank-you redirect still works
- [ ] Confirm honeypot + time-check enforcement is wired into the server route (see "Spam protection" section above). Client-side checks are already in place.
- [ ] (Optional) Add IP rate-limit (e.g. `@upstash/ratelimit`, ~5 submissions/hour/IP) if real spam volume requires it
- [ ] (Optional) Add Cloudflare Turnstile only if 1–4 above prove insufficient

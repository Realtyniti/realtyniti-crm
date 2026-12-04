# Realtyniti CRM

Every Realtyniti lead on one card, built from the Realtyniti AI Systems Blueprint (BOA-2026-REA-01).

## Build phases

| Phase | What | Blueprint systems | Status |
|---|---|---|---|
| 1 | **Foundation:** Lead Card database, Intake SOP rules, approved templates with price guard, website and Meta lead-form intake, leads screen | F-00, SYS-01 | **Built** |
| 2 | **Lead Catcher on WhatsApp:** first reply within minutes, five questions one at a time, hot/warm/cold tag, hot-lead alert and morning digest | SYS-02 | **Built** (needs WhatsApp keys to go live) |
| 3 | **Pipeline Board + Site Visit Booker**, import of existing leads | SYS-03, SYS-04 | **Built** |
| 4 | **Follow-up Clock, Project Sheet SOP, Channel Board** | SYS-05, SYS-06, SYS-07 | **Built** |
| 5 | **Months 4–12:** Project Book, Match Finder, Freshness Check, then Niti, Lead Keeper, Project Keeper | | Match Finder + Freshness Check **built**; AI assistants next |

## Guardrails built in

- Price, payment plan, discount and offer never go out automatically. `src/lib/price-guard.ts` blocks them in templates and in filled messages, and flags a card for Chetan when a buyer asks (English and Hinglish).
- Templates must be approved once before use; editing the text withdraws approval (also enforced by a database trigger).
- One phone number = one card. The same client arriving from two platforms adds to the existing card and never wipes a known answer.
- A lead cannot be closed as lost without a reason (also a database constraint).

## What Chetan still needs to supply

The rules in `src/lib/intake-sop.ts` are **placeholders** taken from the blueprint's examples:
the five qualifying questions in his order, the hot/warm/cold rules, and the follow-up cadence.
Replace them with his own wording; everything else reads from that file.

## Lead Catcher (Phase 2)

- A message to the Realtyniti WhatsApp number creates or updates the card, sends the approved first reply,
  then asks the five questions one at a time (Hinglish if the buyer writes in Hinglish) and a site-visit question.
- Hot: the buyer is told Chetan will call, and Chetan gets a WhatsApp alert with the requirement.
  Warm: approved project overview (no figures). Cold: polite close, slow nurture list.
- Price, EMI, discount or offer from the buyer: one approved holding reply, an alert to Chetan, then silence until he clears the flag.
- Meta and website leads get a Meta-registered opener template (WhatsApp only allows templates for first contact);
  the questions start when they reply.
- 9 AM IST digest to Chetan via Vercel Cron (`vercel.json`).
- Any template Chetan has not approved is held and noted on the card instead of being sent.

## Pipeline Board and Site Visit Booker (Phase 3)

- `/board`: follow-ups due today (soonest deciders first), money questions, scheduled visits, new leads,
  upcoming follow-ups, converted, lost grouped by reason, and a source-wise table.
- `/visits`: Chetan opens slots (date, start, length, how many in a row, area, address, map link, visitors per slot).
- `/book/<token>`: the buyer's personal, signed link. Only open slots at least 2 hours ahead; pickup from
  Noida Sector 18 or Pari Chowk; re-booking moves the visit and frees the old slot. Hot leads get the link automatically.
- Confirmation on WhatsApp, alert to Chetan, reminders the evening before (after 6 PM IST) and 2 hours before
  (hourly Supabase pg_cron call to `/api/cron/hourly`).
- `/import`: paste existing leads from Excel or Google Sheets; duplicates merge by phone, lost rows need a reason,
  and nobody is messaged.

## Follow-up Clock, Project Sheet, Channel Board (Phase 4)

- Follow-up Clock (hourly, 10 AM–7 PM IST): on a lead's follow-up date sends the approved `followup.<tag>` message,
  sets the next date from the intake cadence, and stops with a flag for Chetan after two unanswered follow-ups or
  whenever money comes up. Outside WhatsApp's 24h window it uses `WHATSAPP_FOLLOWUP_TEMPLATE`, or leaves the lead on
  Chetan's due list. "I followed up" on the lead card resets it.
- `/projects`: the fixed Project Sheet fields per developer project, green/amber/red freshness (14/30 days in
  `src/lib/projects.ts`), offers ending soon, a client summary with the confirmation date beside every figure, a
  developer re-confirmation WhatsApp draft, and a 2–3 project comparison note. All drafts; nothing is sent.
- `/channels`: enquiries, qualified, hot, visits and median first-reply time per channel for the week or month;
  enter monthly spend to see rupees per qualified lead and per site visit.

## Match Finder and Freshness Check (Phase 5, first part)

- `/match` (or "Find matching projects" on a lead card): ranks Project Book entries by budget, location, property
  type and ready-to-move for urgent buyers; near misses (slightly over budget, other location, missing type) listed
  apart; sold-out projects excluded; stale figures say who to confirm with. Draft shortlist message for Chetan to check.
- Freshness Check on each project: enter the developer's reply, see old and new figures side by side, accept each
  change; only accepted figures are written and the project turns green.
- The 9 AM digest now also lists offers ending within 3 days and projects to re-confirm.

## Team logins and the phone app

- Everyone signs in with their own mobile number and password (`/login`). Roles (`src/lib/auth/roles.ts`):
  **Owner** sees and controls everything; **Manager** sees all leads, assigns them, imports, opens visit slots and edits
  projects, but can't change Templates, WhatsApp or the Team; **Agent** sees only leads assigned to them (enforced in the
  store itself, `src/lib/store/scoped.ts`), can't import, export, delete, assign or change settings.
- First setup: the first person to open the CRM creates the owner login, which needs the old `ADMIN_PASSWORD` once.
- `/team` (owner): add a manager or agent and send them a one-time link (7 days) to choose their password; change role;
  new login link (signs them out everywhere); **Deactivate** deletes all their sessions, links and alert subscriptions so
  the login stops on every device at the next click, while their leads stay assigned until moved ("Move their leads to").
- Sessions: a random cookie token (only its SHA-256 is stored, 30 days, sliding); passwords are scrypt hashes; 5 wrong
  tries pause a login for 15 minutes. Every page, server action and admin API route checks the session in the database.
- PWA: `src/app/manifest.ts`, `public/sw.js` (alerts and an offline page; lead screens are never cached), icons in
  `public/icons`. `/account` shows install steps (Android button, iPhone Share > Add to Home Screen) and turns new-lead
  alerts on per device. Owner and managers get every new lead; agents get leads assigned to them. Needs `VAPID_*` keys.

## Run locally

```bash
npm install
npm run dev          # demo mode: in-memory data, no password
npm test
```

## Go live

1. Create a Supabase project and run `supabase/migrations/0001_lead_card.sql`.
2. Deploy to Vercel and set the variables in `.env.example`.
3. Website form: POST JSON to `/api/intake/website` with header `x-intake-key: $INTAKE_SECRET`.
   Fields: `name, phone, email, budget, location, property_type, purpose, timeline, message, submission_id`.
4. Meta lead ads: in the Meta app, subscribe the Page to the `leadgen` webhook at `/api/intake/meta`
   with `META_VERIFY_TOKEN`; give a Page access token with `leads_retrieval`. Ads run on more than one
   Page (Tathya Homes, Realtyniti): `META_PAGE_BRANDS` maps each Page id to its name, and every lead is
   greeted in the name it enquired with (`{{brand}}` in templates; `{{2}}` in the opener and follow-up
   Meta templates).
5. WhatsApp Cloud API: point the app's WhatsApp webhook at `/api/whatsapp` (field `messages`) with
   `WHATSAPP_VERIFY_TOKEN`; set the phone number id, a permanent system-user token, and register the
   opener and alert templates in WhatsApp Manager.

## Website chat assistant (Phase 3, first part)

An AI chat bubble for tathyahomes.com that answers questions from the Project Book, collects name, mobile,
buy-or-invest, budget and a site visit, and hands off to a person on request. Free to run.

- **Brain** (`src/lib/chat/brain.ts`): channel-agnostic (`chatReply`), so the WhatsApp Lead Catcher can reuse it.
  Never gives prices, payment plans, discounts or offers (the price guard replaces any reply with a rupee figure);
  a price question flags the card for a personal reply. Phone numbers and emails are removed before anything goes to the AI.
- **Free AI, no billing** (`src/lib/chat/ai.ts`): Groq free tier (`GROQ_API_KEY`; `openai/gpt-oss-120b`, then
  `openai/gpt-oss-20b`), optional Google Gemini free tier (`GEMINI_API_KEY`). Use keys from accounts with **no card or
  billing attached**: when the day's free limit runs out the provider returns 429 and the assistant switches to its
  no-AI question flow, which still captures the lead and offers WhatsApp/call buttons. With no key set it runs in no-AI mode.
- **CRM** (`src/lib/chat/crm.ts`): nothing is stored until the visitor shares a mobile number; then one website lead
  (brand Tathya Homes) with the transcript on the timeline, requirement fields filled, a "Needs a personal reply" flag and
  a push alert when they ask for a person, and their booking link when they want a site visit and slots are open.
  New chat leads, like all leads, start with automatic WhatsApp off.
- **API** `POST /api/chat`: public, allowed origins only (`CHAT_ALLOWED_ORIGINS`, default tathyahomes.com, www and
  tathyahomes.vercel.app), per-IP limits, 40 visitor messages per chat, honeypot, and signed assistant messages
  (`CHAT_SIGNING_SECRET`, or derived from the Supabase key). `CHAT_ENABLED=0` switches it off.
- **Widget**: `website-widget/chat.js`, copied to the website as `/chat.js` and loaded with `<script src="/chat.js" defer>`.

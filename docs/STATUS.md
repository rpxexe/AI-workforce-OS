# Status

Last updated: 2026-12-21, the four public API gaps (PR #54: inbox take over/assign/return, broadcast pause/resume/cancel, calendar availability/book/move/cancel, wallet balance with `wallet.low`/`wallet.empty` webhooks) and three small gaps (PR #55: scheduled workflows, WhatsApp files by link, OCR for scanned PDFs) merged to main; tests pass on the dev database, nothing tried against a deployed API or in a browser. Before that: 2026-12-21, wallet, marketplace charging, the API/SDK expansion and docs merged to main (PR #53). Before that: 2026-12-17, prepaid wallet with Razorpay (Phase H1) built on `feat/razorpay-wallet`, tests pass on a throwaway database, not tried in a browser or with a real payment. Before that: 2026-12-17, platform owners, default providers, prices and app controls built on `feat/platform-owner` (from `feat/better-auth`), tests pass on a database, not tried in a browser or with a real provider. Before that: 2026-12-16, developer tools and numbers (Phase G2) built on `feat/developer-tools`, database tests pass, not tried live; buying numbers left out until the owner decides who pays the carrier. Before that: 2026-12-15, agent builder (Phase G1) built on `feat/agent-builder` (based on `feat/integrations`), database tests pass, not tried live. Before that: 2026-12-14, channels (Phase F1) built on `feat/channels`, database tests pass, not tried live. Before that: 2026-12-14, campaigns (Phase E of the OmniDimension parity roadmap) built on `feat/campaigns`, database tests not yet run. Before that: 2026-12-12, call analysis (Phase D of the OmniDimension parity roadmap) built on `feat/call-analysis` (branched from `feat/call-quality`), not yet merged or run against a database. Before that the same day, call quality (Phase C of the OmniDimension parity roadmap) built on `feat/call-quality` (branched from `feat/post-call`), not yet merged or run against a database. Before that the same day, post-call intelligence and deliveries (Phase B of the OmniDimension parity roadmap) built on `feat/post-call` (branched from `feat/human-bridge`), not yet merged or run against a database. Before that the same day, human bridge (Phase A of the OmniDimension parity roadmap) built on `feat/human-bridge`, not yet merged or run against a database. Before that: 2026-12-10, employee page crash and browser-call escalation wording and inbox note fixed (PRs #37, #38, #41); before that the same day, calling and speech parity (call settings, voicemail detection, call list retries, speech comparison, voice cloning, ambient sound, browser calls, live monitoring, SIP numbers, Vonage, self-hosted Indic STT). Before that: 2026-12-09, Google Calendar for workspaces (connect on the Calendar page; busy times block slots, bookings copied with a Meet link). Before that (2026-12-08), Book a demo page with its own booking form. Before that (2026-12-07), Quick create page (describe box with modes, effort, saved prompts), the dashboard back at `/dashboard`, guided tours removed, landing page for everyone, new theme. Before that (2026-12-05), call lists, the Calls page and the call view built. Before that (2026-12-04), integrations built (WhatsApp templates, HubSpot and Salesforce, Plivo and Exotel, Stripe Tax; Google/Outlook calendar postponed). Before that, Phase 21 built: 13 new agent tools (calendar manage, customer, leads, SMS, WhatsApp, run workflow, callbacks, end call) with their Tools card settings. Phase 20 before it: the public landing page and status page.

**Handoff (2026-12-21, owner moved to another project):** main is at `bcce7c7`, every branch of this round is merged and
nothing is half built. When work resumes, start with:
1. Production database: `prisma migrate deploy` (brings in every pending migration, including `20261224090000_marketplace_charging`
   and `20261225090000_wallet_empty_at`). Main auto-deploys, and the wallet code needs `walletEmptyAt`.
2. Production setup still waits for the owner (Railway deploy failed earlier; Razorpay keys, `BETTER_AUTH_SECRET`, `RESEND_*`).
3. Try in a browser: schedule trigger, WhatsApp paperclip and the tool's Files list, a scanned PDF upload, `/docs`.
4. Not built, owner's choice: Messenger/Instagram/Telegram, a vector index, OCR languages other than English, uploading WhatsApp
   files (links only), buying numbers (owner undecided), Outlook calendar.
The Cloudflare "Workers Builds" check fails on main and on every PR; it is not caused by the code changes.

**Now (2026-12-16):** customers sign in with Better Auth instead of Clerk, built on `feat/better-auth` (plan
`docs/superpowers/plans/2026-12-16-better-auth.md`), not tried in a browser. The `@clerk/*` packages and
`CLERK_*` variables are gone. Open: the owner's browser check (plan, task 8) and the one-time `auth:import-clerk` on production (done
on the development database); it takes `CLERK_SECRET_KEY` from the shell. After it, delete `import-clerk.ts`, its test and script.
Production needs `prisma migrate deploy` for `20261219090000_better_auth` and `20261219100000_organization_slug_default`, and `BETTER_AUTH_SECRET`, `RESEND_*` and `TRUST_PROXY`
on the API. After it: Phase H (wallet only, built 2026-12-17; referrals dropped, resellers and own domains moved to future updates on 2026-12-17), then the wider public API and SDKs, see `docs/superpowers/plans/2026-12-16-after-better-auth.md`.

## Phases

| Phase | Scope | State |
|---|---|---|
| 0 | Monorepo foundation, tooling, database connection | Done |
| 1 | Sign-in (Better Auth since 2026-12-16, Clerk before), organizations, workspaces, roles, dashboard shell | Built; real sign-in flow not yet confirmed by a person |
| 2 | AI Employee CRUD with versioning | Built; verified with Clerk stubbed |
| 3 | Agent runtime, AI provider abstraction (OpenRouter default, Anthropic), conversations, test chat | Built; a real OpenRouter reply confirmed through the API, chat page not yet tried in a browser |
| 4 | Knowledge base and RAG: sources, PDF/DOCX/TXT/CSV upload, pgvector search, retrieval in the runtime, source tracing | Built; confirmed end to end through the API with real OpenRouter models, dashboard pages not yet tried in a browser |
| 5 | Persistent customer memory: customers, profiles, extracted and validated memories (with the extractor's confidence), conversation summaries, recall in the runtime; admin edit / delete / clear / JSON export of a customer's memory, audited (`CustomerAuditLog`); the Customers list (search) and customer page | Built; confirmed through the API with real OpenRouter models. Memory controls: 8 tests (`customers.test.ts`). **Customers pages and the test chat customer field not tried in a browser**; they typecheck, lint and build. The confidence line in the extraction prompt has not run against a real model |
| 6 | Tool system: registry, permissions (grants), validation, executor with timeouts and retries, audit log; calendar, email (test mode), HTTP request, webhook | Built; the meeting-booking flow confirmed with a real OpenRouter model, Tools card not yet tried in a browser |
| 7 | Real-time voice: Twilio inbound and outbound calls, Deepgram STT, ElevenLabs TTS, the same agent runtime, barge-in, transcripts, call state | Built and passing with a simulated Twilio stream; **a real phone call has not happened yet** (needs the Twilio, Deepgram and ElevenLabs keys in `.env`). Do not start Phase 8 before it does |
| 8 | Visual AI journey builder: React Flow editor, workflow versions, validation (incl. step references), publish/pause, delete (dependency check, confirmation) / restore / duplicate, background engine (Postgres job queue), runs with step records, retry, idempotency keys for steps with outside effects, 12 node types, the lead follow-up example | Built; the example runs end to end in the tests with a faked phone line and model; editor and runs pages checked in headless Edge (desktop and phone width). Started before the real phone call, because the owner pasted the phase |
| 9 | Multichannel: channel abstraction (`@workforce/channels`, normalized inbound/outbound/delivery events), WhatsApp behind one provider interface (Meta Cloud API, Twilio, Telnyx; any of them at once, chosen per number: webhook verification, signatures, text/media/location/buttons, delivery receipts, rate-limit retries, 24-hour window errors, voice notes transcribed, documents read), web chat widget (anonymous or website-verified visitors, streaming), email (inbound webhook, replies in test mode), customers and memory shared across voice/WhatsApp/web chat/email, per-employee channel settings with per-channel tool limits, a message audit log for every channel including voice | Built; 11 tests with fake Meta, Twilio and Telnyx APIs and a fake model (phone call to WhatsApp to web chat with memory and summaries carried over); the widget checked in headless Edge (desktop and phone width). **No real WhatsApp message yet** on any provider, Channels card not tried in a browser |
| 10 | Human + AI collaboration: handoff triggers (customer request, low confidence, policy risk, repeated failure, high-value customer, configured conditions and workflow steps, tool failure), conversation states (AI active, waiting for human, human active, resolved, reopened) with assignment and an unassigned queue, the AI silent while people have a conversation, agents replying on the customer's channel (test chat, web chat, WhatsApp, email), the AI Copilot (reply, summary, memory, citations, next action; logged apart from messages), handoff analytics and response times, the Conversations inbox and Analytics pages, handoff emails to the escalation contact | Built; 10 tests (`handoff.test.ts`, fake model, fake Graph API). **Inbox, conversation, Analytics pages and the new escalation settings not tried in a browser**; they typecheck, lint and build |
| 11 | AI quality control: versioned evaluators (deterministic checks, LLM graders, phrase-based policy rules) over eight dimensions with built-in defaults, an asynchronous evaluation worker (sweep of quiet conversations every 5 min, manual "Evaluate now"), results linked to the conversation, employee version, model and workflow version, failures with quoted evidence, the quality overview (score, pass rate, trend, dimensions, employee and version comparison), regression datasets (cases copied from conversations or written by hand) replayed against an employee version without tools | Built; 6 tests (`quality.test.ts`, fake model). **Quality pages and the conversation Quality card not tried in a browser**; they typecheck, lint and build. **LLM graders not run against a real model yet** |
| 12 | Controlled continuous improvement: failure patterns (an evaluator failing on an employee's live version) -> a model-proposed change to instructions, personality or goals with its evidence -> a person creates the proposed version and replays the employee's regression suite on both versions (fixed and broken cases) -> human approval -> percentage rollout (A/B, sticky per customer across channels) with a chosen KPI compared between versions -> promote or roll back; rollback to the previous live version; a release log; version comparison (field-by-field line diff); the Improvements pages and the employee Releases card | Built; 4 tests (`improvement.test.ts`, fake model). **Improvements pages, Releases card and Compare versions not tried in a browser**; they typecheck, lint and build. **The proposal prompt has not run against a real model yet** |
| 13 | Model routing and BYOAI: provider abstraction (OpenAI, Anthropic, Gemini, OpenRouter, custom OpenAI-compatible), organization keys sealed at rest and never returned, a model policy per task (primary, up to 3 fallbacks, cost limit, timeout, allowed providers, order by list / latency / cost), a router that filters by capability, context and cost and falls back without loops, usage records per attempt (provider, model, tokens, cost, latency, success), replies storing the model that actually answered, the AI models page | Built; 11 tests (`routing.test.ts`: the router with fake providers, and the API with the database and faked providers built from keys). **AI models page not tried in a browser**; it typechecks, lints and builds. **No real OpenAI, Gemini or custom endpoint called yet**; Anthropic with an organization's key untested against the real API |
| 14 | Universal provider and integration settings: a provider registry (catalog + adapters + test per provider) over 7 types; organization connections (`ProviderConnection`, Phase 13 keys migrated with their ids) sealed and never returned; 7 more LLMs (Groq, Mistral, DeepSeek, xAI, Together, Fireworks, Hugging Face); STT AssemblyAI (live + files), Whisper, Google, Azure, custom (files); TTS OpenAI, Google, Azure, Cartesia, PlayHT, Kokoro, VoiceStudio, custom; telephony SignalWire plus organizations' own Twilio/Telnyx accounts; WhatsApp on organizations' own Meta/Twilio/Telnyx accounts; email SendGrid, SES, SMTP plus organizations' Resend; storage R2, S3, GCS, Azure Blob, S3-compatible (knowledge uploads); resolution workflow > employee > organization default > platform for LLM/STT/TTS/email; fallback with Phase 13's loop rules for LLM/STT/TTS/email, none on auth/config errors; Test Connection (rate limited, deduplicated); rotation, audit log, disable/default/delete with in-use checks; per-connection webhooks; SSRF pinning; usage and provider metrics per type; the Settings page, employee and workflow Providers overrides | Built; 165 API tests (19 new for Phase 14, 13 speech adapters, 9 email/storage adapters). Plivo, Vonage, SIP and live Google/Azure recognition are listed as coming soon. **No new provider called against its real API yet**; Settings page not tried in a browser |
| 15 | India-first conversation intelligence: language detection (English, Hindi, Hinglish, 8 other Indian scripts) with code-switching and language switches; structured extraction of names, phones (+91 mobiles, landlines, toll-free, international), addresses with PIN codes and landmarks, order/reference ids, dates (day first, Hindi months, kal/parso by tense, weekdays), times (AM/PM, "shaam 5 baje"), amounts (₹, lakh, crore, k), GSTIN, IFSC, UPI ids, payment methods; Aadhaar/PAN only masked; sentiment indicators, intent, resolution and escalation signals in English/Hindi/Hinglish; reply-language guidance per customer message and Indian conventions only for businesses operating in India; new employee languages English (India) and Hindi + English (Hinglish) mapped per speech provider (Deepgram `multi`); Hindi/Hinglish fixed call lines; ₹ amounts and phone numbers formatted for speech; Hinglish/Hindi requests for a person; lakh/crore in handoff thresholds; memory refuses Aadhaar/PAN; the conversation Insights card and the Analytics "Conversation intelligence" section | Built; 14 tests (`insights.test.ts`). **Insights card and Analytics section not tried in a browser**; they typecheck and lint. **Hinglish speech (Deepgram `multi`, ElevenLabs without `language_code`) not tried on a real call**; the analyzers are phrase lists and regular expressions, so expect misses on spellings they do not list |
| 16 | Analytics, usage metering and billing: a usage ledger (`UsageEvent`, one immutable row per source row: provider attempts with cost and the amount billed, conversations, AI messages, voice minutes, tool calls, workflow runs; id `<sourceType>:<sourceId>`, so metering is idempotent), the meter (set-based SQL, before limit checks and billing reads, plus a 5-minute sweep), provider cost x (1 + `BILLING_MARKUP`, set in the server's environment) on the platform's providers only, platform unit prices for speech, calls and email; plans in code (Free, Starter, Growth, Scale) with limits enforced on the server (AI employees, conversations, AI messages, voice minutes, knowledge storage, usage spend, tool calls); Stripe isolated in `billing/stripe.ts` (fetch, no SDK): Checkout, plan changes, the customer portal, signed webhooks re-reading subscriptions, the period's usage added to the renewal invoice once, invoices mirrored; tenant analytics for a date range (`/analytics/report`); the Billing (plan, usage, invoices, limits) and Reports pages | Built; 6 tests (`billing.test.ts`, fake Stripe API). **No real Stripe account used yet**; **Billing and Reports pages not tried in a browser** (they typecheck, lint and build) |
| 17 | Public Developer API and SDK foundations: a hand-written public contract (`packages/shared/src/public-api.ts`: zod schemas, route table, webhook payloads) separate from internal types, `/v1` routes for employees (create, save a version, publish, send a message, stream the reply), conversations (incl. resolve), customers (incl. set/delete a remembered fact), knowledge (incl. create a source, upload a document, search), workflows (incl. starting a run), executions, tools and analytics; API keys per workspace with scopes, SHA-256 hashes only, expiry, rotation with a grace period, revocation, last use, per-key rate limit and IP allowlist, edits; Idempotency-Key on writes; a developer audit log; webhooks for 11 events derived from rows (conversation.started/completed, message.received/sent, workflow.started/completed/failed, human.handoff, call.completed, employee.published, customer.updated) with a per-endpoint scan cursor (catch-up up to 7 days), Standard Webhooks signatures (two during a secret rotation), 8 attempts over ~3 days, test events, a paged delivery log, redelivery, on Inngest when configured; `GET /v1/openapi.json`; `@workforce/sdk` (standalone, generated types, builds to `dist/` for npm) and a Python SDK (`packages/sdk-python`); Settings > API Keys and Settings > Webhooks | Built; 10 tests (`developer.test.ts`, fake model, fake embedder, fake receiver, the Python SDK against the API). **Settings > API Keys and Webhooks not tried in a browser** (they typecheck, lint and build). **No webhook sent to a real receiver yet. Neither SDK published** |
| 18 | AI Employee Marketplace: listings owned by a publishing organization, immutable versions (name, description, category, industry, semver, changelog, capabilities, required integrations, required tools, a settings form, Markdown docs, pricing metadata, the employee template) validated by a strict schema (`packages/shared/src/marketplace.ts`: data only, unknown fields refused, no code); an automated scan at submission (blocks prompt-injection phrases, invisible/bidi characters, secrets, unknown `{{settings}}`; warns on links, data-sharing phrases, code-like text, network tools); marketplace reviewers (platform admins with the reviewer switch, Platform > Marketplace review; was `MARKETPLACE_REVIEWER_IDS` until 2026-12-01) approve/reject versions, resolve abuse reports and suspend/reinstate listings; consumers browse/search, review permissions (approve each tool and set its hosts/URLs, accept the data-access notice) and install a tenant-owned draft employee rendered from the template; upgrades only when a consumer chooses, as a new draft employee version, approving only the tools the new version adds; ratings (one per installing organization, anonymous) and reports; `MarketplaceAuditLog` per organization; the Marketplace pages (Browse, Installed, Publishing, Activity, listing page, publish form) | Built; 3 tests (`marketplace.test.ts`: scan, strict submissions, the whole publish -> review -> install -> upgrade -> review -> report -> suspend flow and what each side can see). **Pages not tried in a browser**; they typecheck, lint and build. Paid listings are metadata only (no checkout) |
| 19 | Platform administration (for the platform team, not organizations). Backend to the v2 prompt (section 3); dashboard to section 4: `app/(platform)/platform/*` with its own sidebar (Organizations with summary tiles and search/status/plan filters, organization detail with tabs Overview/Members/Usage & limits/Providers/Audit, an Edit limits sheet, suspend with a reason, reinstate, typed-name delete; Usage with a date range, totals, top-10 chart and table; Health; Audit log; Admins; Account with password change, recovery-code regeneration and sessions), sign-in in two pages (`/platform/login` -> `/platform/login/verify`, challenge in sessionStorage, `?next=` return path kept inside /platform), enrollment with an OTP field, Copy / Download .txt and a required "I saved these codes"; every platform request sends `X-Platform-Request: 1` with credentials, and a 401 "Sign in required" sends the browser to the login with the return path. Own sign-in, never Clerk: `PlatformAdmin` (email + scrypt password + mandatory TOTP sealed under `PLATFORM_AUTH_KEY`), two-step login (password -> 5-minute challenge -> code or recovery code), no code accepted twice, 10 hashed single-use recovery codes, 5 failures per account lock 15 min (same 401), 20 per IP -> 429; CSRF header `X-Platform-Request: 1`; `platform_session` cookie (HttpOnly Secure SameSite=Strict Path=/platform), 30 min idle / 8 h; enrollment links `/platform/enroll/<token>` (24 h, once) from the CLI (`platform:create-admin`, `platform:reset-2fa`) or an invite; password change, recovery-code regeneration, own sessions; admins invite / reset 2FA / disable / enable. Organizations list (search, status, plan, cursor) and summary, detail (limits, workspaces, Clerk members, provider hints, counts; audited view), usage across organizations, platform health, audit log. Suspend / reinstate (`Organization.status`): writes 403, no AI answer anywhere (`runTurn` kind `suspended`), `/v1` `organization_suspended`, web chat 403, outbound calls 409, inbound calls hung up, inbound messages logged REJECTED, sweeps skip it. Custom limits (`limitOverrides`, null clears). Delete through Clerk + `/webhooks/clerk` (Svix; created/updated names, deleted rows). `PlatformAuditLog` | Built; 12 tests (`platform.test.ts`: RFC 6238 vectors, scrypt, enrollment, login, lockout, IP 429, sessions, admins, CLI, log lines without secrets (URL tokens masked), every read response without customer content, secrets or forbidden fields, suspension incl. /v1, runTurn, workflow hook and the insights/evaluation sweeps, limits, delete + webhook, audit and its paging) plus suspension of inbound WhatsApp and web chat in `channels.test.ts`. **Workflow and improvement sweeps under suspension covered by their SQL filter only. Pages not tried in a browser. Clerk not tried for real; the cookie not tried across real subdomains** |
| 20 | Landing page and status page (spec `docs/superpowers/specs/2026-12-02-landing-page-design.md`, plan `docs/superpowers/plans/2026-12-02-landing-page.md`). Landing page in `app/(marketing)` (dashboard home moved to `/dashboard`; since 2026-12-07 signed-in visitors see the landing page too, with a Dashboard button): cal.com-style header with dropdown panels, hero with an animated app-window inbox, channel step cards, features, developers (real SDK snippets), pricing from `PLANS` plus "Plus usage", final CTA; Geist, monochrome, GSAP + Lenis (marketing only), reduced motion respected; Book a demo links to the `/demo` page (since 2026-12-08 its own booking form; see the Book a demo row). SEO: metadata, `sitemap.ts`, `robots.ts`, share image. Status: `StatusCheck`/`StatusDay`/`StatusIncident`/`StatusIncidentUpdate`/`StatusRun`/`StatusHeartbeat`, checks every minute (Inngest `status-check` and a per-process timer; `claimMinute` lets one process check), public `GET /status` and `/status/summary` (any origin, 30 s cache), incidents under `/platform/status/incidents` (audited), the `/status` page, the footer badge, the platform Status incidents page. Performance: Clerk loads only in the app, auth and platform layouts, and the proxy skips Clerk on marketing pages for visitors without Clerk cookies | Built; 4 rule tests (`status-rules.test.ts`), 7 check tests (`status-checks.test.ts`), 5 route tests (`status.test.ts`), dashboard tests for public paths, plan cards and the badge; API suite 256 pass. Landing and status pages checked in headless Edge/Playwright screenshots at 1440 and 390 px; Lighthouse mobile on `/` (local `next start`, Clerk dev keys): performance 66, accessibility 100, best practices 96, SEO 100. **Not tried in a real browser: header dropdowns (hover/keyboard), smooth anchor scrolling, the incidents page (needs a platform login). Lighthouse performance below the 90 target locally; re-measure on production. No real provider checked by the probes yet** |
| 21 | Agent tools (spec `docs/superpowers/specs/2026-12-03-agent-tools-and-generator-design.md`): 13 new tools. Calendar availability, reschedule, cancel; customer lookup, update, notes and tasks (memories); `capture_lead` with a leads CSV export; `send_sms` (DLT template and sender id for India, metered at `BILLING_PRICE_SMS`), `send_whatsapp`, `schedule_callback` (callback sweep every minute) on one recipient rule (verified number, else one profile number per conversation); `run_workflow` with a loop guard, grant validation and the granted workflows in the model's prompt; `end_call`. `ToolContext` gained channel, call id and `services`. `CalendarEvent` gained `canceledAt` and callback columns. Dashboard Tools card settings and the "Export leads (CSV)" button | Built; tests in `agent-tools.test.ts`, `tools.test.ts`, `workflows.test.ts`, `voice.test.ts`, dashboard `employee-tools.test.ts` (4 pass). API suite 305 pass, 6 fail (Stripe, analytics report, 2 email, WhatsApp through Twilio and Telnyx: environmental, not Phase 21). **No real SMS, DLT template, WhatsApp send or callback on a real line yet** (all against fakes). Tools card not tried in a browser |
| 22 | Describe-the-employee generator (spec `docs/superpowers/specs/2026-12-03-agent-tools-and-generator-design.md`, plan `docs/superpowers/plans/2026-12-04-describe-employee-generator.md`): `POST /workspaces/:id/employees/generate` (admin, writes nothing, 10 per hour per workspace) makes one call on the organization's `default` model and returns a draft (config, tools with settings, knowledge source ids, suggested channels, up to 3 follow-up questions). `validateDraft` (`packages/agent-runtime/src/generator.ts`) keeps each config field only if valid (else its default), only tools, sources and workflows the workspace has, drops phone-number ids, and keeps URLs, hosts and emails only if the owner wrote them in the description or answers; a tool left invalid is dropped and asked about. Create page: a "Describe your employee" card fills the form, answers regenerate (every round's answers are sent again, newest 15; `describe-answers.test.ts`), Create saves the draft employee then applies its tools and knowledge (suggested tools and knowledge can be removed first; a new draft asks before replacing manual edits; a failed follow-up says what was not added) | Built; 21 tests (`employee-generator.test.ts`: validation, its own questions kept ahead of the model's, transfer numbers compared on digits, exact owner-written URLs, emails and hosts, JSON among other braces, JSON in prose, no JSON, the route with a fake model incl. cross-workspace ids, members 403, 400, 502, rate limit). **Not tried with a real model or in a browser** |
| Int. | Integrations (2026-12-04, no phase prompt): **WhatsApp templates**: `send_whatsapp` takes an approved template (name, language, body with {{1}}..., Twilio Content SID) from the Tools card and sends it on Meta (`type: template`), Twilio (`ContentSid` + `ContentVariables`) or Telnyx (Meta's object, `policy: deterministic`); the log keeps the filled-in body. **CRM** provider type: HubSpot (service key or private app token) and Salesforce (client credentials, My Domain); the organization's default CRM receives `capture_lead` leads (reported `crm: synced/failed/none`, never failing the tool) and workflow CRM Update steps (a CRM refusal fails the step after memory is written); found by email/phone, created when new (Salesforce: a Lead), the rest filed as a note (HubSpot) or completed Task (Salesforce); Settings > CRM. **Plivo** telephony (V3 signatures, `<Stream>` bidirectional mu-law, `/answer` and `/dial` webhooks since Plivo fetches markup by URL, an application per number). **Exotel** telephony (Voicebot applet stream, no inbound webhook: calls are admitted from the stream's start event; token in every URL since Exotel signs nothing; PCM <-> mu-law with 100 ms chunks; hang-up by closing the stream; no transfer). **Stripe Tax** behind `STRIPE_TAX=1` (Checkout automatic tax, address and tax ids; usage items tax-exclusive) | Built; new tests `whatsapp-templates.test.ts` (3), `crm.test.ts` (3), `telephony-plivo-exotel.test.ts` (6), `stripe-tax.test.ts` (2), plus a template test and a lead CRM test in `agent-tools.test.ts`. **Nothing tried against a real HubSpot, Salesforce, Plivo, Exotel or Stripe Tax account; the Plivo V3 string comes from its SDK source and Exotel's stream details from its docs, both unconfirmed** |
| Calls | Call lists, Calls page, call view (2026-12-05; spec `docs/superpowers/specs/2026-12-05-call-lists-and-call-log-design.md`, plan `docs/superpowers/plans/2026-12-05-call-lists-and-call-log.md`): upload an .xlsx/.csv of leads (phone, name, location, budget), the server skips invalid numbers, duplicates and numbers answered in the last 30 days, and the `call-list-sweep` dials the rest inside working hours, 1-5 at a time per calling number, with each lead's details as call context (OmniDimension `call_context`, customer memory for our runtime). Outcomes REACHED / NOT_REACHED / FAILED, Retry, pause on plan limits or an unpublished employee. Calls page lists every call with filters and cursor pages; one call view (recording, summary, transcript) shared with the Phone tab. Also: OmniDimension recordings are downloaded after the call | Built; `call-lists.test.ts` (11), `call-list-shared.test.ts` (2), new tests in `voice.test.ts` (paging/filters, lead memory, OmniDimension call_context and summary), dashboard `call-format.test.ts`, `sheet-import.test.ts`. **Not tried live: a real list on OmniDimension, an .xlsx saved by Excel or Google Sheets, the working-hours wait, the pages in a browser** |
| Calls | Calling and speech parity, tasks 1-11 (2026-12-09/10; plan `docs/superpowers/plans/` calling-and-speech-parity): **per-employee call settings** (silence prompt/hang-up, max length, custom words for Deepgram and AssemblyAI live), **voicemail detection** (hang up or leave a message; calls held until who answered is known; Twilio/SignalWire/Telnyx/Plivo), **call list** retries, number rotation and calling window, **speech-to-text comparison page**, **ElevenLabs voice cloning**, **ambient sound** (generated room/office or an uploaded WAV; paced mixer), **browser calls** (widget Call button, dashboard Test call; `/voice-client.js`), **live monitoring with takeover** (browser or phone, hand back), and the call bus (`voice/bus.ts`) behind them | Built; new API tests in `voice.test.ts`, `call-settings.test.ts`, `ambient.test.ts`, `speech-adapters.test.ts`, `call-lists.test.ts`, `speech-test.test.ts`, `voices.test.ts`, `web-call.test.ts`, `monitor.test.ts`, dashboard tests. **Unconfirmed from the docs: AssemblyAI `keyterms_prompt` encoding and file-transcribe keyterms; Deepgram `keywords` for nova-2; Telnyx TeXML accepting the machine-detection fields; Plivo machine-detection callback fields (`Machine`, no end-of-greeting signal, so leave_message waits up to 30 s); ElevenLabs `POST /v1/voices/add` field names, DELETE semantics and clone use with the Flash model; Google and Azure STT prices, Deepgram Hindi billed at multilingual. Not tried live: voicemail on any provider, the cloned voice, ambient on a real call, browser mic/AudioWorklet/echo cancellation/playback, the live monitor panel and takeover in a browser, the comparison page** |
| Calls | SIP trunk numbers (2026-12-10, Calling and speech parity task 12): a number on the customer's own carrier is added with `via: sip` (no provider configuration; shows the voice and status URLs), reaches us through a Twilio BYOC trunk or a Telnyx SIP connection, and takes and places no calls until verified: verify opens a 10-minute window (max 5 a day), the caller phones the number, the line reads a sealed 6-digit code, confirm allows 3 wrong tries then 410. Outbound sends `Byoc` (Twilio) or the SIP connection id (Telnyx); call lists skip unverified SIP numbers. Connection fields `byocTrunkSid`, `sipConnectionId` (env `TWILIO_BYOC_TRUNK_SID`, `TELNYX_SIP_CONNECTION_ID`) | Built; `sip.test.ts` (7). **Unconfirmed from the docs: Twilio's BYOC SID prefix is BY (the plan said TK; the field help now says BY…); Telnyx SIP outbound (the SIP connection id sent as `ApplicationSid`): Telnyx TeXML outbound call has no documented SIP-connection parameter, so this is unconfirmed from the docs and **not for release until confirmed**; the shown Telnyx SIP URLs now carry the account's `?token=` (via `webhookUrl`), but whether a SIP connection can call them directly rather than through its TeXML application is unconfirmed; the SIP `To` shape Twilio and Telnyx send to our webhook. Not tried against a real trunk or in a browser** |
| Calls | Vonage telephony (2026-12-10, Calling and speech parity task 13): Voice API with an RS256 application JWT, NCCO answers by URL (`/inbound`, `/answer`; JSON via `markupType`), HS256 webhook JWT checked with `payload_hash`, WebSocket of binary 16 kHz L16 frames converted to 8 kHz mu-law at the edge (`pcm.ts`, moved out of Exotel); the socket has no marks or clear, so `vonage.ts` paces audio at real time, fires marks behind their audio and clear drops the queue, through new optional `attach` on the provider (session passes `send` and `emit`); session accepts binary frames and Buffer output. Credentials `applicationId`, `privateKey`, `signatureSecret`, optional `apiKey`/`apiSecret` | Built; `telephony-vonage.test.ts` (7). **Vonage, unconfirmed from the docs: the first socket message is `websocket:connected` with our connect headers as top-level fields and carries no call uuid (the stream is admitted by the signed token alone); `answer_method`/`event_method` POST and `length_timer` max 7200; `eventType: "synchronous"` and `timeout: 25` on the transfer connect, that the leg's final event is `completed` with `duration` (started, ringing and answered are ignored: 204) and that Vonage accepts `[]` as the NCCO after a talked transfer; `from` is not sent on the transfer leg; webhook JWT `payload_hash` is lowercase hex SHA-256 of the raw body; `rejected` maps to FAILED; L16 byte order (little-endian assumed, RFC L16 is big-endian); no answering machine detection; `configureNumber` only checks ownership via `GET rest.nexmo.com/account/numbers` when apiKey and apiSecret are given, numbers are linked to the application and its URLs set in Vonage's dashboard (no per-number URL API used); the connection test is `GET /v2/applications/{id}`. Not tried against a real account** |
| Speech | Self-hosted IndicConformer STT (2026-12-10, Calling and speech parity task 14). **Parked for later use (owner, 2026-12-10): not deployed and the model never downloaded; Deepgram stays in use. Revisit when call volume makes an always-on GPU cheaper than per-minute STT, a customer needs audio kept in India, or Indian languages beyond Hindi are needed (the worker maps only `hi` today).** Built: `workers/indic-stt` (FastAPI, `webrtcvad` turn cuts at 600 ms silence, model behind a lazy interface) and `packages/stt/src/indic.ts` (`indic_stt`, capabilities `live` and `transcribe`; mu-law 8 kHz to PCM16 16 kHz with `toPcm`/`upsample` from `@workforce/telephony`, now exported; reconnect and 2 s buffering as Deepgram). Ignores custom words, so the catalog lists no `keyterms` capability for it. Deepgram stays the default | Built; `speech-adapters.test.ts`, `workers/indic-stt/test_server.py` (5, stub model and VAD). **Confirmed on the Hugging Face page: model id `ai4bharat/indic-conformer-600m-multilingual`, call `model(wav, "hi", "ctc")` on 16 kHz mono, 22 Indian languages, MIT, gated (accept conditions to download); English is not among them, so `en` answers 400 "language not supported" and `hi-en` is decoded as Hindi. Unconfirmed from the docs: transformers `AutoModel` loading on the target CUDA image and the return type of the call (assumed a string), torchaudio reading ogg/opus voice notes (needs ffmpeg), partial results by re-decoding the growing turn every second (cost on a real GPU). The page recommends a newer model, `bodhan-ai/indic-transcribe-core`, not used. Not run against a real GPU or the real model; `webrtcvad` does not build on Windows without MSVC, tests use `webrtcvad-wheels` and a stub VAD** |
| Demo | Book a demo (2026-12-08, no phase prompt): public `/demo` page (no sign-in) with its own form: a day and a 30-minute slot (weekdays 10:00-18:00 in `DEMO_TIMEZONE`, default Asia/Kolkata, next 14 days, at least 2 h ahead; shown in the visitor's zone), name, work email, company, phone, team size, use case, honeypot. `DemoRequest` model (migration `20261208161233_demo_requests`; up to `DEMO_SLOT_CAPACITY` bookings per slot, default 1, since `20261209070854_demo_slot_capacity`, each with its own event and Meet link), `GET /demo/slots`, `POST /demo/requests` (5 an hour per IP), `GET /platform/demo-requests` and the platform Demo requests page. Emails through the platform Resend: confirmation to the visitor, notice to `DEMO_NOTIFY_EMAIL`; sent inline (not retried). Since 2026-12-09 each booking is put on the team's Google Calendar with a Meet link (`google-calendar.ts`, OAuth refresh token `GOOGLE_CALENDAR_*`, no attendees, `sendUpdates=none`, so Google emails nobody); the one confirmation email carries the Meet link and an Add to Google Calendar link; a calendar failure is logged and the booking stands without a link. The form is checked with one zod schema in the browser (per field, on leaving it) and the API (`demoRequestSchemaFor`): name letters only, phone 7-15 digits, company, team size, use case up to 1,000 characters; personal mailboxes refused only with `DEMO_REQUIRE_WORK_EMAIL=true`. Emails redesigned (date tile, Meet and calendar buttons, agenda) | Built; 8 API tests (`demo.test.ts`, Google calls with a fake fetch, the form schema), dashboard tests pass. **Not run against real Google Calendar yet; production needs `prisma migrate deploy` (`20261208161233_demo_requests`, `20261208185151_demo_google_calendar`) and `DEMO_NOTIFY_EMAIL`, `RESEND_*`, `GOOGLE_CALENDAR_*` on the API** |
| GCal | Google Calendar for workspaces (2026-12-09, no phase prompt; owner chose two-way busy, one Google account per workspace, Meet link without a Google invite): an admin connects on the Calendar page (`POST /workspaces/:id/calendar/google/connect` returns Google's consent URL with a signed state; Google returns to the dashboard's `/calendar`, which posts code and state to `POST /calendar/google/finish`, accepted only from the same signed-in admin); `GoogleCalendarConnection` (one per workspace, refresh token sealed with `AI_CREDENTIALS_KEY`, last error kept for the dashboard), `DELETE` disconnects and revokes unless another workspace uses the same Google account. The calendar tools (`calendar-sync.ts`, `ToolServices.calendar`) treat Google events as busy (not free-marked, canceled, declined or our own copies; all-day events block the day), copy each booking with a Meet link (`sendUpdates=none`, no attendees), move it on reschedule and delete it on cancel; the Meet link goes to the model, the Calendar page and the reminder email. Google failing never fails a tool: the booking stands on the built-in calendar and the card shows the error. Callbacks are not copied. Migration `20261209020454_google_calendar_workspaces` | Built; 6 tests (`calendar-sync.test.ts`, Google as a fake fetch). **Not run against real Google yet; production needs `prisma migrate deploy`, `GOOGLE_CALENDAR_CLIENT_ID/_SECRET` and `AI_CREDENTIALS_KEY` on the API, and `DASHBOARD_ORIGIN/calendar` as a redirect URI on the OAuth client. Until Google verifies the app only consent-screen test users can connect.** Outlook still postponed |
| Bridge | Human bridge, Phase A of the OmniDimension parity roadmap (2026-12-12; spec `docs/superpowers/specs/2026-12-11-human-bridge-design.md`, plan `docs/superpowers/plans/2026-12-12-human-bridge.md`): a number set to **Bridge to a person** asks the organization's routing webhook (signed, 2 s) who takes each inbound call and connects the caller to them with a recording notice, whisper and dual-channel recording; if nobody is bridged (webhook error, slow, no number, no answer in 20 s) the number's fallback runs: the AI employee, or a callback message with a missed-call task in the inbox (no AI). **Click-to-call**: `POST /workspaces/:ws/calls/bridge`, `POST /v1/calls/bridge` (scope `calls:write`, idempotent; SDKs `calls.bridge`) and "Call with a salesperson" on a customer's page ring the salesperson first, then the lead. The recording is stored with 2 channels, each person's speech transcribed separately and merged by time, summarized (per number: record / transcript / summary); `call.completed` waits for it and carries mode, metadata, transcript, summary and a signed recording link. Twilio, SignalWire, Telnyx (no whisper), Plivo, Vonage, Exotel; OmniDimension and browser calls refuse. Dashboard: number routing settings (secret shown once, rotate, send test), Bridge badge, routing outcome, salesperson leg and left/right listening in the call view, AI/Bridge filter on Calls. Billing: `BILLING_PRICE_BRIDGE_MINUTE`. Migration `20261212090000_human_bridge` | Built; typecheck and lint pass; `telephony-bridge.test.ts` (6) and `bridge-helpers.test.ts` (4) pass without a database. **`bridge.test.ts` (12 tests) is written but has not been run: the local Docker database was not available and the owner chose not to test against Neon (production). Run `pnpm db:migrate` and `pnpm --filter @workforce/api test:file src/bridge.test.ts` locally before merging.** Production needs `prisma migrate deploy`. Not tried on a real call on any provider; unconfirmed from the docs: Plivo connecting after `confirmSound` without `confirmKey`, Exotel Programmable Connect query fields and recording callback; Exotel inbound needs a Connect applet with the dynamic URL `/voice/exotel/c/<id>/connect-to?token=` in the flow |
| Post-call | Post-call intelligence and deliveries, Phase B of the OmniDimension parity roadmap (2026-12-12; spec `docs/superpowers/specs/2026-12-12-post-call-intelligence-design.md`). Every ended call (AI or bridge with "summary") is claimed once by a sweep and run as the `call/ended` job (`post-call.ts`): one model call on the new `post_call` task writes `summary`, `sentiment`, `sentimentTrend`, `leadStatus` (interested, not interested, callback, wrong number, no conversation) and the employee's **variables** (`postCall.variables`, versioned, edited under Edit > After each call; text, number, yes/no, date or a list, each checked against its type, else null). Calls without caller speech skip the model. **Destinations** per employee (Channels tab > After each call; `/workspaces/:ws/employees/:id/destinations`): webhook (signed `call.analyzed`), email, Slack (incoming webhook), Google Sheets (Apps Script web app), HubSpot/Salesforce (a CRM connection), WhatsApp (optional template), SMS (optional DLT); filters by outcome, direction and lead status; includes summary/details/transcript/recording link; retries with backoff (8 attempts, about 3 days), per-recipient progress, delivery log, send test, send again. Workflows can start on **"A call ends"** (optionally one employee). `call.completed` now waits for the analysis (or 15 minutes) and carries `leadStatus`, `sentiment`, `sentimentTrend`, `variables` for every call. Dial time (`placeCall`, `/v1/calls/bridge`): `metadata` and `postCall { variables, destinationIds, language }`. Calls list and call view show the lead status, mood and details. Migration `20261212120000_post_call` (marks older calls as handled, so the backlog is never analyzed) | Built; typecheck and lint pass; `post-call-analysis.test.ts` (6) passes without a database, and the 19 database-free API test files (98) and the dashboard tests (44) pass. **`post-call.test.ts` (8 tests) and the updated `bridge.test.ts`/`developer.test.ts` have not been run: `.env` points at Neon (production) and Docker was not running. Run them on the local database before merging.** Production needs `prisma migrate deploy`. Not tried with a real model, Slack, Sheet, CRM, WhatsApp or SMS |
| Call quality | Call quality, Phase C of the OmniDimension parity roadmap (2026-12-12; spec `docs/superpowers/specs/2026-12-12-call-quality-design.md`, plan `docs/superpowers/plans/2026-12-12-call-quality.md`). New versioned call settings (Edit > Call quality, all defaulted so older versions behave as before): listening presets (standard, quiet office, noisy street, elderly, custom) setting the turn-ending pause (Deepgram, ElevenLabs, AssemblyAI) and words needed to interrupt; extra caller languages with fixed / first turn / any time switching (Deepgram `multi`; speech, fixed lines and replies follow); up to 3 silence prompts; an end-call condition in the prompt; cached fillers played when a reply's first audio is later than 700 ms; natural hesitations; a ring before inbound greetings; call-screener handling on outbound calls; an uninterruptible greeting option; speaking speed (ElevenLabs, OpenAI, Google, Azure, PlayHT); names from knowledge added to key terms. Greetings fill `{{variables}}` from the call's lead details and variables. **Call event timeline** (`CallEvent`, written once when the call ends): stt_final, llm_first_token, tts_first_audio, barge_in, tool_call, transfer, silence, voicemail, screener, filler, language, noise. Migration `20261212150000_call_events` | Built; typecheck and lint pass; `call-quality.test.ts` (8), `call-settings.test.ts` (5), `speech-adapters.test.ts` (20) and the dashboard tests (44) pass without a database. **`voice.test.ts` was not run (needs the local database).** Production needs `prisma migrate deploy`. Not tried on a live call. Added the same day: listening confidence and minimum speech to interrupt, AI-written silence prompts (fixed ones as fallback, 1.5 s limit), P50/P95 time to answer per model on Model routing > Usage, and **Compare voices** (Settings > Speech comparison, `POST /workspaces/:ws/voice-compare`: one line from up to 3 voices with time to first audio). LLM fallback models already existed (Model routing policies). Later the same day, as options (off by default): **key presses** back (caller keys as a turn with `keypad`; the `send_dtmf` "Press keys" tool when granted) and a **noise reduction** switch (`noiseReduction`: a noise gate before speech recognition). `call-quality.test.ts` and `call-settings.test.ts` (14) pass; not tried on a live call. Also: the phone-call prompt now asks for spoken, casual replies (contractions, a short reaction first, one question at a time, no repeated name or phrases, AI status only when asked), and **new** employees start with fillers and natural hesitations on (saved versions keep theirs). Then: **listening sounds** (`backchannel`, off by default: a cached "okay" / "achha" (real words: made-up sounds like "mm-hmm" are unreliable in speech models) when the caller talks 4 s or more, at most every 6 s, event `backchannel`); **cut-off replies** (when the caller talks over a saved reply, the next turn's model sees that reply only as far as the phone played it, ending in " —"; `cutOffAt`); **expressiveness** (`expressiveness`: voice default / steady / natural / lively, ElevenLabs stability and style). `call-quality.test.ts` + `call-settings.test.ts` 18 pass; not heard on a live call |
| Campaigns | Campaigns, Phase E of the OmniDimension parity roadmap (2026-12-14, on `feat/campaigns`; spec `docs/superpowers/specs/2026-12-14-campaigns-design.md`). Call lists gain: **any sheet column as a variable** (`CallListEntry.data`, up to 7 keys, picked in the wizard; sent as call context, remembered on the customer as lead facts, usable in greetings as `{{key}}`); **retry ladder** (`retryMinutes`, dashboard "Longer each try (1 h, 4 h, 24 h)"); **retry on no conversation** and **call back when asked** (from the post-call lead status, by a follow-up pass after the analysis; a callback waits at least 18 h, at most 2 times, not when the employee booked one); **best-time retry** (the best connect-rate hour of the next 24 h in the window, `bestRetryAt`); **invalid numbers skipped in every list** of the organization (`InvalidNumber`, from lead status wrong number or a provider "invalid number" error); **calls per number a day** (spam-risk spreading, counts every call from the number) and **calls at a time for the whole list** (`maxInFlight`); **cost estimate** in the wizard (`POST /call-lists/estimate`) and a **budget** that pauses the list (`budgetUsd`, changed on the list page, needs `BILLING_PRICE_CALL_MINUTE`). **Dynamic campaigns**: `POST /workspaces/:ws/call-lists/:id/entries`, `GET /v1/call-lists`, `POST /v1/call-lists/{id}/entries` (scope `calls:write`, idempotent; SDKs `callLists.list` / `callLists.addEntries`, Python `call_lists`), and the workflow step **Add to Call List** (`call_list`). Migration `20261214090000_campaigns` | Built; typecheck and lint pass; `call-list-shared.test.ts` (8), the 23 database-free API test files (131) and the dashboard tests (49) pass. **`call-lists.test.ts` (6 new tests: ladder, lead-status follow-up, daily and list caps, budget, adding contacts, estimate) has not been run: the migration is not applied on the dev database yet.** Production needs `prisma migrate deploy`. Not tried in a browser or on a live call. Not built: removing a number from the invalid list in the dashboard, a dashboard form to add contacts to an existing list |
| Channels (F1) | Phase F1 of the channels and integrations plan (2026-12-14, on `feat/channels`; spec `docs/superpowers/specs/2026-12-14-channels-integrations-design.md`). Built: widget logo and size; `@workforce/web` SDK and a Chat Sessions guide; **public demo links** (`/try/[token]`, caps per link and per IP, "Demo link" tag in the inbox); **WhatsApp insights** (delivery, read, reply rates, top errors, by template); **WhatsApp broadcasts** (CSV, template listing from the provider, cost estimate, tier limit, pause on Meta quality errors, API `/v1/broadcasts`, billed as `whatsapp_template` on platform numbers); **WhatsApp QR test** through the Twilio sandbox; **SMS channel** on every provider that sends SMS; **opt-outs** (STOP/START for SMS and WhatsApp, organization-wide per channel); **WhatsApp calling over SIP** (Meta to a Twilio or Telnyx SIP endpoint, number verified with Meta before enabling). Migrations from `20261214090000_campaigns` on are applied on the dev database | Built; typecheck passes, lint passes (apart from the owner's untracked `seed-dummy.tmp.ts`); the 25 API test files for this phase and the voice/billing/bridge/post-call areas pass on the dev database (231 tests, no failures) and the dashboard tests pass (51). **Untested live: SMS on each provider, the WhatsApp QR sandbox, WhatsApp calling on a production Meta number (Meta's public test number only), and broadcasts.** Open: refresh the WhatsApp template prices (`packages/shared`, entered from memory) before launch; set `TRUST_PROXY` in production so the demo link's per-IP limit sees real addresses; the Twilio and Telnyx WhatsApp-calling setup steps are not verified against the providers' docs (shortcut comments in the code); run `prisma migrate deploy` on Neon at release. Not built: Genesys (stays "coming soon"), calling over WebRTC |
| Integrations (F2) | Phase F2 of the channels and integrations plan (2026-12-15, on `feat/integrations`, based on `feat/channels`; same spec, plan `docs/superpowers/plans/2026-12-15-phase-f2-integrations.md`). Built: **Google Sheets** read through a share link (server-side reader shared by the new `sheets_lookup` tool and call lists; links sealed in the tool config); **Cal.com and Calendly** as a workspace calendar (one calendar per workspace; busy times block slots, bookings made on the vendor, `externalEventId` replaces `googleEventId`); **Zoho Bigin and Instantly** as CRM providers; **`web_search`** through Tavily with the organization's own key and a 24 h Postgres cache; **copy-paste setups** for Zapier, Make, n8n and GoHighLevel on the Developer page. Migrations `20261216090001` to `20261216090003` are applied on the dev database | Built; migrate status up to date on the dev database, root and dashboard typecheck pass, API tests pass (670 tests, 666 pass, 4 skipped, 0 fail) and dashboard tests pass (53), lint passes (apart from the owner's untracked `seed-dummy.tmp.ts`). **Untested live: every vendor API (Cal.com, Calendly including Scheduling API booking, Google Sheets share-link reading, Zoho Bigin, Instantly, Tavily); the n8n and Make templates were never imported into the real tools.** Open: run `prisma migrate deploy` in production for `20261216090001` through `20261216090003`. Not built: Outlook calendar |
| Agent builder (G1) | Phase G1 of the OmniDimension parity roadmap (2026-12-15, on `feat/agent-builder`, based on `feat/integrations`; spec `docs/superpowers/specs/2026-12-15-agent-builder-design.md`, plan `docs/superpowers/plans/2026-12-15-phase-g1-agent-builder.md`). Built: **Copilot renamed Sidekick** (UI text only); **employee tags** (`AiEmployee.tags`, up to 10, filter on the Employees list, `PUT /employees/:id/tags`, in `/v1` employees); **knowledge uploads** for Markdown, HTML, Excel (one section per sheet) and PowerPoint (one per slide); **12 category templates with tools** (`employee-templates.ts`; tools needing a connection are marked "set up later"); **`{{variables}}`** in description, personality, instructions and goals, filled per conversation from built-ins (customer_name/phone/email, employee_name, today, channel), a call's lead details, or `variables` sent with a `/v1` or test-chat message (stored on `Conversation.variables`; null removes one); SDKs and the editor hint; **simulations** (an AI caller plays a persona with a goal against a version, granted tools answered by a simulated executor, graded like replays; Simulations card with AI-suggested scenarios; separate `EvalRun.kind` so replays and simulations never mix; warn-only check in the Publish dialog); **Ask Avo in the editor** (Avo reads the draft and recent failures, proposes changes to description/personality/instructions/goals shown as a diff with Apply; "Ask Avo to improve", a failures Alert, "Ask Avo to fix" on failed simulations); **Code card** (curl, TypeScript, Python). Migrations `20261217090001_employee_tags`, `20261217090002_conversation_variables`, `20261217090003_simulations` are applied on the dev database | Built; typecheck passes, lint passes (apart from the owner's untracked `seed-dummy.tmp.ts`); the phase's 13 API test files pass on the dev database (126 tests), the knowledge parser tests (6) and the dashboard tests (62) pass. **Untested live: simulations and scenario suggestions with a real model, Avo proposals with a real model, XLSX/PPTX from real Office files, every new screen in a browser.** Open: run `prisma migrate deploy` in production for `20261217090001` through `20261217090003`. Known flake: `knowledge.test.ts` / `developer.test.ts` sometimes see a source as `processing` instead of `pending` (background embedding race, existed before). Not built: Avo editing greetings (they live on numbers and channels) |
| Developer tools (G2) | Phase G2 of the OmniDimension parity roadmap (2026-12-16, on `feat/developer-tools`; spec `docs/superpowers/specs/2026-12-16-developer-tools-design.md`). Built: **`/v1` additions** (calls: place, list, read; call lists: create, read, start, pause, cancel; phone numbers; post-call destinations; consent records) with TypeScript and Python SDK methods and the new scopes `calls:read` and `numbers:read`; **MCP server** hosted at `POST /mcp` (API key or OAuth, approved at `/connect`) and the stdio relay `@workforce/mcp`; **team phones** (Settings > Voice & Telephony) offered in the bridge call dialog; **number health** (answer rate over 30 days); **SIP setup steps** for Vobiz, Exotel and RingCentral; **consent for India's 140 numbers**. | Built; 9 tests (`developer-tools.test.ts`). **Not tried with a real MCP client, in a browser or on a live call.** The carrier steps come from third-party guides and are not confirmed with the carriers. Not built: buying numbers (search, buy, release, renewals, eKYC; owner decision pending), a Voicelink preset, publishing `@workforce/mcp` to npm. Production needs `prisma migrate deploy` (`20261218090000_developer_tools`) |
| Call analysis | Call analysis, Phase D of the OmniDimension parity roadmap (2026-12-12, on `feat/call-analysis`). **Call view**: waveform with event markers, click to seek, replay timeline, P50/P95 response times, transcript lines follow the audio. **Call log**: filters (lead status, sentiment, transferred, duration, variable, quality), saved views shared with the workspace (`SavedCallView`), CSV export for admins. **Analytics > Calls**: connect rate, funnel, lead statuses, best hours heatmap (in the viewer's time zone), per employee and provider, weekly P50/P95, line spend. **Quality score** on each call from the existing evaluation sweep (no new grader). **Call alerts** (`CallAlert`): slow answers, connect rate, failed calls, low quality; email, Slack or signed webhook; checked every 5 minutes, quiet for one window after firing. **Call audits** (Quality > Call audits, `CallAudit`): upload or link an outside recording; transcribed, split into caller and agent by the model, graded by the workspace's evaluators. Migrations `20261213090000_saved_call_views`, `20261213100000_call_alerts`, `20261213110000_call_audits` | Built; typecheck and lint pass; `call-analysis.test.ts` (3) and the dashboard tests pass without a database. **`call-log.test.ts` (filters, export, views, analytics, alerts, audits) was not run (needs the local database).** Production needs `prisma migrate deploy`. Not tried in a browser or on a live call |
| Wallet (H1) | Prepaid wallet (2026-12-17, on `feat/razorpay-wallet`; how it works: ARCHITECTURE "The prepaid wallet", why: DECISIONS). Built: adding money through Razorpay, usage at cost plus 20%, platform fees on customers' own accounts, Pay as you go in place of Free, monthly plans paid from the wallet, limits on simultaneous calls, low-balance and renewal emails, statement, receipts, GST (off until registered), prices and GST in App settings, website prices in rupees. **Before it works:** migration `20261222090000_wallet`, a Razorpay account with `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET`, and a webhook for `order.paid` at `/billing/razorpay/webhook`. Added the same day (migration `20261223090000_wallet_auto_top_up_invoices`): automatic top-ups with UPI or card (Razorpay must have recurring payments on for the account), the monthly GST invoice, charges for tools, workflow runs, WhatsApp through Twilio or Telnyx and files in the database, rupees on the dashboard and Reports. Not built: payments and prices in other currencies. | Built, not tried live |
| Small gaps | Small gaps (2026-12-21, merged to main in PR #55, no phase prompt). **Scheduled workflows**: trigger `schedule` (every hour, day at HH:MM, or week on a day at HH:MM, in an IANA time zone); `workflow-schedules.ts` runs every minute (BullMQ job `workflow-schedules`, or the in-process timer), starts each due run once with the fixed run id `sched_<workflow>_<due ms>` (two API processes cannot both start it) and skips runs missed by more than 15 minutes. **WhatsApp files**: send an image, document, video or audio by https link on Meta, Twilio (`MediaUrl`) and Telnyx; a caption up to 1024 characters goes with the file, longer text follows it. The `send_whatsapp` tool lists files in its settings (name, link, kind) and the model sends one by name; the inbox composer (paperclip, WhatsApp only) and `POST /v1/conversations/{id}/messages` (`media`) send one by link. No upload: the file must already be online. **Scanned PDFs**: a knowledge PDF page with under 20 letters is read by OCR (tesseract.js, English; language data fetched once from its CDN into the temp folder; first 100 pages; images under 100 px skipped), so scans become searchable | Built; tests `workflow-schedules.test.ts` (2), file cases in `whatsapp-templates.test.ts`, `handoff.test.ts`, `agent-tools.test.ts`, OCR on a two-page scan in `packages/knowledge/src/parse.test.ts`; dashboard tests pass. **Not tried on a real WhatsApp number or in a browser; OCR needs the API host to reach cdn.jsdelivr.net once** |
| 23+ | Not started | Owner pastes the next phase prompt |

Open for live testing (Calling and speech parity): a real call on each provider (Twilio, Telnyx, Plivo, SignalWire, Vonage, Exotel) for voicemail, silence, max length and ambient; a browser call from the widget and the dashboard (mic, playback, hang up); the live monitor panel and a takeover by browser and by phone; a SIP verify call through Twilio BYOC and Telnyx (and outbound over each); a Vonage call and transfer; Indic recognition on a GPU. The ambient test in `voice.test.ts` failed once (it hung up before the greeting's last mark, so the recorder's clock was 0 and everything was cut); a test bug, fixed in e610864, 28/28 on 5 runs. Deferred minor items (all judged safe to ship by the final review): unconnected browser calls can hold a chat's 5 call slots for 60 s; dashboard test calls count toward those slots; a member's phone takeover is dropped without a reply (the panel hides it); SIP numbers added on the platform account before the fix are not cleaned up; one flaky run of the call-lists voicemail retry test. Final review fixes (2026-12-10): a stream starts only on its call's own provider and only while the call has not ended (a browser call's token no longer opens a phone stream route; a replayed start cannot reopen a call); a chat has at most 5 live browser calls; the Max call length input stops at the platform's 30 minutes and says so; phone takeover from the live monitor is admins only; SIP numbers need the organization's own Twilio or Telnyx connection; call lists do not start on unverified SIP numbers ("Verify this list's SIP numbers before starting"); deleting a voice clone clears it from workflows' overrides too; a list's own calling window needs at least one day on. Fixes on 2026-12-10 after the merge: the employee page crashed in production with "i is not a function" (dev: "useEffect must not return anything besides a function") because Chrome's `scrollIntoView` now returns a Promise and the Test call and live monitor effects returned it as their cleanup; both now return nothing (PR #37). On escalation, browser calls said "...will get back to you shortly. Goodbye." and then kept waiting for a person; they now say "Please stay on the line" (`waitForPerson`, English, Hindi, Hinglish) and say the follow-up goodbye only if nobody takes over within 60 s, before hanging up (PR #38; voice, web-call and monitor tests pass, not yet heard on a real call). A browser call's conversation in the inbox said "This was a phone call... Call the customer back", though a browser call has no number; the conversation detail now carries `browserCall` (a call on provider `web`) and the note says it was a browser call and that live calls are taken over from the Calls page (PR #41; typecheck and `handoff.test.ts` pass, no test covers the note, not tried in a browser). Still open: on production, a Test call answers with "Sorry, I'm having trouble hearing you right now" (speech-to-text failed or did not start) while the same call works on localhost, so suspect the API host's environment (`DEEPGRAM_API_KEY`, or the organization's own speech connection); check the API logs for "Speech recognition failed" / "could not start". Locally, a Test call that flashes back to Start call means the browser's socket failed: its address is built from `PUBLIC_URL`, so set `PUBLIC_URL=http://localhost:4000` for browser calls, or the current ngrok URL for phone calls.

Also done after Phase 9: **background jobs on Inngest** (document processing, memory learning, answering WhatsApp and
email, workflow runs with sleeps, a one-minute sweep), with the in-process backend kept for tests and development
without Inngest. Verified with a fake queue running each function's handler, and Inngest's own handler serving the 5
functions in dev mode; **not yet run against the Inngest dev server or cloud**. **Replaced by BullMQ on 2026-12-08**
(`REDIS_URL`; DECISIONS.md, last entry): tested with a fake queue and against the local Redis (ordering through a
retry, a sleep re-queued, schedulers registered); not yet run in production.

Also done: **email through Resend** for the email channel (received mail via the `email.received` webhook, fetched by
id; replies threaded by a tagged Reply-To; delivery events), the `send_email` tool and workflow Message steps (from
`RESEND_FROM`), all with idempotency keys. Test mode remains without `RESEND_API_KEY`. Verified with Resend's API faked
(`resend.test.ts`); **not yet sent through a real Resend account**.

Also done after Phase 19 (2026-12-01): **marketplace reviewers are platform admins** (`PlatformAdmin.marketplaceReviewer`, switched per
admin on Platform > Admins, review at Platform > Marketplace review, decisions in `PlatformAuditLog`; `MARKETPLACE_REVIEWER_IDS` removed;
migration `20261201090102_platform_marketplace_reviewer`), a **platform Dashboard** home, the platform frame matching the organization app
(grouped sidebar, Ctrl+K search, theme toggle), audit log category filter (`?category=`), a daily series on `/platform/usage` (`daily`),
and a redesign of every platform page and the sign-in/setup screens with Skullet skeletons. **Not tried in a browser end to end.**

Also done after Phase 19 (2026-12-17, `feat/platform-owner`): **owners and staff** (`PlatformAdmin.role`, `permissions`) and the owners'
**App settings** page (`/platform/settings`): the platform's default language model, speech to text, text to speech, phone calls, WhatsApp,
email, web search, file storage and knowledge search (embeddings) without `.env` or a restart, prices and markup, closing sign-ups, pausing AI answers. Owners save
several providers per type and switch the default; staff see only what is in use. Migrations `20261220090000_platform_owner` and
`20261221090000_platform_provider_accounts`. Tests: `platform-owner.test.ts`.

## Open items

- **Small gaps (2026-12-21, merged to main in PR #55, tests pass on the dev database, not tried live).** No migration. Try: a
  workflow on "On a schedule" (runs start at the set time in its time zone), a WhatsApp file from the inbox paperclip and from the
  `send_whatsapp` tool's Files list on a real number, and a scanned PDF in Knowledge (the API host must reach cdn.jsdelivr.net
  once for Tesseract's English data).

- **Public API gaps (2026-12-21, merged to main in PR #54, tests in `public-api-gaps.test.ts` pass on the dev database).** Production needs
  `prisma migrate deploy` for `20261225090000_wallet_empty_at`. Existing API keys do not get the new scopes `calendar:write` and
  `billing:read`: make a new key. Known: meetings with no customer (booked by a workflow, or through the API without
  `customerId`) cannot be moved or canceled through the API (409), because the calendar tools only find a customer's own bookings.

- **Wider public API, webhooks and SDKs, and their docs (2026-12-18, merged to main 2026-12-21 in PR #53, tests pass on the dev database, not
  tried in a browser or against a deployed API).** The plan's "First" and "Then" lists are built (commits `83f582b`, `69f4a04`):
  employee settings, tools, model and voice, voices, webhook endpoints, replies as a person, knowledge deletes, pause/resume,
  duplicate, generate, call list edits, call analytics, destinations, customer export, workflow create/edit/publish/retry,
  calendar, consent check; new scopes `conversations:reply`, `webhooks:read`, `webhooks:write`, `calls:delete`, `calendar:read`;
  new events `call.started`, `call_list.completed`, `broadcast.completed`, `knowledge.document.processed`. Docs: public `/docs`
  (guide) and `/docs/reference` (built from the contract), and `docs/handbook/API_WEBHOOKS_SDK_GUIDE.docx` (rebuild:
  `apps/dashboard/scripts/api-docs-docx.py`, steps in its header). Still to do: publish the SDKs (npm scope, PyPI name), set the
  production API URL as the SDKs' default, open `/docs` in a browser. Known: `GET /v1/workflows/{id}` has no definition;
  `call.started` fires for unanswered calls too.

- **Paid marketplace listings (2026-12-18, merged to main 2026-12-21 in PR #53, tests pass on the dev database, not tried in a browser).**
  Production needs `prisma migrate deploy` for `20261224090000_marketplace_charging`, `MARKETPLACE_MONETIZATION=true` and the
  Razorpay keys. Then: publish a listing at ₹500 a month, approve it, install it from another organization with too little in the
  wallet (refused), then with enough (buyer -500, seller +400 in Billing), and let a renewal fail and succeed. Ask the accountant how
  sellers' marketplace income and the platform's 20% are invoiced and taxed: today seller credits are wallet money without GST.

- **Platform owners for real (2026-12-17).** Run the migration, then on the server name two owners:
  `pnpm --filter @workforce/api platform:make-owner --email you@example.com`. **Until then every admin is staff** and nobody can invite
  admins, delete organizations or change settings. Then, as an owner: App settings > set a language model, press Test, save with a code,
  send a test chat; set the markup and prices (a notice lists what is still free); close and open sign-ups.
  Each saved phone, WhatsApp and email account shows the webhook addresses to enter at the vendor. The status page checks the saved ones.
  Known gaps: WhatsApp session messages through Twilio or Telnyx are not charged; files kept in the database are not charged; use of
  embeddings is charged only once an embedding default is saved. Voice cloning, SIP and the WhatsApp sandbox still read `.env`.
- Wallet, Razorpay, GST and the removal of the Free plan come next (owner's decisions of 2026-12-17: nothing free, no referrals,
  no refunds of wallet money).

- **Quick create, dashboard and theme (2026-12-07, PR #33 merged, then routes swapped; not tried in a browser).**
  Routes: `/dashboard` is the numbers page (stat tiles, Needs attention, calendar, recent, billing, workforce; was
  `/overview` for a day) and `/create` is Quick create, reached from the sidebar's Quick create button (admins) and Ctrl+K
  (G N), not from the menu. Quick create: greeting, a describe box (`components/employees/describe-composer.tsx`) with a
  + menu (reference a resource with `@`: knowledge sources and tools; commands with `/`: plan, auto, approve, lite,
  standard, thorough, save, clear; saved prompts per workspace in localStorage `saved-prompts:<workspaceId>`), an
  Approval required / Auto-approve button and a Mode (Plan / Build) and Effort (Low / Medium / High) popover; settings in
  localStorage `describe-settings` (`lib/describe-settings.ts`), shared with New employee. Sending opens
  `/employees/new?describe=...`, which drafts at once and drops the parameter. Plan mode shows a Plan card and fills the
  form only on approval; auto-approve creates the employee (still a draft) as soon as it is written, dropping open
  questions. Effort goes to the generator as `effort` (lite: short briefing, no questions; thorough: detailed briefing
  with example replies, more questions; `employee-generator.test.ts`). Under the box: template cards, a data-driven
  Checklist (`components/get-started.tsx`, steps in `lib/setup-steps.ts`; a step links to its page; Dismiss in
  localStorage `get-started-dismissed:<workspaceId>`) and recent employees. The guided tours were removed
  (`components/tour/`, `lib/tours.ts`); `data-tour` attributes remain and do nothing.
  Sidebar: inset variant; advanced pages under a "More" row (closed on every load) with pins into the menu (localStorage
  `nav-pinned`). The landing page is shown to everyone at `/` (no redirect in `proxy.ts`); its header shows Dashboard for
  signed-in visitors (the `signed_in` cookie, `components/marketing/account-buttons.tsx`) and a theme toggle.
  Theme: a tweakcn theme (blue primary, radius 1.5rem) with foregrounds and the sidebar derived from the base tokens,
  Inter (behind the SF Pro system stack on Apple devices) and JetBrains Mono, card padding from `--radius`, rounded inbox
  panes, the logo mark and favicon in the primary color, Clerk's radius capped at 0.75rem. The original black-and-white
  theme is kept in `apps/dashboard/themes/original-black-white.css` (rollback steps in its header). Check with `pnpm dev`:
  Quick create end to end with each mode, `@` and `/` lists by keyboard, saved prompts, the landing header signed in and
  out, both themes on every page.

- **Call recordings (2026-12-05, not tried on a real call).** An employee's Phone card has "Record calls" (admins). The
  voice session records both sides from the audio it already streams (any phone provider), mixed on one timeline where
  barge-in drops audio the caller never heard (`apps/api/src/voice/recording.ts`); callers hear "This call is recorded"
  after the greeting (English, Hindi, Hinglish). Stored as mu-law in the organization's storage, else in the database
  (`CallRecording`); played as WAV from the call's row; admins delete. Not counted against the plan's storage limit; no
  retention period yet. Recording laws differ by country: the announcement is the only consent step.

- **Avo, the in-app assistant (2026-12-05, not tried in a browser or with a real model).** "Ask Avo" in the header pops out a
  chat window; the Ctrl+K palette (type, then the arrow or the "Ask Avo" row) answers inside the palette. Avo can open
  pages (open_page tool) (`components/command-menu.tsx`, `components/assistant.tsx`, `apps/api/src/assistant.ts`). It knows the app from a hand-written page guide in
  `assistant.ts` (keep it in step with the sidebar) and reads the workspace through 12 read-only tools that call the
  dashboard's own GET routes as the signed-in person, so roles and tenant scoping are the existing guards. Off-topic
  questions are refused by the system prompt only. Chat is not stored. New model task `assistant` (Model routing).

- **Integrations for real.** WhatsApp: get a template approved, add it on the Tools card, send it to a number outside the 24-hour window (Meta, and Twilio with its Content SID). HubSpot: a service key with contacts read/write; capture a lead and check the contact and its note. Salesforce: a connected app with client credentials and a run-as user (Enterprise+ or Developer org); check the Lead and Task. Plivo: connect, add a number (an application is created), call it, place an outbound call, transfer; log one real webhook to confirm the V3 signature and that hang-up callbacks carry `BillDuration`. Exotel: build a flow (Voicebot applet with the stream URL from Settings, then Hangup), call the ExoPhone, check the audio both ways and that `media_format.encoding` is PCM; place an outbound call with the App ID; confirm the stream's `call_sid` equals the Calls/connect Sid. Stripe Tax: head office and a registration in Stripe, `STRIPE_TAX=1`, buy a plan with a taxable address. **Stripe Tax cannot register a business based in India for GST**: an Indian seller needs GST another way. Subscriptions bought before `STRIPE_TAX=1` do not get automatic tax. Google Calendar per workspace built 2026-12-09 (row GCal); Outlook calendar postponed by the owner.

- **Describe card UX (2026-12-04, not tried in a browser).** The box types example descriptions built from the workspace (knowledge
  source names, a phone number, WhatsApp, India time zone) and Tab takes the one shown; Generate streams real progress from the model's
  answer (`POST .../employees/generate/stream`, `draftProgress`) into a Plan with Chain of Thought steps and a Task listing tools;
  follow-up questions sit in the progress card's footer one at a time as AI Elements Confirmations (Answer or Skip; done ones fold
  to a line; the draft updates by itself after the last one). The prompt asks for short, single-topic questions. `confirmation`
  was changed to its own state type so the `ai` package is not a dependency. A failed run shows a Stack Trace line (shadcn's pattern on
  `Trace`, `components/stack-trace.tsx`): the error as title, the frames when opened; the API sends `stack` only when
  `NODE_ENV` is not production. "Update"
  is a real update: the form as it is now and the draft's tools go as `base`, the model returns only the fields the answers change,
  the server merges and checks them (`changed`), and the page applies only those fields to the form, so the admin's edits stay. Every question shown is sent
  back each round, skipped ones as blanks, and the server drops any question asked before, so none repeats. AI Elements `plan`, `task`,
  `chain-of-thought`, `shimmer` live in `components/ai-elements/` (adds `motion`, `@radix-ui/react-use-controllable-state`). Check
  with `pnpm dev`: the typing, Tab, progress with a real model (steps follow the order keys arrive; a model that writes tools first
  marks the skipped steps done), the inline questions, and reduced motion.
- **Phase 22 for real.** Open Employees > New, describe an employee (e.g. a dental receptionist that books appointments in Hindi and English), press Generate with a real model, answer a question and regenerate, create it, and check the employee page shows the tools and knowledge. Watch how often the model's JSON fails (502) and whether the drafted instructions are good enough to publish after light edits.

- **Phase 21 for real.** Production needs `prisma migrate deploy` for the `CalendarEvent` columns (`canceledAt`, `callbackPhone`, `callbackStatus`, `callbackCallId`).
  Then: send a real SMS (India needs a DLT-approved template and a 6-letter sender id), a real WhatsApp message, and let a `schedule_callback`
  call ring a real phone; check `leads.csv` opens in a spreadsheet; click the new Tools card settings in a browser.
- **Phase 20 for real.** Production needs `prisma migrate deploy` for `20261202085347_status_page`. Set on Vercel:
  `NEXT_PUBLIC_SITE_URL` (the landing page's public address). Point the apex domain at the dashboard's Vercel project if the landing page lives there.
  Set `PUBLIC_URL` on the API (the Web chat probe fetches `PUBLIC_URL/widget.js`). Then: open `/` signed out
  and signed in, click every header dropdown and anchor, open `/status` after a few minutes of checks, open an incident in
  `/platform/status` and watch it appear on `/status` and in the footer badge, run Lighthouse on the production URL.
- **Phase 19 for real.** Production needs `prisma migrate deploy` for `20261130102014_platform_admin`. Set `PLATFORM_AUTH_KEY`
  (`openssl rand -base64 32`; without it every `/platform/auth` route answers 503). Serve the dashboard and the API on custom domains
  under one registrable domain (app.example.com and api.example.com); on *.vercel.app / *.onrender.com the browser drops the
  SameSite=Strict cookie. Then on the server:
  `pnpm --filter @workforce/api platform:create-admin --email you@example.com --name "Your Name"`, open the link, enroll a real
  authenticator app, save the recovery codes. As that admin: open an organization (members and providers listed), set a custom limit of
  0 employees and try to create one (402; only when billing is on), suspend it and check its members can read but not save and the
  employee does not answer, reinstate; delete a throwaway organization (its name typed) and check it is gone; invite a
  second admin, reset their 2FA, disable and enable them.
  Verified 2026-12-01: `pnpm typecheck` and the dashboard production build pass; `pnpm test` ran 231 passing, 3 failing in new
  `platform.test.ts` tests (a test bug, fixed, not yet re-run). `pnpm lint` fails only on the untracked
  `packages/database/scripts/seed-dummy.tmp.ts` (not part of the phase). **No platform page tried in a browser yet.**

- **Phase 18 for real.** Production needs `prisma migrate deploy` for `20261130040650_marketplace`. Run `prisma migrate deploy` for
  `20261201090102_platform_marketplace_reviewer` too, then switch "Marketplace reviewer" on for at least one admin (Platform > Admins),
  or nothing can be approved and the catalog stays empty. Then: as an admin of one organization,
  Marketplace > Publishing > New listing (try "Start from an employee"), submit; as a reviewer, Platform > Marketplace review, approve; as an admin of
  another organization, Browse, open the listing, Install (approve the tools, fill the settings), test and publish the new employee; submit
  1.0.1 with one more tool, approve it, and upgrade from Installed. `MARKETPLACE_MONETIZATION=true` allows a price on listings, paid
  from the buyer's wallet since 2026-12-18 (see below).

- **Phase 17 for real.** Production needs `prisma migrate deploy` for `20261124200000_developer_api` and `20261125090000_developer_api_more`
  (not applied to Neon yet). Behind a proxy or load balancer set `TRUST_PROXY` (see `.env.example`) or key IP allowlists see the proxy's
  address. Publishing the SDKs needs an npm scope / PyPI name you own (steps in `packages/sdk/README.md` and `packages/sdk-python/README.md`). Then:
  Settings > API Keys, create a key with all permissions, run
  `curl $API/v1/employees -H "Authorization: Bearer wfk_..."` and send a message with `POST /v1/employees/<id>/messages`. Settings >
  Webhooks, add an endpoint (a request bin such as webhook.site), chat with the employee, check the deliveries and verify one with
  `verifyWebhook` from `@workforce/sdk`; press "Send test" and "Rotate secret". Webhook secrets need `AI_CREDENTIALS_KEY` (503 without it).
  Without Inngest every API process queries the database every 5 seconds for webhooks, even with no endpoints, so a serverless Postgres
  will not suspend while the API runs; with Inngest it is once a minute.

- **Phase 16 with a real Stripe sandbox.** Use a Stripe sandbox (not live mode) and a restricted key (`rk_`, permissions in
  `.env.example`). Create one Product per plan with one monthly USD Price each, set `STRIPE_SECRET_KEY`,
  `STRIPE_PRICE_STARTER/GROWTH/SCALE`, add a webhook to `PUBLIC_URL/billing/stripe/webhook` (checkout.session.completed,
  customer.subscription.created/updated/deleted, invoice.*, charge.refunded, charge.dispute.created,
  radar.early_fraud_warning.created; full list in `.env.example`) and put its secret in `STRIPE_WEBHOOK_SECRET`; turn on the customer
  portal in Stripe. Buy Starter from Billing with card 4242..., check the plan, then use Stripe's test clock to reach a renewal
  and check the usage line on the draft invoice. Set `BILLING_PRICE_*` to your providers' prices first, or platform speech and
  calls stay unpriced. Unconfirmed from the docs: that a renewal invoice's `period_start/period_end` is the period just ended
  (the usage window we bill), and that `invoice.created` arrives while the invoice is still a draft for every account setting.
  **Turning Stripe on enforces limits**: the Free plan allows 1 AI employee, so existing organizations over a limit can still
  read everything but cannot add more until they upgrade.
- **Tests run against the local Docker Postgres only** (`pnpm infra:up`, `DATABASE_URL` pointing at it). Neon is production:
  the suite creates and deletes throwaway organizations and, against a remote database, its short waits time out (26-36
  failures on 2026-11-24, all timeouts or knock-ons). Production needs `prisma migrate deploy` for each new migration
  (`20261124100000_billing` was applied to Neon on 2026-11-24).

- **Phase 15 for real.** Set an employee's language to "Hindi + English (Hinglish)" (or its time zone to Asia/Kolkata), chat in
  Hinglish and Hindi in test chat and check the replies keep the customer's script; open the conversation and check the
  Insights card; check Analytics > Conversation intelligence. Place a call with a Hinglish employee: Deepgram should get
  `language=multi` (Nova-3) and the fixed lines should be in Hinglish. Unconfirmed from the docs: Deepgram `multi`
  transcribing Hindi on 8 kHz mu-law phone audio; ElevenLabs Flash reading Roman-script Hinglish without `language_code`;
  Cartesia and PlayHT with Hindi. AssemblyAI live calls stay English-only.

- **Phase 14 for real.** With `AI_CREDENTIALS_KEY` set, open Settings and for each category connect a real account, press Test
  Connection, set it as default, then: test-chat an employee (LLM; check the reply's model and Developer > metrics), give the
  employee a Providers override and chat again, place a call (STT/TTS through the organization's connections), send a workflow
  Message step (email), upload a knowledge file (storage: check the bucket). Phone and WhatsApp on an organization's own account:
  enter the connection's webhook URLs (Settings, Voice & Telephony / Messaging) in the provider's console, add a number choosing
  that account, call it. **Nothing new has been called against a real API**: every adapter follows the vendor's docs and is
  tested against fakes. Unconfirmed from the docs: AssemblyAI's v3 `pcm_mulaw` at 8 kHz and its English-only default model
  (non-English calls will transcribe poorly; pick Deepgram for them); Google STT's Opus sample rate for WhatsApp notes (read
  from the OpusHead); PlayHT's `mulaw` output and language names; Cartesia's `Cartesia-Version` 2025-04-16; SES v2
  `Content.Simple.Headers` for In-Reply-To; GCS interoperability with ListObjectsV2; SignalWire's LaML Media Streams and its
  signature header (Twilio's algorithm with the Signing Key); VoiceStudio's `/v1/audio/voices` shape and whether its
  `/v1/audio/speech` streams (it is asked for WAV and converted). VoiceStudio runs on your machine: expose it over https
  (remote access with `OMNIVOICE_API_KEY`, behind a TLS tunnel), never plain localhost.
- **OmniDimension calling (added 2026-11-23) against the real API.** Connect it in Settings > Telephony (API key + agent id),
  Test Connection, add an OmniDimension number of that account to an employee choosing that connection, place a call, and
  check the call's status, transcript, conversation and customer summary afterwards. Tested only against a fake API
  (`voice.test.ts`). Unconfirmed from the docs: whether `__post_call_actions.webhook` needs `enabled: true` (we send it),
  that `interactions[].time` and `start_time` are UTC, and that `/phone_number/list` returns every number in one page of 150. Recordings (added 2026-12-05): turn on Record calls, then check the call plays in the Phone tab; unconfirmed: the
  audio format, whether `recording_url` needs the API key, and how long OmniDimension takes to prepare it.
- **Phase 14 dashboard in a browser**: the Settings sections, connect/configure/test/rotate/default/disable/delete, the employee
  Providers card, the workflow Providers sheet, the phone-account and WhatsApp-account choices.

- **Phase 13 for real.** Set `AI_CREDENTIALS_KEY` (32+ random characters) in `.env`, restart, add a key in Settings > AI Providers > LLM (e.g.
  OpenAI), on Model routing set the Conversations policy to that model with the platform as fallback, test-chat an employee, and check the reply's
  model and the Usage tab. Then make the key hit a rate limit and see the fallback answer and the failed attempt (since Phase 14 a wrong key fails the turn instead of falling back).
  Unconfirmed from the docs: Gemini's OpenAI-compatible endpoint returning usage in streams (`stream_options.include_usage`);
  older OpenAI models accepting `max_completion_tokens` (we always send it to OpenAI).

- **Phase 12 in a browser and with a real model.** Get an evaluator failing at least 3 times on a live version (Phase 11
  steps; the tone or policy evaluators are the easiest to trip), press "Find improvements" on Improvements, open the
  suggestion, check the evidence and the diff, "Create version and test", wait for both runs, approve, start a 10% rollout,
  change the share, promote, then "Roll back to vN" on the employee's Releases card. Check Compare versions from the Versions
  table. Without Inngest the daily analysis does not run (press the button); with Inngest it runs at 06:00 UTC.

- **Phase 11 in a browser and with a real model.** Open Quality (the eight built-in evaluators appear on first visit), have a
  test chat, press "Evaluate now" on the conversation's Quality card, check the results, then wait 10 minutes after a
  conversation to see the sweep grade it. Make a dataset, add that conversation to it, run it against the live and a draft
  version. Each graded conversation costs four model calls with the default evaluators (correctness, grounding, tone,
  resolution); turn LLM evaluators off on the Evaluators tab to save money.

- **Phase 10 in a browser.** Sign in, open Conversations, test-chat an employee with escalation on ("Can I talk to a
  human?"), take it over from the inbox, reply, ask the Copilot, return it to the AI; check Analytics. The assignee list
  comes from Clerk's organization members (`useOrganization`), which needs Organizations enabled (see below). The
  web chat widget's polling for agent messages is tested through its endpoints only, not in a browser.

- **BullMQ end to end.** With `REDIS_URL` set and `pnpm dev`, upload a document, start a workflow with a Wait step,
  send a test-chat message with a customer, and watch the API log. Production needs a Redis with persistence on and
  `maxmemory-policy noeviction` (DEPLOYMENT.md, step 5); remove `INNGEST_*` from the host once BullMQ runs.

- **WhatsApp against a real provider.** Pick one: Twilio (the voice account's keys; a WhatsApp sender, or the
  sandbox), Telnyx (`TELNYX_PUBLIC_KEY` added; a WhatsApp number on the account) or Meta (`META_WHATSAPP_ACCESS_TOKEN`,
  `META_APP_SECRET`, `META_WHATSAPP_VERIFY_TOKEN`). Then `PUBLIC_URL` (ngrok), the provider's webhook URL from the
  Channels card entered in its console, and the number (Meta: Phone number ID) saved on the card.
  Unconfirmed from the docs: Meta's typing indicator on read receipts; **Telnyx's inbound WhatsApp payload** (its
  docs show it only in part: we read `payload.body` as Meta's message object, falling back to the SMS-style
  `payload.text`/`payload.media`), which Telnyx delivery event names carry WhatsApp statuses, whether its hosted media
  URLs need the API key (we send none), and whether `type: "WHATSAPP"` and `webhook_url` are accepted on sends.
  Twilio: whether inbound webhooks ever carry `MessageStatus` (we tell receipts apart by `?event=status` on our own
  callback URL instead).
- **Resend against the real API.** Needs `RESEND_API_KEY`, `RESEND_FROM` and a verified domain with receiving on
  (MX), a webhook to `PUBLIC_URL/channels/email/resend/webhook` with its secret in `RESEND_WEBHOOK_SECRET`, and the
  employee's address on that domain. Unconfirmed from the docs: the JSON of errors (we read `name` and `message`),
  the fields of delivery events beyond `data.email_id`, the received email's header keys (we look up `in-reply-to`
  case-insensitively), and whether every mail client replies to `Reply-To` with the tag kept (threading falls back to a
  new conversation, with the customer's memory, if not). The JSON hook `POST /hooks/email/:channelId/:token` remains for
  other inbound services.
- **Channels card and message log not tried in a browser**; they typecheck and lint. The widget itself was.

- **The example workflow on a real line** needs the voice keys below, an employee with a phone number, the
  calendar tool and a published version. Start it by POSTing a lead to the webhook URL shown on the trigger
  (`{ name, phone, email, preferredDate, preferredTime }`).

- **Real phone call pending.** The Twilio trial gives no number any more, so Telnyx was added (2026-11-19):
  its pretrial account has one free US number (calls only to and from the verified number, 10 minutes,
  reclaimed after 30 days without upgrading). Fill `TELNYX_API_KEY`, `TELNYX_APP_ID` (a TeXML
  Application), `DEEPGRAM_API_KEY`, `ELEVENLABS_API_KEY` and `VOICE_NUMBER` in `.env`, start
  `ngrok http 4000`, check `try-call --numbers`, then run
  `PUBLIC_URL=<ngrok url> CALL_TO=<verified number> pnpm --filter @workforce/api try-call`.
- **Telnyx is untested against the real API.** Unconfirmed from the docs: the account id lookup
  (`/v2/user_profile`), whether outbound calls return a call id, and the media stream fields. The
  test fakes Telnyx's REST calls.

- **Clerk Organizations was enabled by the owner** (2026-11-19) in the Clerk application ("AI Workforce", development
  instance). Signing in, creating an organization and the inbox's member list have not been tried since.
- **Real signed-in flow untested**: sign-up, creating and switching organizations, and the
  dashboard calling the API with a real session token. Keys are in `.env` and both servers start.
- **Test chat (customer field, tool use line), Knowledge pages and the employee Tools card not exercised in a
  browser**; they typecheck, lint and build.
- **The Anthropic provider's tool calling is untested against the real API** (OpenRouter is the
  configured provider). It follows the SDK docs and typechecks; run `AI_PROVIDER=anthropic LIVE_AI=1 pnpm test` once a key is set.

## Verified so far

- Phase 17, the additions (`developer.test.ts`, 5 more tests). Key settings: addresses and ranges (IPv4, IPv6, IPv4-mapped), a bad
  address 400, a key fenced to another network 403 from 127.0.0.1 and working after an edit (members 403 on edits), expiry at creation
  (30 days, status expiring), 3 requests a minute then 429 `rate_limited` with Retry-After and counting `x-ratelimit-*` headers, rotation
  keeps the limit; the developer audit log (admins only) lists every key and endpoint action and never a secret, other organizations see
  only their own. Writes through the SDK: an employee created (draft, version 1, en-IN, Asia/Kolkata), an invalid time zone 400 on
  `timeZone`, an empty change 400, a version with new instructions keeping the time zone, published (active, v2, release by `api:<key>`),
  a key without employees:write 403; a streamed reply (text, done) and a 404 before the stream; resolve twice; customer memory set (lead
  kept on update, confidence 1), identity `name` reaching the profile and cleared on delete, a card number 400, delete then 404, audited
  as `api:`; a knowledge source, a duplicate 409, a TXT upload processed to ready (fake embedder), an .exe and non-base64 400;
  employee.published (version 2, publish) and customer.updated events. Webhooks: a test event delivered at once and verified, members 403;
  secret rotation with 1 hour sends two signatures and both secrets verify, with 0 only the new one does; an endpoint whose cursor is 3
  hours old gets a call that ended 2 hours ago and not one from 8 days ago, and the cursor moves; the delivery log pages by cursor and
  filters by event. The SDK's generated `types.ts` equals what the contract generates. The Python SDK (real HTTP to the app) lists
  employees, sends and streams a message, gets 403 `permission_denied`, verifies a Node-signed webhook and refuses a changed body.
  The built SDK (`dist/`) type-checks and imports as an installed package.

- Phase 17 (`developer.test.ts`, 5 tests, fake model, fake webhook receiver). Keys: members 403, another organization's workspace
  404, unknown scopes 400; `wfk_<12 hex>_<43>` shown once, only a 64-character hash stored, never listed; no key / a forged secret 401
  (`authentication_failed`), a missing scope 403 (`permission_denied`), `request-id` header; last use and IP recorded; another
  organization's key sees nothing (list empty, get 404, revoke 404); rotation with 1 hour keeps both working, the old one `expiring`
  and linked, not rotated twice (409), stops after its grace ("expired"); rotation with 0 revokes at once; revoke is admin-only and
  idempotent. Endpoints: members 403, private (127.0.0.1) and http addresses 400 with the `url` path, another organization's
  workspace 404, `whsec_` shown once and sealed, never listed. Through the SDK: employees with exactly the contract's fields; a message
  with an Idempotency-Key replayed (same answer, `idempotent-replayed`, one model call); the conversation continues on channel `api`,
  4 messages, the customer normalized (`rahul@example.com`); paging by cursor and `paginate`; 400/404/403 in the public error format;
  analytics with no internal cost fields. Webhooks: started/received/sent events after the endpoint was created, scanning again queues
  nothing, every request verifies with `verifyWebhook` and `webhook-id` = event id; a changed body, a timestamp an hour off and another
  secret are refused; a handoff (explicit request) then a held message, an agent's inbox reply readable through the API, resolve ->
  human.handoff and conversation.completed. Retries: a 500 waits ~1 minute, nothing sent before it is due, then succeeds with the same
  `webhook-id` and two log entries; the last attempt failing gives up; deliveries list by status, other organizations 404 on the log
  and redelivery; redelivery (409 while pending) succeeds. A workflow started through the API (`startedBy: api`, retried
  Idempotency-Key starts nothing) runs to completed with its steps -> workflow.started (as queued) and workflow.completed; a call
  ending -> call.completed with its duration; unsubscribed events and disabled endpoints get nothing; deleting an endpoint deletes its
  deliveries. OpenAPI 3.1 has every route with its operationId and every event under `webhooks`, without a key; unknown /v1 routes 404
  in the public format. Also checked: the server's own webhook timer leaves the test suite's organizations alone (a running
  `pnpm dev` raced the tests before that).

- Phase 16 (`billing.test.ts`, 6 tests, fake Stripe API). Ledger: five AiUsage rows -> five rows with `ai_usage:<id>` ids and
  their source; metering again adds 0; platform LLM cost billed at cost x (1 + markup); own key billed 0; platform STT 120 s priced
  per minute and marked up; telephony attempts billed 0 (the call is); unknown cost unpriced (null) and counted; a 61 s call is 2
  minutes, billed once settled, a call that just ended waits; denied tool calls and regression replays are not usage;
  the usage endpoint's totals and sources, other organizations see nothing, inverted ranges 400. Limits on Free: a second
  employee 402; the 101st conversation refused in the chat stream while an existing conversation continues; the 501st AI
  message refused and nothing saved; the 201st tool call DENIED by the executor; an upload past 50 MB 402; voice minutes
  over 30 refused; the overview's used/limit per key; billing off = no limits. Stripe: members 403 on checkout, the Checkout
  session carries the organization and price, one customer per organization, a plan without a price 503; forged and stale
  signatures 400; checkout completion sets Starter with the subscription's period (and a refused conversation is answered
  again); a plan change moves the subscription's price and Stripe's own event agrees; the renewal draft gets the ledger's
  billed amount once (a redelivered event adds nothing; idempotency key `usage-<charge id>`); invoices mirrored with the
  newest status; the portal (409 without a customer); cancellation returns Free. Report: totals for a range without replays,
  one daily row per UTC day, another organization sees zeros, another organization's workspace 404, inverted or longer than
  366 days 400, signed out 401.

- Phase 15 (`insights.test.ts`, 14 tests; no model). Language: English, Hindi, Hinglish (Roman, and Devanagari with English
  words), Bengali, Tamil, other Latin languages and digits only; switches skip digit-only messages; ties go to the first
  language. Entities in English, Hindi (Devanagari names, Hindi digits, Hindi months, "kal" tomorrow or yesterday by tense,
  "शाम 6 बजे"), Hinglish ("mera naam ... hai", 5 lakh, parso, "shaam 5 baje", "saade 3 baje", agle somvar, GPay, 1.2 crore,
  50k); addresses ending at the PIN code with landmark, PIN codes only with the word; GSTIN, IFSC, UPI id, NEFT; Aadhaar and PAN
  masked everywhere, a +91 number never taken for Aadhaar; landline, toll-free, international. Region from the business's time
  zone or language variant only: a bare 10-digit number gets +91 and an unmarked amount is rupees only then. Conversation
  analysis (Hinglish complaint: negative, order status, with people, "consumer court"; English: positive, pricing, resolved).
  System prompt follows Hinglish/Hindi script, adds Indian conventions only for Indian businesses, never for a +91 caller to a
  US business. Hinglish/Hindi requests for a person; toNumber with lakh/crore. Memory refuses Aadhaar/PAN values and keys, keeps
  postal_code and Devanagari names. Voice: lakh/crore speech, Rs. 999/-, phone digits; Deepgram `multi` for Hinglish, ElevenLabs
  en-IN -> en. API: detail insight for members (entities with message index, +91 from the employee's region), overview counts
  without evaluation replays, 404 for other organizations, 401 signed out.

- Phase 5 memory controls (`customers.test.ts`, 8 tests, no model): extraction keeps a confidence only between 0 and 1. The list
  searches name, email, phone and channel id, case-insensitive; detail carries memory id, confidence, source conversation and each
  conversation's channel and status. Edit: members 403, empty or card-number values 400, the profile follows an identity key,
  confidence becomes 1, one `memory_edit` row naming the key (never the value). Delete: profile field cleared, a second delete 404.
  Clear: facts, profile and summaries gone, conversations kept, counts in the audit row. Export: admins only, attachment header,
  profile + memories + summaries, audited. Another organization's admin gets 404 on all five routes, through their workspace and
  through ours, and nothing changes; a memory id under another customer of the same organization is 404; signed-out 401.

- Phase 14 (`provider-settings.test.ts`, 19 tests; `speech-adapters.test.ts`, 13; `storage-email-adapters.test.ts`, 9; all fakes,
  no real provider). Registry: every supported catalog entry has an adapter and a test, coming-soon entries none, at least two per
  category, live STT only Deepgram and AssemblyAI. Sealing: fresh IV, server secret only, the previous secret while rotating,
  Phase 13's v1 keys open. Redaction of known and unknown secrets. Fallback: each target once (a duplicate is not retried), at most
  3, no fallback on auth or config, one request id; TTS only before audio; live STT moves to the next provider when a stream fails
  before hearing anything, transcribe-only providers never take calls; email only after a rate-limit refusal. Test Connection:
  models listed, an echoed key removed from the error, a missing TeXML app = config invalid, timeouts reported, coming soon
  refused. SSRF: loopback, private, metadata, IPv4-mapped IPv6, http, and a DNS-rebinding host (public at the check, loopback at
  the connection) refused. API: admins only for writes, secrets sealed and never in any response (settings, audit, tests),
  catalog field checks with form paths, unique names, coming soon and unknown providers refused, private/http typed addresses and
  an SMTP localhost refused, 503 without the server secret; Test Connection stored and audited, two simultaneous presses = one
  call, the 11th test in a minute 429, other organizations 404; rotation (hints, rotatedAt, test reset, configure cannot change
  secrets); LLM resolution platform -> default connection -> employee -> workflow, a task policy between overrides and the
  default, disabled connections skipped, overrides must name the organization's own active connections, test chat answered by
  the employee's key with usage naming the employee; a bad key fails the turn instead of falling back; speech resolution
  (default, employee override with its voice, rate-limited override falls back to the default), usage characters; Whisper alone
  cannot answer calls, a live default fills in; metrics per type and provider, isolated; deletion refused while a workflow, a
  policy or a phone number uses a connection, then audited; isolation of connections and overrides; a Twilio connection's
  webhook checked with its own token, its number refused to another organization's validly signed webhook, unknown connections
  404; the Phase 13 migration copies keys with their ids, names, hints, base URLs and models, policies still route to them, and
  v1 keys are sealed again as v2. All Phase 13 tests pass unchanged except that `routing.test.ts` reads the key from
  `ProviderConnection` (the table moved).

- Phase 13 (`routing.test.ts`, 11 tests). Router with fake providers: a failure before any text falls back, both attempts are
  recorded under one request id, `done` names the model that answered; no fallback after text reached the caller or on a
  refusal; at most 3 attempts, a model listed twice tried once; the policy timeout moves on (recorded `timeout`), a cancelling
  caller does not; tools, context, cost (unknown price skipped under a limit) and allowed providers rule models out, and when
  none is left the error lists each reason and one `none` row is recorded; cheapest and fastest orders (unmeasured models get
  one turn), a model that just failed goes last, provider-reported cost wins over the estimate. Keys sealed with AES-256-GCM
  (fresh IV, wrong secret fails). Through the API: keys admin-only, custom providers need a public https base URL (127.0.0.1 and
  http refused), the key never appears in any response, `keyHint`, unique names, a blank key keeps the stored one, the
  provider cannot change, other organizations get 404; 503 without `AI_CREDENTIALS_KEY`. Test chat: platform without a policy;
  with a chat policy the organization's key answers (the provider got the opened key, the reply stores `claude-opus-5-5`); a
  rate-limited key falls back to the platform (reply stores `fake-1`); usage rows (task, attempt, provider, model, credential,
  success, error kind, workspace, cost estimated from Anthropic's prices); the usage summary (calls, failures, fallbacks, cost,
  by model) and its isolation; a key in use cannot be deleted; another organization's key refused in a policy; the default
  policy covers chat; an allowed-providers list nothing matches fails the turn with a clear error.

- Phase 12 (`improvement.test.ts`, 4 tests, fake model): proposals keep only instructions, personality and goals, must
  validate and differ (no change, declines, non-JSON, oversized refused); KPI verdicts (not enough data under 10 a side,
  improved, no clear difference, worse); rollout buckets are stable, about the share, raising the share keeps everyone already
  on the candidate, no customer key means the published version. End to end: three test chats fail the tone grader on v1, the
  analysis (admins only) writes one suggestion with the evidence and quotes and creates no version; the model saw the
  instructions, the counts and the quotes; analysing again adds nothing. Approval refused before tests (409) and for members
  (403). "Test" creates v2 (production stays v1), the 3 failing conversations become suite cases, both runs finish: 3 fixed,
  0 broken. Unapproved v2 cannot be published or rolled out (409). Approve once. Rollout at 50%: one at a time, publishing
  blocked while it runs, customers inside the share get v2 and outside v1 (through the channels' `liveEmployee`), 100% gives
  everyone v2. KPI from production evaluations: improved, sample counts (control includes the baseline before the rollout).
  Promote publishes v2 and logs it; rollback publishes v1 and then has nothing earlier; a rolled-back rollout leaves everyone
  on v1; stages follow (rolling out, released, rolled back). Other organizations get 404 on every route.

- Phase 11 (`quality.test.ts`, 6 tests, fake model): the grade parser (scores rounded, null = skipped, out-of-range and
  non-JSON = error); phrase rules match whole words in any case, regex characters stay literal, forbid and require;
  tool success, reply latency and escalation checks (an ignored request for a person fails, a handoff picked up in time
  passes, one left open past the limit fails, nothing to judge = skipped). Evaluators: 8 defaults created once even on two
  simultaneous first visits, saving adds version 2 and makes it current, the switch, validation paths, members 403 on
  writes, other organizations 404. A test chat is not graded during the turn; "Evaluate now" (admins) queues it, the job
  grades it with links to employee version 1 and model `fake-1`, the policy rule fails quoting "I guarantee", the tone
  grader's finding and score are stored, tool and escalation checks are skipped, score = average of scored results,
  failures counted; each LLM grader saw the rubric, the employee's configuration and the numbered transcript. Failures
  list and dimension filter, the overview (trend days, dimensions, employee and version comparison, top failures),
  evaluator 30-day stats. The sweep skips conversations not quiet long enough, grades once per conversation state (a
  duplicate job does nothing), and again after a new message. The workflow version is found from an AI Employee step's
  output. Datasets: case copied from a conversation, synthetic case, validation, run against v1: one case passes, one
  whose second turn fails is FAILED with the reason, expectations reach the graders, no registry tools offered; replays
  are on the `evaluation` channel and stay out of the inbox, the employee's test chats, the failures list and the sweep;
  delete; isolation.

- Live call transfer (`voice.test.ts`, simulated Twilio stream and signed webhooks): "Can I speak to a person
  please?" on a call to an employee with a transfer number: the handoff line, "I'm connecting you now. Please hold.",
  an INITIATED `CallTransfer` row (with conversation and handoff), then the provider is asked to dial with the result
  URL; the call is not marked ended when our stream closes. Answered (`DialCallStatus=completed`, 240 s): COMPLETED with
  the talk time, conversation human active, handoff accepted, `<Hangup/>`; a retried result changes nothing; the
  status callback ends the call. No answer: the callback line, NO_ANSWER, the conversation still waiting. Forged
  results 403. Provider refuses: FAILED with its error, the callback line, hang-up. Transfers in the call detail and
  the inbox conversation. **Not tried on a real call**: Twilio's modify-call `Twiml` and `<Dial action>` are
  documented; **Telnyx's update-call `Texml` parameter and its `<Dial action>` fields are assumed** from TeXML's
  Twilio compatibility; the caller ID the person sees is the provider's default (the caller's number on inbound calls).

- Phase 10 (`handoff.test.ts`, 10 tests, fake model, fake Meta Graph API, real memory service): "Can I talk to a
  human?" hands off without a model call and lands in the unassigned queue; messages while waiting are saved and not
  answered (`held`); a member (not only admins) takes over and replies; returned to the AI, the model gets the whole
  conversation (the agent's message as the employee's, held messages joined) and a note about the human colleague;
  resolved then written to again: reopened, the AI answers. The transfer tool for low confidence and policy risk (offered
  with registry tools, its guidance in the prompt); a failed tool hands off after the reply explaining it; two failed
  turns in a row hand off; a high-value customer (budget "$80,000" >= 50000) and a "refund" condition hand off once per
  conversation; a workflow handoff only once. Web chat: `held` event, inbound row HELD, the session reports the state,
  the agent's message polled by the widget's endpoint (forged sessions 401), resolved then reopened by the AI. WhatsApp:
  a message to a conversation with people is HELD and nothing is sent; the agent's reply goes out through Meta. Copilot:
  summary, reply, next action, memory facts, stored apart from messages, "use" recorded (`usedInMessageId`, not edited).
  Assignment and the queue, unassign back to the queue, 409 on impossible moves, 400 on unknown actions, other
  organizations 404, phone-call conversations cannot be replied to by text. Analytics: every trigger counted, outcomes,
  take-over and first-reply times, AI and human reply times, per agent, Copilot use.

- Phase 9 (`channels.test.ts`, 9 tests, fake Graph API, fake model, real memory service): a phone-call turn teaches
  name and budget, then a WhatsApp message from the same number (WhatsApp writes it without "+") reaches the same
  customer, the prompt has the facts and the call's summary, the reply goes to Meta and is logged SENT, the message is
  marked read, the next message continues the conversation, a retried webhook is not answered twice; web chat with a
  website-verified phone number (formatted differently) sees the call and WhatsApp summaries; forged identity hashes,
  other websites' origins and forged session tokens are refused. Delivery receipts only move forward, failures carry the
  meaning of Meta's code. Rate limits (130429) are retried, the 24-hour window (131047) is not. Voice notes transcribed,
  documents read, images described, unsupported types answered politely, reactions ignored. Per-channel tool limits (not
  offered, and refused by the executor if called anyway); anonymous visitors are their own customer; identity-required
  channels refuse them; turned-off channels and paused employees do not answer; over 20 messages a minute are not
  answered. Email: answered in test mode, the quoted part of a reply dropped, replies to our email continue the thread.
  Settings: validation, roles (secrets hidden from members), isolation, one WhatsApp number per employee, the log's filters.
- The widget in headless Edge (Clerk not involved): greeting, a streamed reply, the visitor id kept, history after a
  reload, dark mode, desktop and 390 px wide.

- `pnpm typecheck`, `pnpm lint`, dashboard production build: pass.
- 203 API tests on the local Docker Postgres on 2026-11-25 (Phase 17 complete): 199 pass, 0 fail, 4 skipped (need `LIVE_AI=1`).
- 198 API tests on the local Docker Postgres on 2026-11-24 (Phase 17 included): 194 pass, 0 fail, 4 skipped (need `LIVE_AI=1`).
- 193 API tests on the local Docker Postgres on 2026-11-24 (Phases 15 and 16 included): 189 pass, 0 fail, 4 skipped (need `LIVE_AI=1`), in 2 minutes.
- Docker Postgres and Redis run via `pnpm infra:up`; all migrations, including `channels`, are applied there.
- 161 API tests (Phase 14 included; 4 more need `LIVE_AI=1`), all passing on 2026-11-20. Earlier: 120 at the end of Phase 13. Earlier: 109 at the end of Phase 12. Earlier: 105 at the end of Phase 11. Earlier: 98 on 2026-11-19. Earlier: 75 API tests against the Docker Postgres (`pnpm test`; 4 more need `LIVE_AI=1`). Workflows (12, fake model, fake Twilio, fake network,
  the real background runner): the example end to end (webhook trigger, outbound call placed with the templated
  greeting, run waits for the call, the AI condition reads the transcript, the calendar books the lead's time
  through the tool executor with an audit row, the confirmation uses the booking); the no path; graph validation
  (branches, loops, reachability, settings, triggers); publish refusing invalid versions, unknown employees and
  ungranted tools; versions (save appends, runs keep their version) and Wait; a failure then retry from the failed
  step (attempt 2); CRM Update into customer memory and profile; pause holding a due run, resume releasing it; an
  AI Employee step on the workflow channel; Human Handoff waiting for Continue; roles, isolation, webhook token;
  references to missing, self or not-always-earlier steps; delete refused with a run in progress, then stopping it,
  hook URL 404, restore paused, retry of the stopped run, duplicate; crash re-runs (tool reuses its audited
  outcome without booking again, HTTP resends the same Idempotency-Key, Voice Call follows the placed call without
  dialing, an interrupted AI Employee turn fails). Earlier: Voice (9, simulated Twilio over a real
  WebSocket in Twilio's message format, fake STT/TTS/model): a call from greeting to hang-up (audio
  reaches STT, the caller's turn goes through runTurn with the employee's tools and the phone-call
  style, the calendar tool books, the reply is spoken sentence by sentence, transcript, conversation
  on the voice channel linked to the caller as a customer, second turn keeps the history, status
  callback duration); barge-in (clear sent, unsaved turn carried into the next, line marked
  interrupted); error recovery (apology on a failed reply, polite hang-up when STT is lost, forged
  stream tokens refused); silence check-in and hang-up; webhook signatures, unknown numbers,
  unpublished employees, retried webhooks; outbound calls and their status callbacks; roles and
  isolation; Twilio's published signature example; sentence splitting. Tools (11, with a scripted fake model and a
  fake network): "Book me a meeting tomorrow at 3 PM" end to end (tool offered, called, validated,
  executed, result sent back, reply, event stored at 15:00 in the employee's time zone, audit row);
  invalid arguments refused with the reason and corrected by the model; a taken slot reported as a
  conflict; tools not granted are neither offered nor run; unknown tools, stale grants and other
  organizations denied; email test mode; HTTP host allowlist, GET retried and POST not; webhook
  goes only to the admin's URL with one idempotency key across retries; timeouts not retried;
  unexpected errors hidden from the model; the network guard refuses private and non-https
  addresses; time-zone conversion incl. daylight-saving gaps; grant validation, roles, isolation.
  OpenRouter tool calls (1): tools sent, streamed fragments joined, results sent back as tool
  messages, truncated calls refused. Memory (5, with a fake model): validation
  keeps well-formed facts and drops unknown categories, secrets, card numbers, overlong values and
  non-JSON; facts and the summary persist and reach the prompt of a later conversation; a key
  learned again is replaced; a conversation keeps its customer; organization isolation (same
  customer id in two organizations, API 404s, the service refuses a wrong scope); small talk,
  rejected or failed extractions store nothing and the turn still succeeds; no customer means no
  extraction. Knowledge (5, with fake models): all four
  file types processed, search ranks the answering passage first with document and page, the
  runtime gives attached knowledge to the model and stores the reply's sources, bad files fail
  with a reason, reprocess replaces chunks, delete, role checks, organization and workspace isolation. OpenRouter provider (2, against a local
  stand-in server): streaming, usage, error kinds. Conversations (5, with a fake provider):
  streaming, saved messages and usage, history on later turns, latest version used, provider
  failure and timeout save nothing, validation, role checks, isolation. Employees and workspaces (14): CRUD, versioning, validation, role checks (members get 403
  on writes), isolation (other organization or workspace gets 404 on every route), cascade delete.
- `LIVE_AI=1 pnpm test` adds four tests that call the provider configured in `.env` (skipped
  otherwise, since it spends money). They passed against OpenRouter: a plain reply, and the
  pricing example (upload `fixtures/pricing.pdf`, attach it, ask "What is the enterprise plan
  price?"; the reply said $499 per month and cited pricing.pdf page 2), and memory: "My name is Rahul. I am interested in the enterprise plan and my
  budget is around 50,000." stored exactly `name=Rahul, interest=enterprise, budget=50000`, and in a
  new conversation the employee answered "I remember you're Rahul and your budget is around $50,000".
  Tools: "Book me a meeting tomorrow at 3 PM." made the model (OpenRouter chose
  nvidia/nemotron-3-ultra) call `calendar_book_meeting` with tomorrow's date and 15:00; the event was
  stored at 15:00 Asia/Kolkata and the reply confirmed it.
- With real Clerk keys: API returns 401 when signed out; dashboard pages redirect to `/sign-in`;
  the Clerk sign-in form renders.
- 18-step headless-browser walkthrough of the signed-in UI (desktop and mobile) with Clerk stubbed.

## Deliberately not built yet

Working hours (stored, not acted on), analytics beyond handoffs, response times, quality and improvement KPIs, billing. Packages other than `database`, `shared`,
`ai-provider`, `agent-runtime`, `knowledge`, `memory`, `tools`, `stt`, `tts`, `telephony`, `workflows`, `channels` and `providers`, and
all three workers, are empty stubs.

Also skipped, small: scanned PDFs (no OCR; added 2026-12-21, English only), a queue for document processing (it runs inside the
API process), a vector index (search is exact), a relevance floor on retrieved passages, renaming
knowledge sources, voice: per-organization Twilio accounts (one platform account from `.env`),
the employee ending a call itself, transfer to a human, DTMF, voicemail detection on
outbound calls, fixed call lines (greeting aside) in languages other than English, a separate call
worker process (calls run inside the API), a real calendar provider (the calendar is built in), webhook signing, an audit log page (API only), human approval before a tool
runs, availability lookup and cancelling or moving meetings, a page for the customer audit log (rows only), editing a memory's key or category, adding memories by hand, customer list paging (newest 200 matches), relevance ranking of
memories (all of a customer's facts are recalled, newest 50), merging one person's identities across
channels, a queue for memory extraction (it runs in the API process after the reply), embedding providers other than OpenRouter, providers other than OpenRouter and Anthropic, summarizing long conversations (the runtime
sends the last 40 messages), deleting or renaming conversations, workspace rename/delete, hard delete of employees, list pagination (capped
at 200 per workspace), avatar image upload (icons only).

Channels, skipped: outbound WhatsApp templates (needed to write first, or after 24 hours of silence; the error is
logged), sending media from the employee, images and videos seen by the model (described only), email attachments,
per-organization Resend and WhatsApp accounts (one account per provider, from `.env`), a WhatsApp
number picker (the admin types the number or Meta's Phone number ID), read receipts and typing on Twilio and Telnyx,
a provider settings page (credentials stay in `.env`), rotating a web chat identity secret (remove and add the channel),
markdown in the widget (plain text), the widget's look per employee, rate limits per IP on widget sessions,
SMS, Messenger, Instagram, Telegram, merging a customer known by email with the same person known by phone.

Handoff, skipped: real-time push to the inbox and widget (both poll every 4-5 s), notifications other than the escalation email
(none for workflow handoffs or assignments), memory learning from the human part of a conversation (only AI exchanges
are extracted), the employee filter in the inbox UI (the API takes `employeeId`), routing rules or skills for
assignment, SLAs and business hours in response times, editing or deleting a sent agent message, translating the
handoff detection for explicit requests (English phrases in code; the model's transfer tool covers other languages),
inbox paging (newest 100 per view), analytics paging (newest 10,000 handoffs per period).

Workflows, skipped: permanently deleting workflows (delete is soft), cancelling a single run (deleting stops all),
a dependency check when archiving an employee a workflow uses (publishing and the step itself catch it), loops and parallel branches, triggers other
than manual, webhook and schedule (no "customer created" event; schedules came 2026-12-21), automatic per-step retries (retry is manual;
tools keep their own retry policy), Message channels other than email (Resend), SMS,
an external CRM (CRM Update writes our customer memory), notifying anyone about a Human Handoff (it waits on the
Runs tab), webhook signing, run history paging (newest 50), dark mode on the canvas.

Quality, skipped: acting on grades (by design: nothing changes production behaviour), alerts on failures, sampling (every
quiet conversation is graded), grading voice calls from the timed transcript (the conversation's messages are graded),
tools in regression replays (none are offered, so a replay never books or sends), customer memory in replays, comparing
two runs side by side (runs are listed with their scores), deleting evaluators (turn them off), reruns of a FAILED
evaluation other than "Evaluate now", a run that crashed stays RUNNING, evaluator weights (every scored result counts
equally), human labels on results, paging (newest 100 failures, 50 runs, 10,000 evaluations per overview period), the
exact passages a reply was given (graders get the cited pages' current text).

Improvement, skipped: editing a proposed change before its version is created (edit the version afterwards: saving makes a
new one), suggestions written by people (any saved version can be rolled out from the employee page), changes to anything
but instructions, personality and goals (knowledge, tools, channels and escalation are never proposed), automatic rollout
steps or automatic promotion/rollback on the KPI (people decide), more than one candidate per rollout (A/B, not A/B/n),
a regression gate on manual publishes and rollouts of versions not from suggestions (the suite can be run from its dataset
page), the daily analysis without Inngest, KPI paging (newest 10,000 evaluations per side), significance beyond a 95% Welch
test, notifications about new suggestions.

Billing, skipped: plans editable without a deploy (in code), contracts, trials and coupons
(Stripe's portal can apply them, our plan follows the subscription), taxes (GST/VAT; add Stripe Tax or a gateway that does it),
currencies other than USD, usage of a cancelled subscription's last partial period (no renewal invoice to add it to), Stripe
Billing meters (usage is one invoice line per period from our ledger, so another gateway needs no meter setup), stopping a
call already in progress at the voice-minutes limit, limits on workflow runs, memory/Copilot/grader model calls being refused
at the usage cap (they are billed, only customer turns are stopped), corrections to ledger rows (append-only; a refund is
Stripe's), a history of past plan periods (Stripe's invoices are the record), dunning beyond Stripe's own emails.

Developer API, skipped: rate limits shared across API processes (each process counts its own minute), API writes beyond those listed
(deleting employees, editing escalation/working days/tools/channels through the API, deleting documents, editing workflows), events
older than 7 days when first scanned, events for anything not listed, the developer audit log beyond the newest 100 entries, SDKs in
languages other than TypeScript and Python (generate them from `/v1/openapi.json`), publishing either SDK (needs the owner's npm and
PyPI accounts).

Conversation intelligence, skipped: a language model for intent, sentiment or entities (phrase lists and regular expressions,
explainable and free; spellings they do not list are missed), Indian languages other than Hindi beyond script detection (no
Tamil/Telugu/... phrase lists; Marathi and Nepali count as Hindi), number words ("pachaas hazaar"), storing insights (computed
on read; the overview reads the newest 2,000 conversations of the period with their last 100 customer messages), acting on
insights (nothing routes or hands off on sentiment), the agent's and employee's messages (customers' messages only),
month-first dates (day first unless the second number is over 12), Devanagari order-id keywords, fixed call lines in languages
other than English, Hindi and Hinglish.

Provider settings, skipped: Plivo, Vonage, SIP and live Google/Azure recognition (coming soon, listed), AssemblyAI languages other
than English on calls, platform API keys for our own API (the API Keys section says so), webhook signing for our outgoing
webhooks, a KMS (one server secret, rotatable), shared test rate limits across API processes, per-workspace connections and
overrides (organization and employee/workflow only), storage overrides and moving existing files between storages, fallback for
telephony, WhatsApp and storage (by design), built-in prices for speech, calls and email (`costPerUnit` per connection), embeddings
on organizations' connections (the vector column fixes the model), Telnyx voice webhook signatures (the URL token remains),
inbound email on providers other than Resend (the JSON hook remains).

Model routing, skipped: routing embeddings (the 1536-dimension column fixes the model), a "test this key" button (a key is
proven by its first call; failures show on the Usage tab), per-workspace or per-employee policies (organization and task only),
a KMS or key rotation (one server secret), private or http base URLs for custom endpoints (public https only, so no local
Ollama), built-in prices for models other than Anthropic's (entered per key), budgets per period and alerts (only a cost limit
per call), cost known before an OpenRouter call (recorded after), usage paging (newest 100 calls) and export, a shared
latency/cooldown memory across API processes, refusal fallbacks inside a provider (a refusal ends the request).

Platform administration, skipped: impersonation / viewing as a customer (by design, later phase), a read-only support role (one
role), emailing invitations (the link is handed
over), password change or reset other than a 2FA reset (which sets a new password), WebAuthn/passkeys, rate limits per IP on sign-in
(per-account lockout only), editing plans or subscriptions (Stripe's dashboard), cancelling a Stripe subscription on delete (refused
while one is active), stopping a call or workflow run already in progress at suspension, `POST /v1/knowledge/search` for suspended
organizations (refused with the other non-GET API routes), notifying the organization, members beyond the first 100, a shared
suspension cache across API processes.

Not installed: Cloudflare R2, Prettier, Turborepo. Redis (`ioredis`) is optional, used only when `REDIS_URL` is set (`apps/api/src/shared.ts`).


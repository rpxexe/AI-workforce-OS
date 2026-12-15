# Phase F2: Integrations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship PR F2 of Phase F: Cal.com and Calendly calendars, Google Sheets lookup tool and sheet call lists,
Instantly and Zoho Bigin, a web search tool, and copy-paste setups for Zapier, Make, n8n and GoHighLevel.

**Architecture:** Every item plugs into a system that already exists. Calendars: `calendarSync`
(`apps/api/src/calendar-sync.ts`) picks the workspace's one connected calendar (Google, or a new
`ExternalCalendarConnection` for Cal.com / Calendly) behind the existing `CalendarSync` interface. Sheets: one
server-side reader (share link -> CSV -> rows) serves both the `sheets_lookup` tool and the call-list wizard. Zoho Bigin
and Instantly are `crm` providers in the provider registry, so the `crm` destination, `syncCrm` (capture_lead) and
workflows reach them with no new delivery code. Web search is a `search` provider type (Tavily) with a Postgres cache.

**Tech Stack:** Fastify, Prisma 7 (Postgres), node:test, Next.js 16 + shadcn/ui, zod.

**Spec:** `docs/superpowers/specs/2026-12-14-channels-integrations-design.md`, section "Design, PR F2" (read it first).
This plan refines the spec in two places:
- Instantly is a `crm` provider (API key + campaign id), not a new destination type: same reach (post-call `crm`
  destination, capture_lead, workflows), no new secret-sealing path. Owner to confirm.
- Busy-time copies of our own bookings are filtered generically (by `externalEventId`), not per provider.

## Global Constraints

- Branch `feat/integrations` from `feat/channels` (PR #46). One PR at the end.
- Code outside the dashboard runs on Node type stripping: no enums, no parameter properties, relative imports end in `.ts`.
- Every tenant query filters on `organizationId` (and `workspaceId`) from `guards()` in `apps/api/src/auth.ts`.
- After changing `schema.prisma`, run `pnpm db:generate`. Migrations go in `packages/database/prisma/migrations/`,
  one folder per task, named `202612160900NN_<task>`; `prisma migrate dev --create-only` on the local Docker
  Postgres. Never touch Neon.
- Secrets (API keys, tokens, refresh tokens, sheet links) sealed with `sealCredentials` / `openCredentials`
  (`@workforce/providers`), never returned by the API (hints only).
- Every outbound request to a user-given URL goes through `safeFetch` (`packages/tools/src/net.ts`). It uses
  `redirect: "manual"`: follow at most 3 redirects yourself, each through `safeFetch`.
- Dashboard: shadcn/ui from `apps/dashboard/src/components/ui/` only, lucide icons, theme tokens; reuse
  `EmptyState`, `ErrorState`, `LoadingState`, `StatTile`. Read `apps/dashboard/AGENTS.md` first.
- Do not read `.env`; new variables go in `.env.example` with a one-line comment.
- Tests: `pnpm --filter @workforce/api test:file src/<file>.test.ts` (local database); dashboard
  `pnpm --filter @workforce/dashboard test`. All vendor HTTP is faked (pass a `fetch`); no network in tests.
  Before each commit: `pnpm typecheck` and `pnpm lint` pass.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A lookup value typed differently from the sheet** ("+91 98765 43210" vs "9876543210", "ASHA@x.com" vs "asha@x.com") must still match: tested in Task 2.
2. **A sheet not shared as "anyone with the link"** (Google answers 200 with an HTML sign-in page) must give "Share the sheet as 'Anyone with the link can view'", never parse HTML as rows: tested in Task 1.
3. **A revoked Cal.com / Calendly key** must not break booking: busy reads nothing, the booking is still made on our calendar, and the error shows on the Calendar page: tested in Task 4.
4. **A booking copied to Google, then the workspace switched to Cal.com**: reschedule or cancel must not send a Google id to Cal.com (skip with a log line): tested in Task 3.
5. **Tavily down or out of credit** gives the model a short tool error, not a 500, and the failure is not cached: tested in Task 7.

---

### Task 1: Server-side sheet reader and sheet call lists

**Files:**
- Create: `packages/shared/src/csv.ts` (move `parseCsv` here from `apps/dashboard/src/components/calls/sheet-import.ts`; the dashboard file re-exports it so its tests stay)
- Create: `apps/api/src/sheets.ts`
- Modify: `apps/api/src/app.ts` (register the route)
- Modify: `apps/dashboard/src/components/calls/new-call-list.tsx`
- Test: `apps/api/src/sheets.test.ts`

**Interfaces:**
- Produces: `parseCsv(text: string): string[][]` from `@workforce/shared`.
- Produces: `sheetCsvUrl(shareUrl: string): string | null` — `https://docs.google.com/spreadsheets/d/<id>/...` (gid from `#gid=` or `?gid=`, default `0`) -> `https://docs.google.com/spreadsheets/d/<id>/export?format=csv&gid=<gid>`; a published `.../pub?output=csv` link is kept; anything else null.
- Produces: `readSheet(shareUrl: string, http?: typeof fetch): Promise<string[][]>` — throws `SheetError` (exported class, `message` is user-facing). Limits: 2 MB body, 15 s timeout, the call-list wizard's existing row cap. In-memory cache 60 s per CSV URL.
- Produces: `POST /workspaces/:workspaceId/sheets/read` (member) body `{ url }` -> `{ rows: string[][] }`; `SheetError` -> 400.

- [ ] **Step 1: Write failing tests** in `sheets.test.ts` with a faked fetch:
  - `sheetCsvUrl("https://docs.google.com/spreadsheets/d/abc123/edit#gid=42")` === `"https://docs.google.com/spreadsheets/d/abc123/export?format=csv&gid=42"`; `sheetCsvUrl("https://example.com/x.csv")` === null.
  - `readSheet` follows a 307 to `https://doc-0s-xx.googleusercontent.com/...` and returns `[["Name","Phone"],["Asha","9876543210"]]`.
  - A 200 `text/html` answer throws `SheetError` with message `Share the sheet as "Anyone with the link can view"`; a 404 throws `Sheet not found: check the link`.
  - A second `readSheet` of the same URL within 60 s makes no fetch.
  - Route: `POST /workspaces/:ws/sheets/read` with a non-Google URL -> 400; from another organization's workspace -> 404.
- [ ] **Step 2: Run, expect FAIL** (module missing).
- [ ] **Step 3: Implement** `csv.ts`, `sheets.ts`, the route; in `new-call-list.tsx` add a `ToggleGroup` "File / Google Sheet": the sheet mode is an `Input` for the link and a "Read sheet" `Button` that posts to the route and feeds `rows` into the same state `readSheet(file)` fills (column guessing, preview, cost estimate unchanged). No live sync.
- [ ] **Step 4: Run** `sheets.test.ts` and dashboard `sheet-import.test.ts`, expect PASS.
- [ ] **Step 5: Commit** `feat(sheets): read a Google Sheet link as call-list rows`.

### Task 2: `sheets_lookup` tool

**Files:**
- Modify: `packages/shared/src/tool.ts` (`TOOL_NAMES`, `toolConfigSchemas.sheets_lookup`)
- Create: `packages/tools/src/tools/sheets.ts`; register in `packages/tools/src/index.ts`
- Modify: `packages/tools/src/types.ts` (`ToolServices.sheetLookup`)
- Modify: `apps/api/src/tools.ts` (seal the link on PUT)
- Modify: `apps/api/src/sheets.ts` (`lookupRow`), the place that builds `ToolServices` in the API (grep `syncCrm:` in `apps/api/src`)
- Modify: `apps/dashboard/src/components/employees/tool-catalog.ts`, `tool-config.ts`, `employee-tools.tsx`
- Test: `apps/api/src/sheets.test.ts`, `apps/api/src/tools.test.ts` (count 18 -> 19)

**Interfaces:**
- Consumes: `readSheet` (Task 1).
- Produces: config schema `{ column: string (1-100), sheetUrl?: https Google Sheets URL, sheet?: { sealed: string, hint: string } }`, refine: exactly one of `sheetUrl` / `sheet`. Stored form always `{ column, sheet }`.
- Produces: `ToolServices.sheetLookup?(scope, q: { sheet: string /* sealed */, column: string, value: string }): Promise<{ row: Record<string, string> | null }>`.
- Produces: `lookupRow(rows: string[][], column: string, value: string): Record<string, string> | null` in `sheets.ts` — header = row 0; column matched case-insensitively after trim; first matching row; first 20 columns. Match rule: if both values have 7+ digits once non-digits are removed, compare the last 10 digits; else compare trimmed, lower-cased text.
- Tool: name `sheets_lookup`, title "Look up a row in a Google Sheet", input `{ value: string (1-200) }`, output `{ found: boolean, row: Record<string,string> | null }`, permissions `["network:http"]`, timeout 15 s, retry `{ attempts: 2, backoffMs: 500 }`. Model description says which column is searched (from config).

- [ ] **Step 1: Write failing tests:**
  - `lookupRow([["Name","Phone"],["Asha","+91 98765 43210"]], "phone", "9876543210")` -> `{ Name: "Asha", Phone: "+91 98765 43210" }`; `lookupRow(rows, "Email", "ASHA@x.com")` matches `asha@x.com`; unknown column -> null.
  - PUT employee tools with `sheets_lookup { sheetUrl, column: "Phone" }`: GET returns `config.sheet.hint` and no `sheetUrl` anywhere in the JSON; re-PUT of the returned config keeps the same sealed value.
  - Running the tool through the executor with faked fetch returns `{ found: true, row }`.
  - Tool count assertion in `tools.test.ts` becomes 19.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Dashboard: sheet link `Input` (shows the hint when sealed, "Replace link" to type a new one) and column `Input`.
- [ ] **Step 4: Run** `sheets.test.ts`, `tools.test.ts`, `agent-tools.test.ts`, dashboard `employee-tools.test.ts`, expect PASS.
- [ ] **Step 5: Commit** `feat(tools): sheets_lookup reads a row from a Google Sheet`.

### Task 3: Generalise the calendar copy (`googleEventId` -> external ref)

**Files:**
- Modify: `packages/database/prisma/schema.prisma` (`CalendarEvent`); migration `20261216090001_calendar_external_ref`
- Modify: `packages/tools/src/types.ts` (`CalendarSync`), `packages/tools/src/tools/calendar.ts`, `calendar-manage.ts`
- Modify: `apps/api/src/calendar-sync.ts`
- Test: `apps/api/src/calendar-sync.test.ts`

**Interfaces:**
- Produces: `CalendarEvent.externalEventId String?` (renamed column, data kept) and `externalProvider String?` (`"google" | "calcom" | "calendly"`; migration sets `'google'` where the id is not null).
- Produces in `@workforce/tools`: `export type ExternalEventRef = { provider: "google" | "calcom" | "calendly"; id: string }` and
  ```ts
  interface CalendarSync {
    busy(scope, from: Date, to: Date): Promise<{ startsAt: Date; endsAt: Date }[]>;
    push(scope, e: { id; title; notes?; attendee?: string | null; attendeeEmail?: string | null; timezone: string; startsAt; endsAt }): Promise<{ ref: ExternalEventRef; meetingUrl: string | null } | null>;
    /** The ref now holding the booking (a provider that cannot move cancels and books again); null when not moved. */
    move(scope, ref: ExternalEventRef, startsAt: Date, endsAt: Date): Promise<ExternalEventRef | null>;
    cancel(scope, ref: ExternalEventRef): Promise<void>;
  }
  ```
- Produces inside `calendar-sync.ts`: `type CalendarAdapter = { provider: ExternalEventRef["provider"]; busy(from, to): Promise<{ startsAt: Date; endsAt: Date; id?: string }[]>; create(e): Promise<{ id: string; meetingUrl: string | null } | null>; move(id, startsAt, endsAt): Promise<string>; cancel(id): Promise<void> }`. `withCalendar` works on an adapter; Google becomes the first adapter. `busy` drops entries whose `id` equals an `externalEventId` of the workspace's own events. `move`/`cancel` skip (log `info`) when `ref.provider` is not the connected adapter's provider.
- Produces: `GoogleCalendarError` in `apps/api/src/google-calendar.ts` renamed `CalendarError` (exported, one class for every adapter); `withCalendar` shows its message.

- [ ] **Step 1: Update tests first:** existing Google tests read `ev.externalEventId` / `externalProvider === "google"`; new test `move of a google ref while no calendar of that provider is connected sends nothing` (faked fetch records zero calls).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** schema + migration (`ALTER TABLE ... RENAME COLUMN`), `pnpm db:generate`, interface and callers (calendar tools store `ref.provider` / `ref.id`; reschedule stores the returned ref).
- [ ] **Step 4: Run** `calendar-sync.test.ts` and the calendar tool tests (grep `calendar_reschedule` in `apps/api/src/*.test.ts`), expect PASS.
- [ ] **Step 5: Commit** `refactor(calendar): external event ref instead of googleEventId`.

### Task 4: Cal.com and Calendly adapters

**Files:**
- Create: `apps/api/src/cal-com.ts`, `apps/api/src/calendly.ts`
- Test: `apps/api/src/external-calendars.test.ts` (pure, faked fetch)

**Interfaces:**
- Consumes: `CalendarAdapter` (Task 3).
- Produces: `calComCalendar(o: { apiKey: string; eventTypeId: string | null; fetch?: typeof fetch }): CalendarAdapter & { me(): Promise<{ label: string }>; eventTypes(): Promise<{ id: string; name: string }[]> }`.
  Base `https://api.cal.com/v2`, `Authorization: Bearer`, `cal-api-version` header per endpoint (confirm in Cal.com v2 docs). busy: `GET /bookings` (status upcoming, `afterStart`/`beforeEnd`), id = booking `uid`. create: `POST /bookings` `{ start, eventTypeId, attendee: { name, email, timeZone }, metadata: { workforceEventId } }`. move: `POST /bookings/{uid}/reschedule` returns the new uid. cancel: `POST /bookings/{uid}/cancel`.
- Produces: `calendlyCalendar(o: { token: string; userUri: string | null; eventTypeUri: string | null; fetch?: typeof fetch }): CalendarAdapter & { me(): Promise<{ label: string; userUri: string }>; eventTypes(): Promise<{ id: string; name: string }[]> }`.
  Base `https://api.calendly.com`. busy: `GET /user_busy_times` (7-day windows, looped). create: Scheduling API `POST /invitees`; a 403 throws `CalendarError("Your Calendly plan cannot book through the API: busy times only")`. move: cancel then create, returns the new id. cancel: `POST /scheduled_events/{uuid}/cancellation`.
- Both: `create` returns null (no call) when there is no event type or no attendee email. Non-2xx throws `CalendarError` (Task 3) with the vendor's message.

- [ ] **Step 1: Write failing tests** per adapter: busy maps the vendor JSON to `{ startsAt, endsAt, id }`; create sends the body above and returns `{ id, meetingUrl }`; create with no attendee email makes no request and returns null; move returns the new id; 401 throws with the vendor message; Calendly busy over 10 days makes 2 requests; Calendly create 403 throws the plan message.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** from the vendors' current API docs (record the doc URLs in a one-line comment at the top of each file).
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** `feat(calendar): Cal.com and Calendly adapters`.

### Task 5: Connect Cal.com / Calendly per workspace

**Files:**
- Modify: `schema.prisma` (new `ExternalCalendarConnection`); migration `20261216090002_external_calendars`
- Modify: `packages/shared/src/calendar.ts`
- Modify: `apps/api/src/calendar-sync.ts` (adapter choice + routes)
- Create: `apps/dashboard/src/components/calendar/external-calendar.tsx`; Modify: `apps/dashboard/src/app/(app)/calendar/page.tsx`
- Test: `apps/api/src/calendar-sync.test.ts`

**Interfaces:**
- Consumes: Task 3 and Task 4.
- Produces model `ExternalCalendarConnection { id, organizationId, workspaceId @unique, provider ("calcom" | "calendly"), label, encryptedToken (sealed { token }), config Json ({ eventTypeId?, userUri? }), lastError?, lastErrorAt?, createdBy, createdAt, updatedAt }`.
- Produces shared: `externalCalendarConnectSchema = z.object({ provider: z.enum(["calcom", "calendly"]), token: z.string().trim().min(10).max(500) })`, `externalCalendarEventTypeSchema = z.object({ eventTypeId: z.string().min(1) })`, `type ExternalCalendarStatus = { connection: null | { provider; label; eventType: { id: string; name: string } | null; connectedAt: string; lastError: string | null; lastErrorAt: string | null } }`.
- Routes (member reads, admin changes): `GET /workspaces/:ws/calendar/external`, `POST .../calendar/external` (checks the token with `me()`, 400 with the vendor message when refused; 409 `Disconnect Google Calendar first` when Google is connected), `GET .../calendar/external/event-types`, `PATCH .../calendar/external` (event type), `DELETE .../calendar/external`. Google `finish` answers 409 `Disconnect Cal.com or Calendly first` the other way round.
- `calendarSync` picks the Google row, else the external row, else none; its adapter cache is keyed by workspace and sealed token, cleared by `forget`.

- [ ] **Step 1: Write failing tests:** connect Cal.com with faked `me()` -> status shows label and `eventType: null`; PATCH event type -> a booking through the calendar tool creates a Cal.com booking and stores `externalProvider: "calcom"`; connect while Google is connected -> 409; **revoked key**: faked 401 on busy -> availability still returns slots, booking still saved locally, GET status shows `lastError`; another organization's admin gets 404; the token never appears in any response.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Card: provider `ToggleGroup`, token `Input` (type password), Connect `Button`; once connected, event type `Select`, the `Alert` for `lastError`, and the line "Calendly books only on plans with its Scheduling API; otherwise busy times only." Google card and this card show "One calendar per workspace" when the other is connected.
- [ ] **Step 4: Run** `calendar-sync.test.ts`, expect PASS.
- [ ] **Step 5: Commit** `feat(calendar): connect Cal.com or Calendly per workspace`.

### Task 6: Zoho Bigin and Instantly as CRM providers

**Files:**
- Create: `packages/providers/src/crm/zoho-bigin.ts`, `packages/providers/src/crm/instantly.ts`
- Modify: `packages/providers/src/registry.ts` (`CRM`), `packages/providers/src/index.ts`, `packages/shared/src/providers.ts` (catalog), `packages/shared/src/post-call.ts` (label `crm: "CRM"`; comment line 74)
- Test: `packages/providers/src/crm/crm.test.ts` (or the existing HubSpot/Salesforce test file, grep `hubspotCrm(` in `*.test.ts`)

**Interfaces:**
- Consumes: `CrmClient`, `splitName`, `noteText`, `crmJson` (`crm/common.ts`).
- Produces: `zohoBiginCrm(o: { clientId; clientSecret; refreshToken; dataCenter: "com" | "eu" | "in" | "com.au" | "jp" | "ca" | "sa"; fetch? }): CrmClient`. Token: `POST https://accounts.zoho.<dc>/oauth/v2/token` (grant_type refresh_token), cached until 60 s before expiry. API `https://www.zohoapis.<dc>/bigin/v2`: search Contacts by email, else phone; create Contact (`First_Name`, `Last_Name`, `Email`, `Mobile`); note via `Contacts/{id}/Notes` when `noteText` is not empty; `check()` = current user.
- Produces: `instantlyCrm(o: { apiKey; campaignId; fetch? }): CrmClient`. `POST https://api.instantly.ai/api/v2/leads` `{ campaign, email, first_name, last_name, phone, company_name, custom_variables: record.details }`; no email -> `ProviderError("invalid", "Instantly needs the lead's email: add an email variable to the call analysis")`; returns `{ id, created: true }`; `check()` = get the campaign.
- Catalog entries: `zoho_bigin` (credential fields clientId, clientSecret, refreshToken; config field dataCenter select; notes say Self Client steps and "Not yet tried against the real API"); `instantly` (credential apiKey; config campaignId text).

- [ ] **Step 1: Write failing tests** (faked fetch): Zoho existing contact found by email -> no create, note posted, `{ created: false }`; not found -> create; token fetched once for two calls; `dataCenter: "in"` hits `accounts.zoho.in` and `www.zohoapis.in`. Instantly body as above; no email -> `ProviderError` kind `invalid`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** and register.
- [ ] **Step 4: Run** the CRM tests and `apps/api/src/providers*.test.ts`, expect PASS.
- [ ] **Step 5: Commit** `feat(crm): Zoho Bigin and Instantly`.

### Task 7: `web_search` tool with a 24 h cache

**Files:**
- Modify: `packages/shared/src/providers.ts` (`PROVIDER_TYPES` + `search`; catalog `tavily`)
- Modify: `schema.prisma` (new `WebSearchCache`); migration `20261216090003_web_search_cache`
- Create: `apps/api/src/web-search.ts`; wire into the API's `ToolServices`
- Modify: `packages/shared/src/tool.ts`, `packages/tools/src/types.ts` (`ToolServices.webSearch`); Create `packages/tools/src/tools/web-search.ts`; register
- Modify: dashboard `tool-catalog.ts` (the tool's card says it needs a Tavily key under Settings > Providers)
- Test: `apps/api/src/web-search.test.ts`, `tools.test.ts` (count 19 -> 20)

**Interfaces:**
- Produces model `WebSearchCache { id, organizationId, queryHash, results Json, createdAt; @@unique([organizationId, queryHash]) }`.
- Produces: `normalizeQuery(q: string): string` (trim, lower case, collapse whitespace); `webSearch(deps: { apiKeyFor(orgId): Promise<string | null>; fetch?: typeof fetch }): (scope, query) => Promise<{ title: string; url: string; snippet: string }[]>`. Key: the organization's own enabled `search` connection only (owner, 2026-12-15: no platform key, so the platform pays nothing); none -> tool error `Add a Tavily API key in Settings > Providers to use web search`. Cache hit = row younger than 24 h; on miss `POST https://api.tavily.com/search` `{ query, max_results: 5 }`, snippet = `content` cut to 300 chars, upsert the row and delete the organization's rows older than 24 h. Errors are not cached.
- Produces `ToolServices.webSearch?(scope, query: string): Promise<{ title; url; snippet }[]>`.
- Tool: `web_search`, input `{ query: string (2-200) }`, output `{ results: { title; url; snippet }[] }`, config `{}`, permissions `["network:http"]`, timeout 10 s, retry `{ attempts: 2, backoffMs: 500 }`. Off until granted, like every tool.

- [ ] **Step 1: Write failing tests:** "Pune  Weather" then "pune weather" -> one Tavily request; a 25 h old row -> a new request; the organization's connection key is sent (check the `authorization` header); an organization with no `search` connection gets the "Add a Tavily API key" error and no request is made; Tavily 500 -> tool error `Web search did not answer: try again`, no cache row written; two organizations searching the same text get separate rows.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `web-search.test.ts`, `tools.test.ts`, expect PASS.
- [ ] **Step 5: Commit** `feat(tools): web_search through Tavily with a 24 h cache`.

### Task 8: "Connect apps" setups (Zapier, Make, n8n, GoHighLevel) and Genesys placeholder

**Files:**
- Create: `apps/dashboard/src/components/developer/connect-apps.tsx`
- Create: `apps/dashboard/public/templates/n8n-call-completed.json`, `apps/dashboard/public/templates/make-call-completed.json`
- Modify: the Settings page tab that renders `developer-api.tsx` (`apps/dashboard/src/app/(app)/settings/page.tsx`)

**Interfaces:**
- Consumes: the existing signed webhook destination (`webhook-id`, `webhook-timestamp`, `webhook-signature` headers, `signWebhook` in `apps/api/src/public/webhooks.ts`) and `/v1` API keys. No API change.

- [ ] **Step 1:** One `Card` per tool (Zapier, Make, n8n, GoHighLevel) in an `Accordion`: receive `call.completed` (create a webhook destination on the employee, paste the URL from the tool), verify the signature (a short Node snippet using the three headers above, the same algorithm as `signWebhook`), act through `/v1` with an API key (one example: start an outbound call). n8n and Make link their JSON file for download; Zapier and GHL are numbered steps. A Genesys `Card` with a "Coming soon" `Badge`.
- [ ] **Step 2:** The n8n JSON imports as a valid workflow shape (Webhook node -> Code node that checks the signature -> no-op), the Make blueprint likewise (Custom webhook -> Set variable). A dashboard test parses both files and checks the node types are present.
- [ ] **Step 3: Run** dashboard tests, expect PASS.
- [ ] **Step 4: Commit** `feat(developer): copy-paste setups for Zapier, Make, n8n and GoHighLevel`.

### Task 9: Verify, document, open the PR

**Files:**
- Modify: `docs/STATUS.md` (Phase F2 row: built, tested, untested live: every vendor API above), `docs/ARCHITECTURE.md` (calendar adapters and the one-calendar rule, sheet reader, search provider type, CRM list), `docs/DECISIONS.md` (Instantly as a CRM provider; generic busy filter; Postgres search cache; Calendly move = cancel + rebook; sheet links sealed in tool config)

- [ ] **Step 1:** Local Docker Postgres up; `pnpm --filter @workforce/database exec prisma migrate deploy` applies the three migrations.
- [ ] **Step 2:** `pnpm typecheck`, `pnpm lint`, `pnpm test`, dashboard tests: all green (paste the summary lines in the PR).
- [ ] **Step 3:** Update the three docs; commit `docs: Phase F2 integrations`.
- [ ] **Step 4:** Push `feat/integrations`, open the PR against `main` (based on PR #46; say so in the body), listing the owner checks: Instantly as CRM provider, Calendly busy-only fallback, Tavily, sheet share links, Zoho Self Client.

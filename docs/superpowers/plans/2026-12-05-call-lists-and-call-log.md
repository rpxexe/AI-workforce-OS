# Call lists, Calls page and call view Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upload a lead sheet and have an employee call every row (skipping numbers already answered), see every call
on a new Calls page, and use one redesigned call view there and in the employee's Phone tab.

**Architecture:** Lists and rows are saved (`CallList`, `CallListEntry`); a one-minute sweep next to `callback-sweep`
claims rows and dials them through the existing `placeCall` with the row's details as call context. The calls API gains
keyset paging and filters; the dashboard gets `/calls` (Calls and Call lists tabs) and a shared call view.

**Tech Stack:** Fastify + Prisma 7 (Node type stripping), zod in `@workforce/shared`, Next.js 16 + shadcn/ui,
`read-excel-file` (browser) for `.xlsx`.

**Spec:** `docs/superpowers/specs/2026-12-05-call-lists-and-call-log-design.md`

## Global Constraints

- Every tenant query filters on `organizationId` + `workspaceId` from `inWorkspace(admin|member(req), workspaceId)`; never from the body.
- API/packages: no TS enums, no parameter properties, relative imports end in `.ts`. Status columns are `String` with zod unions in shared.
- After `schema.prisma` changes: write the migration SQL by hand under `packages/database/prisma/migrations/<ts>_<name>/`, apply with `npx prisma migrate deploy` in `packages/database`, then `pnpm db:generate`.
- Dashboard: read `apps/dashboard/AGENTS.md` first; shadcn components from `components/ui/` only, lucide icons, theme tokens (`success`, `warning`, `destructive`, `muted`); reuse `EmptyState`, `ErrorState`, `LoadingState`, `StatTile`, `PageHeader`, `TablePager`/`useCursorPaged`.
- Max 5,000 rows per list; `maxConcurrent` 1–5 (default 1); `skipCalledWithinDays` default 30, `null` = do not skip.
- "Called before" = a `Call` in the workspace with `status = "COMPLETED"` and `durationSec > 0`, where the number is `to` (OUTBOUND) or `from` (INBOUND), `createdAt` within the window, not placed by the same list.
- Entry outcome: call `COMPLETED` + `durationSec > 0` → `REACHED`; `NO_ANSWER | BUSY | CANCELED`, or `COMPLETED` with no talk → `NOT_REACHED`; `FAILED` → `FAILED` (call's `error`); no end status 45 min after `placedAt` → `NOT_REACHED` with error `"No result from the provider"`.
- Concurrency cap counts `CALLING` entries across **all RUNNING lists with the same calling number** (`CallList.phoneNumberId`, resolved at start).
- Idempotency key for a row's call: `calllist:<entryId>:<attempts>`.
- Upload step copy (exact): "Cold calling is regulated (India: TRAI DND/NCPR; US: TCPA). Only call people you are allowed to call."
- OmniDimension note next to the employee picker (exact): "OmniDimension agents get the lead as {{customer_name}}, {{location}} and {{budget}}: use them in the agent's prompt in OmniDimension."
- API tests need the local Docker Postgres (`docker compose up -d`). Run API tests with `pnpm --filter @workforce/api test --test-name-pattern="<pattern>"` (the env file is loaded by the script; never pass it by name). Dashboard: `pnpm --filter @workforce/dashboard test`.

## Review Focus

1. Phone cells typed as numbers in Excel (`919876543210` as a number, `9.19876543210E+11`, or with a leading `0`): expect they normalize to `+919876543210`, not invalid. → test in Task 1 (`normalizePhone`).
2. A list started outside working hours: expect it stays RUNNING, dials nothing, and the detail shows "Waiting for working hours". → test in Task 5.
3. Two sweeps at once (two API instances): expect each row dialed once. → test in Task 5.
4. The employee is unpublished or its number removed mid-run: expect the list pauses with the reason, rows stay PENDING. → test in Task 5.
5. A CSV with quoted commas (`"Andheri, Mumbai"`), blank lines and a UTF-8 BOM: expect correct columns and no empty rows. → test in Task 8 (`parseCsv`).

---

### Task 1: Shared contract — call list types, phone normalization, working hours

**Files:**
- Create: `packages/shared/src/call-list.ts` (export from `packages/shared/src/index.ts`)
- Modify: `packages/shared/src/employee.ts` (add `isWithinWorkingHours`)
- Modify: `packages/shared/src/voice.ts` (`CallSummary`, `CallDetail`, `CallPage`, `listCallsQuery`)
- Test: `apps/api/src/shared.test.ts`

**Interfaces — Produces:**
- `CALL_LIST_STATUSES = ["DRAFT","RUNNING","PAUSED","COMPLETED","CANCELED"] as const`, `type CallListStatus`
- `CALL_ENTRY_STATUSES = ["PENDING","SKIPPED","CALLING","REACHED","NOT_REACHED","FAILED"] as const`, `type CallEntryStatus`
- `type SkipReason = "called_before" | "duplicate" | "invalid_number"`
- `normalizePhone(raw: string | number, defaultCountryCode: string): string | null` — strips spaces, `-`, `.`, `(`, `)`; expands scientific notation; `00` prefix → `+`; leading single `0` dropped then country code added; 10 digits → `defaultCountryCode + digits`; result must match shared `e164` else `null`.
- `callListRowSchema = z.object({ row: z.number().int().min(1), phone: z.string().max(40), name, location, budget: z.string().trim().max(200).optional() })`
- `createCallListSchema = z.object({ name: z.string().trim().min(1).max(120), employeeId: z.string().min(1), phoneNumberId: z.string().optional(), defaultCountryCode: z.string().regex(/^\+[1-9]\d{0,3}$/).default("+91"), maxConcurrent: z.number().int().min(1).max(5).default(1), skipCalledWithinDays: z.number().int().min(1).max(365).nullable().default(30), rows: z.array(callListRowSchema).min(1).max(5000) })`
- `previewCallListSchema = z.object({ phones: z.array(z.string()).max(5000), skipCalledWithinDays: z.number().int().min(1).max(365).default(30) })`; response `CallListPreview = { phone: string; lastCall: { id: string; createdAt: string; status: CallStatus } | null }[]`
- `type CallListSummary = { id, name, employeeId, employeeName, phoneNumberId: string | null, status: CallListStatus, pauseReason: string | null, maxConcurrent, skipCalledWithinDays: number | null, counts: Record<CallEntryStatus, number>, total: number, createdAt, startedAt: string | null, completedAt: string | null }`
- `type CallListEntryInfo = { id, row, phone, name, location, budget: string | null, status: CallEntryStatus, skipReason: SkipReason | null, previousCall: { id: string; createdAt: string } | null, callId: string | null, error: string | null, attempts: number }`
- `type CallListDetail = CallListSummary & { waitingForHours: boolean; entries: CallListEntryInfo[] }`
- `isWithinWorkingHours(hours: WorkingHours, now: Date): boolean` — weekday and `HH:MM` in `hours.timezone`; day `enabled` and `start <= now < end`.
- `CallSummary` gains `employeeName: string`, `customerName: string | null`, `callListId: string | null`; `CallDetail` gains `summary: string | null`.
- `listCallsQuery = z.object({ employeeId, direction: z.enum(["INBOUND","OUTBOUND"]), status: z.enum(CallStatus values), from: z.coerce.date(), to: z.coerce.date(), q: z.string().trim().max(40), callListId }).partial()` merged with the existing `pagingQuery` from `apps/api/src/cursor.ts` (API side); `type CallPage = { data: CallSummary[]; nextCursor: string | null; prevCursor: string | null }`.

- [ ] **Step 1: Write failing tests** in `apps/api/src/shared.test.ts`:

```ts
test("normalizePhone turns sheet cells into E.164", () => {
  assert.equal(normalizePhone("98765 43210", "+91"), "+919876543210");
  assert.equal(normalizePhone(919876543210, "+91"), "+919876543210");
  assert.equal(normalizePhone("9.19876543210E+11", "+91"), "+919876543210");
  assert.equal(normalizePhone("09876543210", "+91"), "+919876543210");
  assert.equal(normalizePhone("0091 98765-43210", "+91"), "+919876543210");
  assert.equal(normalizePhone("+1 (415) 555-0100", "+91"), "+14155550100");
  assert.equal(normalizePhone("12345", "+91"), null);
  assert.equal(normalizePhone("call me", "+91"), null);
});
test("isWithinWorkingHours reads the employee's time zone", () => {
  const hours = { timezone: "Asia/Kolkata", days: DAYS.map((day) => ({ day, enabled: day !== "sun", start: "09:00", end: "18:00" })) };
  assert.equal(isWithinWorkingHours(hours, new Date("2026-12-07T04:00:00Z")), true);  // Mon 09:30 IST
  assert.equal(isWithinWorkingHours(hours, new Date("2026-12-07T12:30:00Z")), false); // Mon 18:00 IST
  assert.equal(isWithinWorkingHours(hours, new Date("2026-12-06T05:00:00Z")), false); // Sunday
});
```
(Use the `DAYS` constant `employee.ts` already defines; export it if it is not.)

- [ ] **Step 2: Run** `pnpm --filter @workforce/api test --test-name-pattern="normalizePhone|isWithinWorkingHours"` — Expected: FAIL (not exported).
- [ ] **Step 3: Implement** the Produces list above.
- [ ] **Step 4: Run** the same command — Expected: PASS. Then `pnpm typecheck` — Expected: errors only where `CallSummary` consumers lack the new fields (fixed in Task 3/6; if the typecheck must stay green per commit, give `toSummary` placeholder values here and replace them in Task 3).
- [ ] **Step 5: Commit** `feat(shared): call list contract, phone normalization, working hours check`

### Task 2: Database — CallList, CallListEntry, Call.context

**Files:**
- Modify: `packages/database/prisma/schema.prisma`
- Create: `packages/database/prisma/migrations/20261205140000_call_lists/migration.sql`

**Interfaces — Produces (Prisma):**
- `CallList { id, organizationId, workspaceId, employeeId (→ AiEmployee, cascade), phoneNumberId String?, name, status String @default("DRAFT"), pauseReason String?, maxConcurrent Int @default(1), skipCalledWithinDays Int? @default(30), defaultCountryCode String @default("+91"), createdBy String?, createdAt, startedAt?, completedAt?, entries CallListEntry[] }`, `@@index([organizationId, workspaceId, createdAt])`, `@@index([status])`
- `CallListEntry { id, callListId (→ CallList, cascade), organizationId, workspaceId, row Int, phone String, name?, location?, budget?, status String @default("PENDING"), skipReason String?, previousCallId String?, callId String? @unique (→ Call, SetNull), error String?, attempts Int @default(0), claimedAt DateTime?, placedAt DateTime? }`, `@@unique([callListId, row])`, `@@index([callListId, status])`
- `Call.context Json?`; `Call.callListEntry CallListEntry?` (back-relation)

- [ ] **Step 1:** Edit the schema; write the migration SQL (CREATE TABLEs, FKs, indexes, `ALTER TABLE "Call" ADD COLUMN "context" JSONB`).
- [ ] **Step 2:** `cd packages/database && npx prisma migrate deploy` — Expected: "All migrations have been successfully applied". Then `npx prisma migrate dev --create-only --name check` must report no changes (delete any folder it creates); if it reports drift, fix the SQL.
- [ ] **Step 3:** `pnpm db:generate && pnpm typecheck` — Expected: no new errors from the database package.
- [ ] **Step 4: Commit** `feat(database): call lists and call context`

### Task 3: Calls API — paging, filters, names, summary; context in placeCall

**Files:**
- Modify: `apps/api/src/voice/routes.ts` (`placeCall`, `toSummary`, `GET /workspaces/:workspaceId/calls`, `GET .../calls/:callId`)
- Test: `apps/api/src/voice.test.ts`

**Interfaces:**
- Consumes: Task 1 types, Task 2 `Call.context`, `CallListEntry.callId`.
- Produces: `placeCall(scope, employeeId, body: PlaceCall & { context?: Record<string, string> })` — stores `context` on the Call; delegated: `context: { employee_name, greeting, ...body.context }`; non-delegated: when `context.customer_name|location|budget` exist, write memory facts on the identified customer before dialing with `factWrites(customerId, facts, null)` (`name` → category `identity`, key `name`; `location`, `budget` → category `lead`), so the runtime recalls them. `GET /calls` returns `CallPage`, ordered `createdAt desc`, keyset via `keysetQuery(paging, pagingContext(workspaceId, employeeId, direction, status, from?.toISOString(), to?.toISOString(), q, callListId), "date", "createdAt")`; `q` matches `to` or `from` contains digits of `q`.

- [ ] **Step 1: Write failing tests** in `voice.test.ts`:
  - `test("calls list pages with a cursor and filters by employee, direction, status and number")`: seed 3 calls; `GET /calls?limit=2` → 2 rows + `nextCursor`; following it → 1 row; `?direction=INBOUND`, `?status=COMPLETED`, `?q=55501` each return only matching rows; each row has `employeeName` "Ava".
  - Extend the OmniDimension test: place via `voice.placeCall` (exported from `voiceRoutes`) with `context: { customer_name: "Rishabh", location: "Mumbai", budget: "2 Cr" }` and assert `dispatch.call_context` deep-includes those keys plus `employee_name`; `GET /calls/:id` returns `summary: "Wants a demo on Friday."`.
  - `test("lead details reach our own runtime as customer memory")`: place a Twilio-fake call with the context; assert `customerMemory` rows `name=Rishabh` (identity), `location=Mumbai`, `budget=2 Cr` (lead) on the call's `customerId`.
- [ ] **Step 2: Run** `pnpm --filter @workforce/api test --test-name-pattern="calls list|OmniDimension|lead details"` — Expected: FAIL.
- [ ] **Step 3: Implement.** `customerName` from `customer.profile.name` (include `customer: { select: { profile: { select: { name: true } } } }` — check the relation name on `Call`; if `Call` has no customer relation, look profiles up by `customerId` in one query). `summary` from `CustomerConversation.summary` via `conversationId`.
- [ ] **Step 4: Run** — Expected: PASS; also the full `voice.test.ts` pattern `"."` scoped to that file's names still passes.
- [ ] **Step 5: Commit** `feat(api): call paging and filters, lead context on calls`

### Task 4: Call lists API

**Files:**
- Create: `apps/api/src/call-lists.ts` (`callListRoutes(app, authenticate)` registered in `apps/api/src/app.ts` beside the other route modules)
- Test: `apps/api/src/call-lists.test.ts`

**Interfaces:**
- Consumes: Task 1 schemas/types, Task 2 models.
- Produces:
  - `answeredCallsTo(scope: Tenant, phones: string[], days: number, excludeListId?: string): Promise<Map<string, { id: string; createdAt: Date; status: string }>>` — newest qualifying call per number (rule in Global Constraints); exported for Task 5.
  - Routes (admin unless noted): `POST /workspaces/:ws/call-lists/preview`, `POST /workspaces/:ws/call-lists` (→ 201 `CallListDetail`, status DRAFT), `GET /workspaces/:ws/call-lists` (member, `CallListSummary[]`, newest first, max 100), `GET .../call-lists/:id` (member, `CallListDetail`, entries by `row`), `POST .../:id/start` (DRAFT|PAUSED → RUNNING; resolves `phoneNumberId` to the employee's first number if empty; 409 "Publish this employee…" / "Give this employee a phone number…" as `placeCall` words them; sets `startedAt` once, clears `pauseReason`), `POST .../:id/pause` (RUNNING → PAUSED), `POST .../:id/cancel` (→ CANCELED; rows keep their status; a canceled list never runs again), `POST .../:id/retry` (NOT_REACHED|FAILED → PENDING, error null; list COMPLETED → RUNNING), `DELETE .../:id` (409 when RUNNING; 204).
  - Create: normalize each row with `normalizePhone(row.phone, defaultCountryCode)`; invalid → SKIPPED `invalid_number` (phone kept as typed); second+ occurrence → SKIPPED `duplicate`; when `skipCalledWithinDays` set, `answeredCallsTo` hit → SKIPPED `called_before` with `previousCallId`. `employeeId` and `phoneNumberId` must belong to the workspace (404 otherwise).

- [ ] **Step 1: Write failing tests** (`call-lists.test.ts`, same setup helpers as `voice.test.ts`: build app with fake telephony, two orgs):
  - `"creating a list skips invalid numbers, duplicates and numbers answered in the last 30 days"`: seed one COMPLETED call `to +919876543210` with `durationSec 60` 3 days ago, one NO_ANSWER call to `+919876543211`, one INBOUND COMPLETED call `from +919876543212`; create rows for those three, `"98765 43210"` again, `"abc"`, `+919876543213` → statuses `[SKIPPED called_before, PENDING, SKIPPED called_before, SKIPPED duplicate, SKIPPED invalid_number, PENDING]`; with `skipCalledWithinDays: null` the first is PENDING.
  - `"preview reports the last answered call per number"`.
  - `"lists are tenant-scoped"`: org B GET/DELETE org A's list → 404; members cannot create (403).
  - `"start refuses an unpublished employee and pause/retry/delete follow the status rules"`.
- [ ] **Step 2: Run** `pnpm --filter @workforce/api test --test-name-pattern="list"` — Expected: FAIL.
- [ ] **Step 3: Implement** `call-lists.ts`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): call lists`

### Task 5: Call list sweep

**Files:**
- Create: `apps/api/src/call-list-sweep.ts`
- Modify: `apps/api/src/app.ts` (schedule `{ id: "call-list-sweep", cron: "* * * * *" }` beside `callback-sweep`, and the in-process 60 s timer beside `placeCallbacks`)
- Test: `apps/api/src/call-lists.test.ts`

**Interfaces:**
- Consumes: `voice.placeCall` (Task 3 signature), `answeredCallsTo` (Task 4), `isWithinWorkingHours` (Task 1).
- Produces: `runCallLists(place: PlaceFn, log: Logger, now = new Date()): Promise<{ placed: number }>` where `PlaceFn = (scope: Tenant & { createdBy: null; idempotencyKey: string }, employeeId: string, body: { to: string; phoneNumberId?: string; context: Record<string, string> }) => Promise<{ id: string }>`.
- Algorithm per RUNNING list, in this order:
  1. Settle `CALLING` entries with a `callId` whose call ended (outcome rule) or is 45 min past `placedAt`.
  2. Stale claims: `CALLING`, `callId` null, `claimedAt` older than 10 min → `FAILED` "Stopped while dialing".
  3. Load the published version's `workingHours`; outside → skip the list (no dial).
  4. Free = `maxConcurrent` − CALLING across RUNNING lists with the same `phoneNumberId`; take that many PENDING by `row`.
  5. Per entry: re-check `answeredCallsTo([phone], days, list.id)` when `skipCalledWithinDays` set → SKIPPED `called_before`; else claim (`updateMany where id, status PENDING` → `CALLING`, `claimedAt`, `attempts+1`; count 0 → skip), `place(...)` with key `calllist:<id>:<attempts>`, context `{ customer_name, location, budget }` (omit empty), then set `callId`, `placedAt`.
  6. On error: `HttpError` 402, or 409 / 400 → set entry back to PENDING (`attempts-1`), list PAUSED with `pauseReason` = the message, stop this list; other errors → entry FAILED with the message.
  7. No PENDING and no CALLING → COMPLETED, `completedAt`.
- `waitingForHours` in `GET .../call-lists/:id` uses the same `isWithinWorkingHours` check (wire in Task 4's route here).

- [ ] **Step 1: Write failing tests** (drive `runCallLists` directly with a fake `place` that records calls and creates `Call` rows, and a fixed `now` inside working hours unless stated):
  - `"sweep dials up to maxConcurrent per calling number across lists"`: two RUNNING lists on one number, `maxConcurrent 1` and `2` → first sweep places 2 total, never more than the list's own cap.
  - `"two sweeps at once dial each row once"`: `Promise.all([runCallLists(...), runCallLists(...)])` → each entry's `place` called once.
  - `"outcomes: answered → REACHED, no answer/busy/short completed → NOT_REACHED, failed → FAILED, silent 45 min → NOT_REACHED"`.
  - `"retry re-dials NOT_REACHED and FAILED rows without skipping them as called before"`: a row whose own earlier call was COMPLETED 0 s, retried → dialed with key `…:2`.
  - `"outside working hours nothing is dialed and the detail says so"`: `now` on Sunday → `placed 0`, GET detail `waitingForHours: true`.
  - `"a plan limit or an unpublished employee pauses the list with the reason; rows stay PENDING"`.
  - `"the list completes when every row is settled"`.
  - `"context reaches place: customer_name, location, budget"`.
- [ ] **Step 2: Run** `pnpm --filter @workforce/api test --test-name-pattern="sweep|outcomes|retry re-dials|working hours nothing|pauses the list|completes when|context reaches"` — Expected: FAIL.
- [ ] **Step 3: Implement** `call-list-sweep.ts` and wire it in `app.ts` (never in test apps: follow how `callback-sweep` is excluded).
- [ ] **Step 4: Run** the same command, then the whole `call-lists.test.ts` and `voice.test.ts` patterns — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): call list sweep`

### Task 6: Shared call view and the Phone tab redesign

**Files:**
- Create: `apps/dashboard/src/components/calls/recording.tsx` (move `Recording` out of `employee-phone.tsx`, unchanged)
- Create: `apps/dashboard/src/components/calls/call-meta.tsx` — `CallStatusBadge({ status })`, `callTone(status): "success" | "warning" | "destructive" | "muted"`, `formatDuration(sec: number | null): string`, `CallRow({ call, onOpen, showEmployee })`
- Create: `apps/dashboard/src/components/calls/call-view.tsx` — `CallView({ callId, onDeleted? })` (fetches `CallDetail`; header, recording + admin delete, summary card, transcript as conversation, "Open conversation" link) and `CallSheet({ callId, onOpenChange })` (shadcn `Sheet`, wide)
- Modify: `apps/dashboard/src/components/employees/employee-phone.tsx` (Recent calls → newest 10 `CallRow`s from `GET /calls?employeeId=…&limit=10`, opening `CallSheet`; "See all calls" → `/calls?employeeId=…`; reads `CallPage.data`)
- Test: `apps/dashboard/src/components/calls/call-meta.test.ts`

**Interfaces — Produces:** the components above; `callTone` mapping: COMPLETED → success; NO_ANSWER, BUSY, CANCELED → warning; FAILED → destructive; QUEUED, RINGING, IN_PROGRESS → muted.

- [ ] **Step 1: Write failing test** `call-meta.test.ts`: `callTone` for each status as above; `formatDuration(143) === "2:23"`, `formatDuration(null) === "—"`, `formatDuration(3725) === "1:02:05"`.
- [ ] **Step 2: Run** `pnpm --filter @workforce/dashboard test` — Expected: FAIL.
- [ ] **Step 3: Implement.** Transcript: customer turns left on `bg-muted`, employee turns right on `bg-primary/10`, small timestamp under each, "(interrupted)" as muted text; long transcripts scroll inside a `ScrollArea`. Header line: direction icon, number, customer name (or "Unknown caller"), `CallStatusBadge`, duration, employee name, relative time, list name link when `callListId`.
- [ ] **Step 4: Run** `pnpm --filter @workforce/dashboard test && pnpm typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(dashboard): shared call view; Phone tab recent calls redesign`

### Task 7: Calls page

**Files:**
- Create: `apps/dashboard/src/app/(app)/calls/page.tsx` (client page; `Tabs` "Calls" | "Call lists" from `?tab=`, Call lists content from Task 8)
- Create: `apps/dashboard/src/components/calls/calls-table.tsx` — filters (employee `Select`, direction `ToggleGroup` All/Incoming/Outgoing, status `Select`, date range `Popover`+`Calendar`, number `InputGroup` search), `Table` of `CallRow`s, `TablePager` with `useCursorPaged`; `?employeeId=` and `?call=<id>` read from and written to the URL; row click opens `CallSheet`.
- Modify: `apps/dashboard/src/components/app-shell.tsx` (`{ href: "/calls", label: "Calls", icon: PhoneCall }` after Conversations; add a `GO_KEYS` entry if free)

- [ ] **Step 1: Implement** the page and table (UI only; data from Task 3).
- [ ] **Step 2: Verify** `pnpm typecheck && pnpm --filter @workforce/dashboard test` — Expected: PASS. Owner checks the page in the browser (no agent-desktop).
- [ ] **Step 3: Commit** `feat(dashboard): Calls page`

### Task 8: Call lists UI

**Files:**
- Create: `apps/dashboard/src/components/calls/sheet-import.ts` — `parseCsv(text: string): string[][]` (RFC 4180 quotes, CRLF, BOM, drops blank lines), `readSheet(file: File): Promise<string[][]>` (`.csv` → `parseCsv`; `.xlsx` → `read-excel-file/browser`, cells to strings, numbers without exponent), `guessColumns(header: string[]): { phone?: number; name?: number; location?: number; budget?: number }` (case-insensitive: phone|mobile|number|contact; name; location|city|area; budget)
- Create: `apps/dashboard/src/components/calls/call-lists.tsx` (index table with `Progress` settled/total and counts), `new-call-list.tsx` (steps: file + name + employee + calling number + pace 1–5 + "Skip numbers answered in the last 30 days" `Switch` on + country code; column mapping `Select`s; preview `Table` with flags from `POST /call-lists/preview` and local `normalizePhone`; Save draft / Save and start), `call-list-detail.tsx` (actions Start/Pause/Resume/Cancel/Retry/Delete with `ConfirmDialog`, pause reason `Alert`, "Waiting for working hours" `Alert`, `StatTile`s pending/calling/reached/not reached/failed/skipped, entries `Table` with status `Badge`, "Called before <date>" badge linking the earlier call, status `ToggleGroup` filter, auto-refresh every 10 s while RUNNING)
- Dependency: `pnpm add read-excel-file --filter @workforce/dashboard` (from the repo root)
- Test: `apps/dashboard/src/components/calls/sheet-import.test.ts`

- [ ] **Step 1: Write failing tests**:

```ts
test("parseCsv handles quotes, CRLF, BOM and blank lines", () => {
  assert.deepEqual(parseCsv('﻿name,phone,location\r\n"Rishabh",9876543210,"Andheri, Mumbai"\r\n\r\nPriya,+919812345678,Pune\n'),
    [["name","phone","location"],["Rishabh","9876543210","Andheri, Mumbai"],["Priya","+919812345678","Pune"]]);
  assert.deepEqual(parseCsv('a,"say ""hi"""\n'), [["a",'say "hi"']]);
});
test("guessColumns maps common headers", () => {
  assert.deepEqual(guessColumns(["Customer Name", "Mobile No", "City", "Budget (INR)"]), { name: 0, phone: 1, location: 2, budget: 3 });
});
```
- [ ] **Step 2: Run** `pnpm --filter @workforce/dashboard test` — Expected: FAIL.
- [ ] **Step 3: Implement** the files; show the exact regulation and OmniDimension copy from Global Constraints.
- [ ] **Step 4: Run** `pnpm --filter @workforce/dashboard test && pnpm typecheck && pnpm lint` — Expected: PASS (ignore lint errors in the untracked `packages/database/scripts/seed-dummy.tmp.ts`).
- [ ] **Step 5: Commit** `feat(dashboard): call lists`

### Task 9: Docs

**Files:** `docs/ARCHITECTURE.md` (data model, routes, jobs table `call-list-sweep`, dashboard pages), `docs/STATUS.md` (what was built, tests, what is untried live: a real list on OmniDimension, xlsx files from Excel/Sheets, working-hours waiting).

- [ ] **Step 1:** Update both docs.
- [ ] **Step 2: Commit** `docs: call lists and Calls page`

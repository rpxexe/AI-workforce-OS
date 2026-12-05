# Call lists, Calls page and the call view redesign

Date: 2026-12-05. Status: draft, awaiting the owner's approval. Builder check done; the owner answered its questions.

## Intent

The owner runs real-estate sales follow-ups by phone with an AI employee (today on OmniDimension). They want to:

1. **Call a list:** upload an Excel sheet of leads (phone, name, location, budget) and have the employee call every
   row, with each call knowing that lead's details, so the agent can open with "Hi Rishabh, about your 4 BHK in Mumbai…"
   (today it says "Hi , this is…" because no customer details reach the call).
2. **See every call in one place:** a new **Calls** item in the sidebar listing all calls across employees, to open
   one and hear the recording and read the transcript.
3. **A better call view:** the "Recent calls" block in the employee's Phone tab is a plain list with a raw transcript;
   redesign it, and use the same call view on the Calls page.

Success: the owner uploads a sheet of leads, presses Start, walks away, and later sees per lead whether it was
reached, with the recording and transcript one click away; numbers already called are not dialed again.

## Goals

- Upload `.xlsx` or `.csv`, map columns to phone, name, location, budget, start a list, watch it progress.
- Each row's name, location and budget reach the call.
- **Previously called numbers are skipped by default and flagged** (owner's decision). "Called before" means an
  **answered** call with that number in the last `skipCalledWithinDays` days, incoming or outgoing: a call with
  status `COMPLETED` and `durationSec > 0`, where the number is `Call.to` (outbound) or `Call.from` (inbound). Unanswered,
  busy, failed and canceled attempts do not count (owner's decision), and calls placed by the same list never count
  against its own rows. Known gap: OmniDimension reports a voicemail as `completed`, so a voicemail counts as answered.
- The list keeps working with the browser closed and across API restarts.
- A workspace-wide Calls page with filters and paging; one shared call view (header, player, transcript, summary).

## Non-goals

- Lead scoring, CRM sync of list rows, retry rules beyond the single attempt described below, multi-list scheduling
  calendars, SMS/WhatsApp follow-ups from the list.
- Editing rows after upload (delete the list and upload again).
- Inbound call routing changes.

## Anti-goals

- Dialing the same person twice from one list, or dialing someone again who was already called (unless the admin
  turned that on).
- Calling outside the employee's working hours, or many calls at once that the owner cannot follow.
- A list that silently stops (a failed row must say why; a stuck list must be visible).

## Constraints

- Tenant rules: every query filters on `organizationId` and `workspaceId` from `guards()`; never from the request.
- API code runs on Node type stripping: no enums or parameter properties, `.ts` imports.
- Dashboard: shadcn/ui only (Card, Table, Badge, Sheet, Progress, Empty, ToggleGroup, …), lucide icons, theme
  tokens; reuse `EmptyState`, `ErrorState`, `LoadingState`, `StatTile`. Read `apps/dashboard/AGENTS.md` first.
- Calls go through the existing `placeCall` in `apps/api/src/voice/routes.ts` (plan limits, suspension, published
  version, number checks, idempotency key all apply).
- Background work follows the existing job pattern in `apps/api/src/app.ts` (`schedules`: Inngest cron or the in-process
  timer), like `callback-sweep` (`apps/api/src/callbacks.ts`).
- Cold calling is regulated (India TRAI DND/NCPR; US TCPA for AI voices). The product shows a one-line notice on the
  upload step; compliance stays the customer's responsibility.

## Approaches

- **A. Saved call lists worked by a server sweep (chosen by the owner).** Rows saved in the database; a sweep every
  minute claims and dials the next rows with a concurrency cap, inside working hours. Survives closed tabs and restarts,
  one clear progress view, reuses the callback sweep's claim-then-dial pattern.
- B. One workflow run per row: reuses the Voice Call step and retries, but has no pacing or working-hours control and
  the progress view would be a pile of workflow runs. Rejected.
- C. The browser loops and calls `POST .../calls`: least code, but stops when the tab closes. Rejected.

## Design

### Data (Prisma, one migration)

- `CallList`: `id`, `organizationId`, `workspaceId`, `employeeId`, `phoneNumberId?` (calling number; default the
  employee's first), `name`, `status` (`DRAFT | RUNNING | PAUSED | COMPLETED | CANCELED`; string column with a check in
  code, not a Prisma enum used from Node), `maxConcurrent` (default 1, max 5), `skipCalledWithinDays` (default 30;
  null = do not skip), `createdBy`, `createdAt`, `startedAt?`, `completedAt?`. Index `(organizationId, workspaceId, createdAt)`.
- `CallListEntry`: `id`, `callListId` (cascade), `organizationId`, `workspaceId`, `row` (sheet row number), `phone`
  (E.164), `name?`, `location?`, `budget?` (strings as typed), `status` (`PENDING | SKIPPED | CALLING | REACHED |
  NOT_REACHED | FAILED`),
  `skipReason?` (`called_before | duplicate | invalid_number`), `previousCallId?` (the earlier call that flagged it),
  `callId?` (unique), `error?`, `claimedAt?`. Duplicate numbers in a sheet are kept as rows for the record: the first
  is `PENDING`, the rest `SKIPPED duplicate` (dedupe in code at upload). Unique `(callListId, row)`; index
  `(callListId, status)`.
- `Call.context Json?`: the lead's details for this call (`{ customer_name, location, budget }`), set by `placeCall`.

### Upload (dashboard + API)

- The browser parses the file (no file upload to the API): a small client-side parser for `.xlsx` and `.csv`, first
  sheet, header row. Builder's call which library; it must be maintained, browser-only, and not the stale npm `xlsx`
  (SheetJS) package. Max 5,000 rows.
- Column mapping step: auto-match headers (`phone|mobile|number`, `name`, `location|city`, `budget`), the admin can
  change each, phone required.
- Preview table before saving: per row the normalized number, name, location, budget, and flags: **Called before**
  (date + result of the last call to that number in this workspace), **Duplicate**, **Invalid number**.
- Number normalization: strip spaces/dashes/brackets; `+` kept; 10-digit numbers get the workspace default country
  code (`+91` when the employee's time zone is `Asia/Kolkata`, otherwise require `+`). Builder may simplify to "default
  country code" input on the upload form, prefilled `+91`.
- `POST /workspaces/:ws/call-lists` (admin) `{ name, employeeId, phoneNumberId?, maxConcurrent, skipCalledWithinDays,
  rows: [{ row, phone, name?, location?, budget? }] }` -> creates the list as `DRAFT` and its entries. The server
  re-validates and re-normalizes every row, and decides `SKIPPED` itself (duplicate, invalid, called before within
  `skipCalledWithinDays`, looked up on `Call.to` in the workspace); the browser's flags are only a preview.
- `POST .../call-lists/preview` (admin) `{ phones[] }` -> `{ phone, lastCall: { id, createdAt, status } | null }[]` for
  the preview's "Called before" flags (or fold into the create call; builder's call).

### Running (sweep)

- `POST .../call-lists/:id/start|pause|resume|cancel` (admin). Start refuses (409) when the employee is unpublished
  or has no number, with the same messages `placeCall` gives.
- `call-list-sweep` job, every minute, next to `callback-sweep` (Inngest cron or the in-process timer; never in test
  apps unless a test drives it). For each `RUNNING` list:
  - Skip when outside the employee's working hours (published version's `workingHours`, its time zone).
  - Settle `CALLING` entries whose call has ended (owner's decision on outcomes): call `COMPLETED` with
    `durationSec > 0` -> `REACHED`; `NO_ANSWER`, `BUSY`, `CANCELED`, or `COMPLETED` with no talk time -> `NOT_REACHED`;
    `FAILED` -> `FAILED` with the call's error. A call with no end status 45 minutes after it was placed -> `NOT_REACHED`
    ("no result from the provider") (my call).
  - Free slots (my call, after the builder check): the cap is **per calling number across all running lists**, so two
    lists on one number cannot double the load. Free slots = this list's `maxConcurrent` minus the `CALLING` entries of
    every running list using the same calling number.
  - Claim the next `PENDING` entries by `row` order, atomically (`updateMany where status PENDING` -> `CALLING`,
    `claimedAt`), then `placeCall(scope, employeeId, { to, phoneNumberId, context })` with idempotency key
    `calllist:<entryId>`; store `callId`. A thrown error marks the entry `FAILED` with the message; a plan-limit (402)
    or suspension (409), and the "unpublished" / "no number" 409s, **pause the list** with that reason (shown on the
    list) instead of failing every row (my call).
  - Re-check "called before" at dial time too (another list may have called the number meanwhile).
  - No `PENDING` left and nothing `CALLING`: list `COMPLETED`.
  - Stale claim: `CALLING` with no `callId` and `claimedAt` older than 10 minutes -> `FAILED` ("stopped while dialing").
- One attempt per row; no automatic retries (non-goal). A **Retry** button re-queues `NOT_REACHED` and `FAILED` rows as
  `PENDING` (idempotency key `calllist:<entryId>:<attempt>`; the entry keeps an `attempts` count). The dial-time
  "called before" re-check ignores this list's own calls, so a retried row never skips itself.
- `DELETE .../call-lists/:id` (admin): only when not `RUNNING`; deletes the list and entries, the calls stay (my call).

### Lead details reaching the call

- `placeCall` takes optional `context: Record<string, string>` and stores it on `Call.context`.
- Delegated providers (OmniDimension): merged into `call_context` with `employee_name` and `greeting`. The owner must
  reference `{{customer_name}}`, `{{location}}`, `{{budget}}` in the OmniDimension agent's prompt; the list page says
  so next to the employee picker when the number is an OmniDimension one.
- Our own runtime (Twilio, Telnyx, …): the voice session adds a short "About this caller" block to the system prompt
  from `Call.context`, and the greeting may use `{customer_name}` (falls back to no name).
- Customer memory: the name is remembered on the customer identified by the number (same path as `identify`), so the
  Customers page shows it. Builder's call whether location/budget also go to memory (prefer yes, as facts).

### Calls page (new sidebar item "Calls", Workforce group, after Conversations)

- `GET /workspaces/:ws/calls` gains a cursor and filters: `cursor`, `limit` (≤100), `employeeId`, `direction`,
  `status`, `from`, `to`, `q` (number contains), `callListId`. Response becomes `{ calls, nextCursor }` — the employee
  Phone tab is the only current caller and is updated with it.
- `CallSummary` gains `employeeName`, `customerName` (profile name, if known), `callListId?`.
- Page: filters bar (employee select, direction and status ToggleGroups, date range, number search), a Table (direction
  icon, number + customer name, employee, status Badge, duration, recorded icon, list name, time), "Load more" paging.
  Clicking a row opens the call view in a Sheet (side panel); the URL carries `?call=<id>` so a call can be linked.

### Call view (shared: Calls page Sheet and the Phone tab)

- Header: direction, number, customer name, status badge with tone (completed: success, failed/busy/no answer:
  destructive/warning), duration, employee, time, and the list it came from.
- Recording player (existing `Recording` component, moved to a shared file) with delete for admins.
- Summary (from `CustomerConversation.summary` when present) above the transcript — `CallDetail` gains `summary`.
- Transcript as a conversation: caller and employee turns visually distinct (alignment or muted background), timestamps
  small, interrupted turns marked; long transcripts scroll inside the view.
- "Open conversation" link when the call has a conversation.
- The Phone tab's Recent calls becomes a compact list of the newest 10 using the same row look, opening the same call
  view, plus "See all calls" linking to `/calls?employeeId=…`.

### Call lists UI

- Location: a "Call lists" tab on the Calls page (`/calls?tab=lists`), so calling and its results sit together.
- List index: Table of lists (name, employee, status badge, Progress bar settled/total, counts: reached, not reached,
  failed, skipped, created).
- New list: Sheet or page with steps: 1) file + name + employee + calling number + pace (1–5 at a time) + "Skip numbers
  called in the last 30 days" switch (on); 2) column mapping; 3) preview with flags and totals; Save as draft / Start.
- List detail: header with Start/Pause/Resume/Cancel, StatTiles (pending, calling, reached, not reached, failed, skipped),
  the pause reason when paused, working-hours
  notice when outside hours, entries Table (row, number, name, location, budget, status, skip reason or "Called before
  <date>" badge, link to the call opening the call view), filter by status, "Retry" (not reached + failed).

## Tests

- API: create list (server-side skip of duplicates, invalid, called-before counting only answered calls both directions;
  tenant isolation), sweep (outcome mapping, per-number concurrency cap across lists, retry not skipping itself,
  working hours, claim once across two sweeps, idempotent placeCall, 402 pauses the list, completion, stale claim),
  context reaching OmniDimension `call_context` (fake API in `voice.test.ts`) and our session's prompt, calls list
  filters and cursor.
- Dashboard: column auto-mapping and number normalization (unit tests), per the "run only dashboard tests" rule for UI.

## Left to the builder

- Spreadsheet library choice (constraints above).
- Exact preview endpoint shape vs folding into create.
- Whether location/budget also become customer memory facts.
- Visual details of the call view within shadcn and the theme tokens.

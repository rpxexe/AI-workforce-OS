# Phase 21: Agent Tools Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give AI employees 13 new tools: `run_workflow`, `calendar_check_availability`, `calendar_reschedule`,
`calendar_cancel`, `lookup_customer`, `update_customer`, `create_note`, `create_task`, `capture_lead`, `send_sms`,
`send_whatsapp`, `end_call`, `schedule_callback`, plus a leads CSV export.

**Architecture:** Each tool is a `defineTool` file in `packages/tools/src/tools/`, registered in `toolRegistry`,
named in `TOOL_NAMES` with a config schema in `toolConfigSchemas`. Tools that need API-level services (start a
workflow, send SMS/WhatsApp) get them through a `services` object injected into the executor, the way `mailer` is.
`end_call` is detected by the runtime like `transfer_to_human` is. Workflow Tool steps keep the original four
tools via a new `WORKFLOW_TOOL_NAMES`.

**Tech Stack:** TypeScript on Node type stripping, Fastify, Prisma 7 (Postgres), zod 4, node:test, Next.js 16 +
shadcn/ui.

**Spec:** `docs/superpowers/specs/2026-12-03-agent-tools-and-generator-design.md` (Phase 21 section).

## Global Constraints

- No enums, no parameter properties; relative imports end in `.ts` (outside the dashboard).
- Every query filters on `organizationId` and `workspaceId` from `ToolContext`; never from model input.
- Network only through `ctx.fetch`; expected failures as `ToolError` with plain, secret-free text.
- Tools with outside effects: `retry: { attempts: 1, backoffMs: 0 }`, `ctx.executionId` as idempotency key.
- "Current customer only": tools touching customer data refuse when `ctx.customerId` is absent
  (`ToolError("This conversation has no identified customer")`).
- Recipient rule: verified `Customer.externalId` if it is E.164; else `CustomerProfile.phone`; one such profile
  number per conversation; the model never passes a number.
- Aadhaar/PAN and card numbers are refused in anything written to memory: reuse `validFact` from
  `packages/memory/src/extract.ts` (export it from the package index if not exported).
- After `schema.prisma` changes run `pnpm db:migrate` then `pnpm db:generate`.
- Dashboard: shadcn/ui components from `apps/dashboard/src/components/ui/` only, lucide icons, theme tokens.
- Run only the relevant tests (owner preference): API tests for this phase live in
  `apps/api/src/agent-tools.test.ts`; run with `cd apps/api && node --env-file=../../.env --test src/agent-tools.test.ts`.
  Needs the local Docker database (`pnpm infra:up`), never Neon.

## Review Focus

1. A customer on web chat types a second, different phone number later: `send_sms`/`send_whatsapp`/
   `schedule_callback` must refuse the new number, not silently switch. (Task 2 test.)
2. `calendar_reschedule`/`calendar_cancel` given another customer's `eventId`: must answer "not found", never
   reveal or change it. (Task 3 test.)
3. A canceled event must not block a new booking at the same time. (Task 3 test.)
4. A lead field value starting with `=`, `+`, `-` or `@` must come out of the CSV prefixed with `'`. (Task 5 test.)
5. A callback whose call cannot be placed (org suspended, voice limit, no number) must be marked, not retried
   every minute forever. (Task 10 test.)

---

### Task 1: Tool plumbing: names, context, services, workflow list

**Files:**
- Modify: `packages/shared/src/tool.ts` (TOOL_NAMES, toolConfigSchemas, new `WORKFLOW_TOOL_NAMES`)
- Modify: `packages/shared/src/workflow.ts` (`nodeConfigSchemas.tool.tool` uses `WORKFLOW_TOOL_NAMES`)
- Modify: `packages/tools/src/types.ts`, `packages/tools/src/executor.ts`, `packages/tools/src/index.ts`
- Modify: `packages/agent-runtime/src/index.ts:433-445` (pass `channel`, `callId`)
- Test: `apps/api/src/agent-tools.test.ts` (create; copy the setup helpers from `apps/api/src/tools.test.ts:1-128`)

**Interfaces:**
- Produces:
  - `TOOL_NAMES` = existing 4 + the 13 names in the Goal, in that order.
  - `WORKFLOW_TOOL_NAMES = ["calendar_book_meeting", "send_email", "http_request", "send_webhook"] as const`.
  - `toolConfigSchemas` entries (zod), exact shapes:
    - `run_workflow: { workflowIds: string[] (1..20) }`
    - `calendar_check_availability`, `calendar_reschedule`, `calendar_cancel`, `lookup_customer`,
      `update_customer`, `create_note`, `create_task`, `send_whatsapp`, `end_call`: `z.object({})`
    - `capture_lead: { fields: string[] (1..15, snake_case /^[a-z][a-z0-9_]{0,39}$/, default ["name","phone","email","need","budget","timeline"]), webhookUrl?: same https rule as send_webhook.url }`
    - `send_sms: { phoneNumberId: string, dlt?: { entityId: string, senderId: string (6 chars A-Z), templates: { name: string, templateId: string, text: string (contains {#var#}) }[] (1..20) } }`
    - `schedule_callback: { phoneNumberId?: string }` (omitted: the employee's first number)
  - `ToolScope` and `ToolContext` gain `channel: string` and `callId?: string`.
  - `ToolServices` in `packages/tools/src/types.ts`:
    ```ts
    export interface ToolServices {
      startWorkflow(scope: { organizationId: string; workspaceId: string }, workflowId: string, input: Record<string, unknown>, startedBy: string): Promise<{ executionId: string }>;
      sendSms(scope: { organizationId: string; workspaceId: string }, sms: { phoneNumberId: string; to: string; text: string; idempotencyKey: string; dlt?: { entityId: string; senderId: string; templateId: string } }): Promise<{ messageId: string }>;
      sendWhatsApp(scope: { organizationId: string; workspaceId: string; employeeId: string }, message: { to: string; text: string; customerId: string; conversationId: string }): Promise<void>;
    }
    ```
    `ToolContext.services?: ToolServices`; `createToolExecutor` options gain `services?: ToolServices`.

- [ ] **Step 1: Write the failing tests**
  - `test("workflow Tool steps accept only the workflow tool list")`: `nodeConfigSchemas.tool.safeParse({ tool: "send_sms", ... }).success === false`, and `"send_webhook"` still parses.
  - `test("tools receive the channel and call id from the scope")`: register a probe tool via `createToolRegistry`/`defineTool` that returns `{ channel: ctx.channel, callId: ctx.callId ?? null }`; execute with scope `channel: "voice", callId: "c1"`; assert output equals `{ channel: "voice", callId: "c1" }`.
- [ ] **Step 2: Run them; expect FAIL** (type error / schema accepts `send_sms` is not yet a name → fails on the probe).
- [ ] **Step 3: Implement** the names, schemas, `WORKFLOW_TOOL_NAMES`, context fields and `services` pass-through. In `runTurn`, pass `channel: input.channel` and `callId: input.callId` (add optional `callId?: string` to `TurnInput`; the voice session at `apps/api/src/voice/session.ts:318` passes `callId: call.id`). Dashboard `Draft` type in `employee-tools.tsx` must still typecheck: give new tools empty config there for now.
- [ ] **Step 4: Run the tests; expect PASS.** Then `pnpm typecheck`.
- [ ] **Step 5: Commit** `feat(tools): tool names, context channel/callId, services hook`

### Task 2: Recipient rule helper

**Files:**
- Create: `packages/tools/src/recipient.ts`
- Test: `apps/api/src/agent-tools.test.ts`

**Interfaces:**
- Produces: `customerPhone(ctx: ToolContext<unknown>, tool: string): Promise<{ to: string; verified: boolean }>`
  - throws `ToolError` when no customer, or no phone ("Ask the customer for their phone number and save it with update_customer first").
  - Verified: `Customer.externalId` matches `/^\+[1-9]\d{6,14}$/` (and customer is in `ctx.workspaceId`).
  - Else `CustomerProfile.phone` normalized to E.164 (strip spaces/dashes; a 10-digit Indian mobile gets `+91`).
  - Profile lock: find SUCCEEDED `ToolExecution` rows in `ctx.conversationId` for `send_sms`, `send_whatsapp`,
    `schedule_callback` whose `output.to` exists; if any differs from `to`, throw `ToolError("This conversation already used <masked first number>; a different number cannot be used")`.
  - The three tools must return `to` in their output (the lock reads it).

- [ ] **Step 1: Failing tests**: `verified caller id wins over profile phone`; `web chat uses profile phone`; `a second different profile number is refused` (insert a SUCCEEDED `toolExecution` row with `output: { to: "+919800000001" }`, profile now `+919800000002` → rejects with /already used/); `no customer → refused`.
- [ ] **Step 2: Run; expect FAIL** (module missing).
- [ ] **Step 3: Implement `customerPhone`.**
- [ ] **Step 4: Run; expect PASS.**
- [ ] **Step 5: Commit** `feat(tools): recipient rule for messages and callbacks`

### Task 3: Calendar availability, reschedule, cancel

**Files:**
- Modify: `packages/database/prisma/schema.prisma` (`CalendarEvent.canceledAt DateTime?`, `callbackPhone String?`, `callbackStatus String?` (null | placed | failed), `callbackCallId String?`; the existing `@@index([workspaceId, startsAt])` stays; the callback sweep adds `@@index([callbackStatus, startsAt])`)
- Create: `packages/tools/src/tools/calendar-manage.ts` (three tools)
- Modify: `packages/tools/src/tools/calendar.ts` (conflict query adds `canceledAt: null`; export `workingSlots` helper here)
- Modify: `apps/api/src/calendar.ts` (return `canceledAt`, `callbackPhone`), `packages/shared` `CalendarEventInfo` type
- Modify: `apps/dashboard/src/app/(app)/calendar/page.tsx` (canceled shown with line-through + muted; callbacks with a `PhoneCall` icon)
- Test: `apps/api/src/agent-tools.test.ts`

**Interfaces:**
- Produces:
  - `calendar_check_availability` input `{ date: YYYY-MM-DD, durationMinutes = 30 (15..240) }` → `{ date, timezone, busy: {start,end}[], free: {start,end}[] }`; free slots are working-hours gaps of at least `durationMinutes` (from `EmployeeConfig.workingHours` of the published version; closed day → `free: []`). Times `HH:MM` local.
  - `calendar_reschedule` input `{ eventId?: string, date?: string, time?: string, newDate, newTime }` (eventId or date+time required) → `{ status: "rescheduled", eventId, start, end, timezone } | { status: "conflict", busy, timezone }`.
  - `calendar_cancel` input `{ eventId?, date?, time? }` → `{ status: "canceled", eventId, start, timezone }`.
  - Event lookup: `workspaceId`, `customerId: ctx.customerId`, `canceledAt: null`; not found → `ToolError("No booking of this customer at that time")`.
  - `ToolContext` needs the working hours: add `workingHours?: WorkingHours` to `ToolScope`/`ToolContext`, passed by `runTurn` from `input.employee.workingHours`.

- [ ] **Step 1: Failing tests**: `availability lists free slots inside working hours and skips busy ones`; `reschedule moves the customer's own event and recomputes reminderAt`; `reschedule/cancel of another customer's event says not found and changes nothing`; `a canceled event no longer blocks booking that slot`.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Migrate** (`pnpm db:migrate --name calendar_cancel_callbacks`, `pnpm db:generate`), **implement** the tools and the conflict fix, register them in `toolRegistry`.
- [ ] **Step 4: Run; expect PASS.** Calendar page: `pnpm --filter @workforce/dashboard typecheck`.
- [ ] **Step 5: Commit** `feat(tools): calendar availability, reschedule, cancel`

### Task 4: Customer tools: lookup, update, note, task

**Files:**
- Create: `packages/tools/src/tools/customer.ts` (four tools)
- Modify: `packages/memory/src/index.ts` (export `validFact` if missing)
- Test: `apps/api/src/agent-tools.test.ts`

**Interfaces:**
- Produces:
  - `lookup_customer` input `{}` → `{ name, email, phone, company, memories: { category, key, value }[] }` (nulls allowed).
  - `update_customer` input `{ profile?: { name?, email?, phone?, company? }, memories?: { category: "identity"|"preference"|"fact", key, value }[] (max 10) }` → `{ updated: string[] }`.
  - `create_note` input `{ text (1..500) }` → memory `{ category: "fact", key: "note_<yyyymmddhhmm>_<4 hex>" }`.
  - `create_task` input `{ text (1..300), dueDate?: YYYY-MM-DD, dueTime?: HH:MM }` → memory `{ category: "follow_up", key: "task_<...>", value: "<text> (due <date time> <tz>)" }`.
  - Every write: `confidence: 1`, `conversationId`, a `CustomerAuditLog` row `{ action: "employee_update", actorId: "employee:<employeeId>", detail: { tool, keys } }`. Each fact passes `validFact`; a rejected one → `ToolError("That looks like an ID or card number, which is not stored")`.

- [ ] **Step 1: Failing tests**: `lookup returns only the current customer`; `update writes profile and memories with an audit row`; `an Aadhaar number is refused`; `note and task become fact and follow_up memories, several can exist`.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement, register.**
- [ ] **Step 4: Run; expect PASS.**
- [ ] **Step 5: Commit** `feat(tools): customer lookup, update, notes and tasks`

### Task 5: capture_lead and the leads CSV

**Files:**
- Create: `packages/tools/src/tools/lead.ts`
- Modify: `apps/api/src/customers.ts` (route `GET /workspaces/:workspaceId/customers/leads.csv`, admin, before `/:customerId` routes)
- Modify: `apps/dashboard/src/app/(app)/customers/page.tsx` (Button "Export leads (CSV)" with `Download` icon, admins only; downloads via the authenticated fetch helper the page already uses, saved as `leads-<yyyy-mm-dd>.csv`)
- Test: `apps/api/src/agent-tools.test.ts`

**Interfaces:**
- Produces:
  - `capture_lead` input: `{ fields: Record<string, string> }` with keys limited to `ctx.config.fields` (unknown keys → INVALID via a refine on the input built at execute time: check and throw `ToolError("Unknown lead field: x")`). Writes `lead` memories per key, `lead_source = ctx.channel`, `lead_captured_at = ISO`; name/email/phone also into `CustomerProfile`. If `webhookUrl`: POST `{ type: "lead.captured", employeeId, customerId, conversationId, fields }` with header `Idempotency-Key: ctx.executionId` via `ctx.fetch`. Output `{ saved: string[], webhook: "sent" | "failed" | "none" }` (a webhook failure does not fail the save).
  - CSV: query `?from=&to=` (ISO dates, optional, on `lead_captured_at`'s row `updatedAt`). Columns: `name,phone,email,<every other lead key sorted>,captured_at,employee`. `employee` = name of the employee from the conversation in `lead_captured_at.conversationId`. Cell escaping: quote with `"`, double inner quotes, prefix `'` when the value starts with `=`, `+`, `-`, `@`, tab or CR. `Content-Type: text/csv; charset=utf-8`.

- [ ] **Step 1: Failing tests**: `capture_lead saves lead memories and profile fields`; `unknown lead field refused`; `webhook failure still saves`; `leads.csv lists lead customers of this workspace only, escapes formula cells` (value `=HYPERLINK("x")` → `"'=HYPERLINK(""x"")"`); `members get 403`.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement tool, route, button.**
- [ ] **Step 4: Run; expect PASS;** dashboard typecheck.
- [ ] **Step 5: Commit** `feat(tools): capture_lead and leads CSV export`

### Task 6: send_sms

**Files:**
- Modify: `packages/telephony/src/types.ts` (`TelephonyProvider.sendSms?(o: { from: string; to: string; text: string; dlt?: { entityId: string; templateId: string } }): Promise<{ messageId: string }>`)
- Modify: `packages/telephony/src/twilio.ts` (POST `Accounts/{sid}/Messages.json`, form `From, To, Body`; Twilio has no DLT params: India DLT is mapped on Twilio's side by template text), `packages/telephony/src/telnyx.ts` (POST `/v2/messages` `{ from, to, text }`)
- Create: `packages/tools/src/tools/sms.ts`
- Modify: `apps/api/src/app.ts` (implement `services.sendSms`: load `PhoneNumber` by id in the scope, `providers.telephony(number.provider, number.connectionId)`, refuse if `sendSms` absent; record a `ChannelMessage` `{ channel: "sms", direction: "OUTBOUND", status: "SENT"|"FAILED" }`)
- Modify: `apps/api/src/billing/meter.ts` + unit prices (an `sms` usage event per SENT `ChannelMessage` with channel `sms`, priced like email is; price constant `sms`, value left to the builder, default ₹0.25 equivalent in the platform currency)
- Test: `apps/api/src/agent-tools.test.ts` (fake telephony provider with `sendSms` recording calls)

**Interfaces:**
- Consumes: `customerPhone` (Task 2), `ToolServices.sendSms` (Task 1).
- Produces: `send_sms` input `{ body?: string (1..1000), template?: string, variables?: string[] (max 10) }` → `{ to, messageId }`.
  - `to` starts with `+91`: requires `config.dlt` and `template`; the template's `{#var#}` count must equal `variables.length`; text = template with variables filled in order (each var max 30 chars). No DLT config or unknown template → `ToolError("Indian numbers need a registered template: <names>")`.
  - Other numbers: `body` required; `template` allowed too.

- [ ] **Step 1: Failing tests**: `free text to a non-Indian number`; `+91 needs a registered template, filled in order`; `+91 free text refused listing templates`; `phone number of another workspace refused`.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement adapters, service, tool, metering.**
- [ ] **Step 4: Run; expect PASS.** Also `node --env-file=../../.env --test src/billing.test.ts` (metering untouched paths).
- [ ] **Step 5: Commit** `feat(tools): send_sms with DLT templates for India`

### Task 7: send_whatsapp

**Files:**
- Create: `packages/tools/src/tools/whatsapp.ts`
- Modify: `apps/api/src/app.ts` (`services.sendWhatsApp`: the employee's `EmployeeChannel` of kind `whatsapp` in the scope, then the channel service's `send(channel, to, text, { customerId, conversationId, startedAt })`; expose `send` from `channelService` if needed; a returned error string → throw `ToolError(error)`)
- Test: `apps/api/src/agent-tools.test.ts` (fake WhatsApp sender, as in `channels.test.ts`)

**Interfaces:**
- Consumes: `customerPhone`, `ToolServices.sendWhatsApp`.
- Produces: `send_whatsapp` input `{ text (1..1000) }` → `{ to, sent: true }`. No WhatsApp channel → `ToolError("This employee has no WhatsApp channel")`. The 24-hour error text from the provider reaches the model unchanged.

- [ ] **Step 1: Failing tests**: `sends to the verified number and logs a ChannelMessage`; `no channel refused`; `provider 24-hour error is passed through`.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect PASS.**
- [ ] **Step 5: Commit** `feat(tools): send_whatsapp`

### Task 8: run_workflow with loop guard and editor warning

**Files:**
- Create: `packages/tools/src/tools/workflow.ts`
- Modify: `apps/api/src/app.ts` (`services.startWorkflow` = `engine.start(scope, workflowId, input, startedBy)`)
- Modify: `apps/api/src/employees.ts` or `tools.ts` grant route: validate `run_workflow.workflowIds` belong to the workspace (400 "Workflow not found" otherwise)
- Modify: `packages/shared/src/workflow.ts` (warning in the issues list: target fields using `{{trigger.input.`) and the editor shows it with the existing issues UI (warning, does not block publish)
- Modify: `packages/agent-runtime/src/index.ts` and the place tool specs are built for a turn (find it from `tools: { executor, specs }` callers): the model must see which workflows it may start. Tool descriptions are static, so `TurnInput.tools` gains `workflows?: { id: string; name: string; description: string }[]`, loaded for granted `run_workflow` configs, and `runTurn` appends `- <id>: <name>: <description>` lines to the system prompt under "Workflows you can start with run_workflow".
- Test: `apps/api/src/agent-tools.test.ts`, `apps/api/src/workflows.test.ts` (warning only)

**Interfaces:**
- Consumes: `ToolServices.startWorkflow`.
- Produces: `run_workflow` input `{ workflowId: string, input?: Record<string, unknown> }` → `{ executionId }`.
  - `workflowId` not in `config.workflowIds` → `ToolError("That workflow is not available")`.
  - Loop guard: refuse with `ToolError("This conversation was started by a workflow")` when `ctx.channel === "workflow"` or a `Call` with `conversationId = ctx.conversationId` (or `id = ctx.callId`) has `workflowId` set.
  - Started with input `{ input: <model input>, customer: { id, phone?, email?, name? } (from CustomerProfile + verified externalId), conversationId }` and `startedBy: "employee:<employeeId>"`. `startedByOf` in `apps/api/src/public/serialize.ts` maps `employee:` to `"dashboard"` unless a public type change is wanted: keep `"dashboard"` (builder's call noted).
  - Paused/unpublished: the engine's error message becomes the `ToolError`.

- [ ] **Step 1: Failing tests**: `starts the published version with input and customer`; `unlisted workflow refused`; `refused inside a workflow conversation`; `refused on a call a workflow placed`; `grant with another workspace's workflow is 400`; `editor warns on {{trigger.input.x}} in voice_call.to`.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect PASS** (agent-tools and workflows tests).
- [ ] **Step 5: Commit** `feat(tools): run_workflow with loop guard`

### Task 9: end_call

**Files:**
- Create: `packages/tools/src/tools/end-call.ts`
- Modify: `packages/agent-runtime/src/index.ts` (`done` event gains `endCall?: true` when an `end_call` execution SUCCEEDED this turn)
- Modify: `apps/api/src/voice/session.ts:340-370` (on `done` with `endCall`: after `await speaker.played`, call `hangUp()`; skip `waitForCaller`)
- Test: `apps/api/src/voice.test.ts` (simulated stream, as the file already does)

**Interfaces:**
- Produces: `end_call` input `{}` → `{ ending: true }`; `ctx.channel !== "voice"` → `ToolError("Only available on phone calls")`. Description tells the model to say goodbye in the same reply.

- [ ] **Step 1: Failing test**: `end_call hangs up after the goodbye is spoken` (fake model calls `end_call` then text "Goodbye"; assert telephony `endCall` called once after the reply's audio); `end_call outside voice is refused` (agent-tools test).
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `node --env-file=../../.env --test src/voice.test.ts src/agent-tools.test.ts`; **expect PASS.**
- [ ] **Step 5: Commit** `feat(tools): end_call`

### Task 10: schedule_callback and the callback sweep

**Files:**
- Create: `packages/tools/src/tools/callback.ts`
- Modify: `apps/api/src/app.ts` (`placeDueCallbacks()` next to `sendMeetingReminders`), `apps/api/src/jobs.ts` (cron `callback-sweep`, 1 min, both backends, like `meeting-reminders`)
- Modify: `apps/api/src/voice/routes.ts` (`placeCall` is returned already; accept an optional `context` greeting line)
- Test: `apps/api/src/agent-tools.test.ts`

**Interfaces:**
- Consumes: `customerPhone`, `workingSlots`/`zonedTime` (Task 3), `placeCall` from `voiceRoutes(...)` return.
- Produces:
  - `schedule_callback` input `{ date, time, reason (1..300) }` → `{ eventId, to, start, timezone }`. Refuses past times and times outside working hours. Creates `CalendarEvent { title: "Callback: <reason>", startsAt, endsAt = +15 min, callbackPhone: to, notes: reason, customerId, conversationId, employeeId }`.
  - `placeDueCallbacks()`: rows with `callbackPhone != null, callbackStatus = null, canceledAt = null, startsAt <= now, startsAt > now - 30 min`; claim with `updateMany where callbackStatus null → "placed"`; then `placeCall({ organizationId, workspaceId, createdBy: null, idempotencyKey: "callback:<eventId>" }, employeeId, { to: callbackPhone, phoneNumberId?, greeting: <employee greeting + reason> })`; on error set `callbackStatus: "failed"` and log; store `callbackCallId`. Rows older than 30 min unclaimed become `failed` (missed).

- [ ] **Step 1: Failing tests**: `schedule_callback books a callback event for the verified number`; `outside working hours refused`; `the sweep places each due callback once` (run sweep twice, fake telephony `placeCall` called once); `a failing call is marked failed and not retried`; `a canceled callback is not placed`.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; expect PASS.** Also `node --env-file=../../.env --test src/jobs.test.ts`.
- [ ] **Step 5: Commit** `feat(tools): schedule_callback and the callback sweep`

### Task 11: Tools card settings for the new tools

**Files:**
- Modify: `apps/dashboard/src/components/employees/employee-tools.tsx`
- Test: `apps/dashboard/src/components/employees/employee-tools.test.ts` (create if logic is extracted; pure functions only)

**Interfaces:**
- Consumes: `toolConfigSchemas` shapes from Task 1.
- Produces: `toConfig(name: ToolName, draft): Record<string, unknown>` and `fromConfig(name, config)` extracted as pure functions (replace the inline ternaries at lines 21-36).
  - `run_workflow`: multi-select of workspace workflows (Checkbox list from `GET /workspaces/:id/workflows`, published only).
  - `send_sms`: Select of workspace phone numbers; Collapsible "India (DLT)": entity id, sender id, template rows (name, template id, text) add/remove.
  - `schedule_callback`: optional phone number Select.
  - `capture_lead`: Textarea of field keys (one per line), optional webhook URL Input.
  - Others: no settings, the existing switch only.

- [ ] **Step 1: Failing tests**: `toConfig/fromConfig round-trip each tool's settings`; `capture_lead fields split on lines and trimmed`.
- [ ] **Step 2: Run** `cd apps/dashboard && node --test src/components/employees/employee-tools.test.ts`; **expect FAIL.**
- [ ] **Step 3: Implement** the functions and the form sections with shadcn components only.
- [ ] **Step 4: Run; expect PASS.** `pnpm --filter @workforce/dashboard typecheck && pnpm --filter @workforce/dashboard lint`.
- [ ] **Step 5: Commit** `feat(dashboard): settings for the new employee tools`

### Task 12: Docs and full check

**Files:**
- Modify: `docs/STATUS.md` (Phase 21 row: what is built, tests, what was not tried for real: real SMS, DLT, WhatsApp, callbacks on a real line), `docs/ARCHITECTURE.md` (new tools, `CalendarEvent` columns, leads route, `WORKFLOW_TOOL_NAMES`, services), `docs/DECISIONS.md` (recipient rule, loop guard, tasks/leads in memory)

- [ ] **Step 1:** Update the three docs.
- [ ] **Step 2:** Run `pnpm typecheck && pnpm lint` and `cd apps/api && node --env-file=../../.env --test src/agent-tools.test.ts src/tools.test.ts src/workflows.test.ts src/voice.test.ts src/channels.test.ts`; expect all pass.
- [ ] **Step 3: Commit** `docs: Phase 21 agent tools`

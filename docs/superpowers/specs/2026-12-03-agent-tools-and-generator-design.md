# Agent tools and the agent generator: design

Date: 2026-12-03. Status: decisions settled in conversation and doc review; awaiting the owner's approval of this doc.

## Intent

Owners want AI employees that can do the everyday work of a receptionist or sales assistant: check and move
appointments, remember callers, text confirmations, start the team's workflows, take leads, call people back and
reach the business systems they already use. Today an employee has four tools (`calendar_book_meeting`,
`send_email`, `http_request`, `send_webhook`) plus the built-in `transfer_to_human`.

Second, setting up an employee is slow: many fields, tools and knowledge sources. Owners want to describe the
employee in plain words and get a ready draft.

## Three projects, in this order

1. **Phase 21: internal tools.** Tools that only use data and providers the platform already has.
2. **Phase 22: describe-the-agent generator.** Builds on the full tool catalog from Phase 21.
3. **Phase 23: integrations with API keys.** Vendor tools whose credentials are pasted into Settings.

Each is planned, built and recorded in `docs/STATUS.md` as its own phase.

## Goals

- Every tool below works through the existing tool system: `defineTool` in `packages/tools/src/tools/`, a name
  in `TOOL_NAMES` and a config schema in `toolConfigSchemas` (`packages/shared/src/tool.ts`), granted on the
  employee's Tools card, audited in `ToolExecution`, limited per channel by `allowedTools`.
- The generator produces a draft the owner reviews and edits before anything is created.

## Non-goals

- `escalate_to_human` / `create_handoff` and `transfer_call`: already exist as `transfer_to_human`
  (`packages/agent-runtime/src/handoff.ts`), which on a call transfers to `escalation.transferNumber`.
- A Tasks page, task assignees or "mark done" (owner chose customer memory).
- A Leads page (owner chose customer memory plus a CSV export).
- WhatsApp template messages: `send_whatsapp` works only inside the 24-hour customer window.
- OAuth integrations: Google Calendar, Outlook, Google Sheets, Zoho CRM, Salesforce. Deferred to a later phase.
- Auto-publishing generated employees.

## Anti-goals (would be a failure even if it works)

- A tool that lets the model read or change another customer's data, or another workspace's.
- A tool whose target (phone number, URL, workflow, amount) the model can choose freely where an admin should
  bound it.
- A secret returned to the model, the dashboard or a log.
- An employee and a workflow starting each other in a loop.

## Constraints

- Code outside the dashboard runs on Node type stripping: no enums, no parameter properties, `.ts` imports.
- Every query filters on `organizationId` and `workspaceId` from `ToolContext`, which comes from the server.
- Tools reach the network only through `ctx.fetch` (SSRF-safe, `packages/tools/src/net.ts`).
- Failures the model should see are thrown as `ToolError` with plain, secret-free messages.
- Tools with outside effects use `ctx.executionId` as the idempotency key and do not retry unless repeat-safe.
- Dashboard: shadcn/ui only, lucide icons, theme tokens.
- Schema changes need `pnpm db:generate` after the migration.

## Approaches considered

- **Tools as `defineTool` files in the existing registry (chosen).** One pattern, audited, permissioned,
  per-channel limits for free. The others were weaker.
- Tools as workflow steps only: the model could not call them mid-conversation.
- A generic "integration tool" taking vendor and action as model input: harder to describe to the model,
  impossible to bound per action.

For integrations: **API-key connections first (owner's choice)** on the existing `ProviderConnection` and
Settings page, versus OAuth from the start (needs vendor apps and Google verification; slower).

For tasks, notes and leads: **customer memory (owner's choice)** versus new tables and pages.

## Phase 21: internal tools

**Workflow Tool step (my call, from the doc review).** Adding names to `TOOL_NAMES` would put every new tool in
the workflow Tool step (`nodeConfigSchemas.tool.tool`), which has no customer or channel. Workflows get their own
list, `WORKFLOW_TOOL_NAMES`, kept at the original four tools; the new tools are for employees only.

`ToolContext` gains what these tools need, all set by the server: `channel` (the conversation's channel),
`callId` (voice only), and service hooks the API injects the same way it injects `mailer` (for example
`startWorkflow`, `sendSms`, `sendWhatsApp`, `endCall`). Tools stay free of API imports.

**Recipient rule (owner's choice) for `send_sms`, `send_whatsapp`, `schedule_callback`.** The number is the
customer's verified identity (`Customer.externalId` when it is a phone: caller ID or WhatsApp number). Only when
there is none (web chat, email), the tool may use `CustomerProfile.phone`, with two limits: one such number per
conversation (a second, different number is refused), and the tool description tells the model to read the
number back and get the customer's confirmation first. The model never passes a number as input.

### run_workflow
- Config: `workflowIds` (1..20), workflows the admin picked, validated to be in the same workspace.
- Input: `workflowId` (enum of the configured ids, described to the model by name and description), `input`
  (object).
- Starts the **published** version through the same code as `POST .../workflows/:id/executions`, with the
  conversation and customer recorded as the starter. Fails plainly when the workflow is paused or unpublished.
- Run input (my call): the model's object goes in as `trigger.input`; the server adds `trigger.customer`
  (the current customer's verified identity) and `trigger.conversationId`. The workflow editor warns when a
  target field (`voice_call.to`, `message.to`, `http_request.url`, `webhook.url`) uses `{{trigger.input.*}}` in a
  workflow, so admins route targets through `trigger.customer`.
- Loop guard (my call): the tool refuses ("this conversation was started by a workflow") when the conversation
  belongs to a workflow run (an AI Employee step) or to a call a workflow placed (`Call.workflowId`). That
  covers loops through employee steps and through Voice Call steps without a stored depth.
- Not retried (a retry could start two runs); idempotency key is `executionId`.

### calendar_check_availability
- Input: `date` (local), optional `durationMinutes`. Output: busy slots and free slots within working hours
  (from the employee's `workingHours`), in local time. Workspace calendar only.

### calendar_reschedule / calendar_cancel
- Input: `eventId` or (date, time) to find the event; reschedule adds new date and time.
- Only events of the **current customer** (`customerId`) in the workspace. Without a customer on the
  conversation, the tool refuses.
- Reschedule checks conflicts like booking and recomputes `reminderAt`. Cancel marks the event canceled (a
  `canceledAt` column on `CalendarEvent`; the calendar page shows it struck through or hides it).

### lookup_customer / update_customer
- Current customer only. Lookup returns `CustomerProfile` (name, email, phone, company) and memories.
- Update sets profile fields and memories (category, key, value), confidence 1, `conversationId` recorded,
  written to `CustomerAuditLog` as done by the employee. Aadhaar/PAN refused like memory extraction does.

### create_note / create_task
- Note: a `fact` memory; task: a `follow_up` memory whose value includes the due time in local time. Key is
  generated (`note_<slug>`, `task_<slug>`) so several can exist. Shown on the customer page as today.

### capture_lead
- Config: `fields` (keys, default name, phone, email, need, budget, timeline), optional `webhookUrl` (https,
  public domain, like `send_webhook`).
- Writes each field as a `lead` memory; name, email, phone also go to `CustomerProfile`. Adds `lead_source`
  (the channel) and `lead_captured_at`. If `webhookUrl` is set, POSTs `lead.captured` with the fields.
- **CSV export:** Customers page button "Export leads (CSV)". New admin route
  `GET /workspaces/:workspaceId/customers/leads.csv` (optional date range): one row per customer with any `lead`
  memory; columns name, phone, email, one per lead key seen, captured date, employee. CSV cells escaped against
  formula injection (`=`, `+`, `-`, `@` prefixed).

### send_sms
- New: no SMS sending exists. Add SMS send to the Twilio and Telnyx telephony adapters (Messages API).
- Config: `from` (one of the workspace's phone numbers); for India, `dltEntityId`, `senderId` and `templates`
  (each: name, DLT template id, text with `{#var#}` placeholders as registered).
- Input: `body` (max 1000 chars) for non-Indian numbers; `template` (name) and `variables` for +91 numbers
  (owner's choice: both). To +91 without a matching template the tool refuses and tells the model which templates
  exist. Recipient follows the recipient rule above.
- Metered as a usage event (unit price like email); idempotency key `executionId`.

### send_whatsapp
- Sends a text to the current customer through the employee's WhatsApp channel. Inside the 24-hour window only;
  the provider's "more than 24 hours" error is returned to the model as is.
- Useful mainly from voice or web chat ("I'll WhatsApp you the link").

### end_call
- Voice only; refused elsewhere. Input: optional `goodbye` line. Speaks it, then calls the existing `hangUp`
  in `apps/api/src/voice/session.ts`.

### schedule_callback
- Stored as a `CalendarEvent` with a new `callbackPhone` column (the current customer's phone; never model
  input) and the employee. It shows on the calendar; `calendar_cancel` cancels it.
- Input: `date`, `time` (local), `reason`. Must be within the employee's working hours and in the future.
- A one-minute sweep (`callback-sweep`, like `meeting-reminders`, claiming the row first) places the call through
  the same code as `POST .../employees/:id/calls`, with the reason given to the employee as context. Voice-minute
  limits and suspension apply as for any outbound call.

### Dashboard
- Tools card: config forms for the new tools (workflow picker, phone number picker, lead fields, webhook URL).
- Calendar page: canceled events and callbacks marked.
- Customers page: the CSV export button.

## Phase 22: describe-the-agent generator

- Route: `POST /workspaces/:workspaceId/employees/generate`, admin. Body `{ description, answers? }`. Writes
  nothing. Rate-limited per workspace.
- One LLM call with structured output (tool-call style schema). The prompt includes the tool catalog (names,
  titles, descriptions, config shapes), knowledge source names and ids, connections available for integration
  tools, the employee languages, and the workspace's country conventions.
- Output: `name, description, role, personality, systemInstructions, goals, language, workingHours, escalation,
  tools: [{ name, config }], knowledgeSourceIds, channels, missing: string[]`.
- `channels` (my call) are suggested channel kinds, shown only for display with a link to the Channels card.
  Channels are not created: their settings (origins, WhatsApp number, email address) cannot be invented.
- Server validation: unknown tools dropped; configs parsed with `toolConfigSchemas`, invalid ones dropped and
  listed in `missing`; knowledge ids and connection ids kept only if in the workspace/organization; URLs and
  phone numbers are never invented (left empty, listed in `missing`).
- Usage metered and billed like other LLM calls, through the model router (task choice left to the builder).
- Dashboard: on the create-employee page, a "Describe your employee" Textarea and Generate button. The result
  fills the existing form; `missing` shows as an Alert with 2-3 follow-up questions whose answers regenerate.
  Create uses the existing create, tools and knowledge routes. The employee is a draft; nothing is published.
- Settled 2026-12-04 (owner approved): the generator uses the organization's `default` model-routing task (no new
  row on the AI models page); rate limit 10 generations per hour per workspace; suggested channels are a hint with
  a link only. The create page form has no tools or knowledge fields, so Create saves the employee first and then
  applies the suggested tools and knowledge sources through the existing routes.

## Phase 23: integrations with API keys

- New provider type `integration` in `PROVIDER_TYPES`, with catalog entries (credential fields, test call) on
  the existing Settings connections page. Credentials sealed as today.
- `ToolContext` gains a `credentials(connectionId)` hook returning the decrypted credentials of a connection that
  belongs to the organization and has the expected provider id; anything else throws.
- Each tool's config holds `connectionId` (picked from the org's connections of that vendor).

| Tool | Vendors | Credentials | Action |
|---|---|---|---|
| `crm_create_contact` | HubSpot | private app token | create or update contact by email/phone, add a note with the conversation summary |
| `payment_link` | Razorpay, Stripe | key id + secret / secret key | create a payment link for the current customer; config `currency`, `maxAmount`, optional fixed `amount` |
| `notify_team` | Slack, Teams | incoming webhook URL | post a message to the channel |
| `order_status` | Shopify, Shiprocket | shop domain + admin token / email + password | find an order by number or AWB **only if its email or phone matches the current customer** |
| `create_support_ticket` | Zendesk, Freshdesk | subdomain + email + token / domain + API key | create a ticket with the customer's contact and the summary |

- Payment amounts above `maxAmount` refused; amounts and currency stated back to the customer.
- Shiprocket's login token (10 days) cached per connection, refreshed on 401.
- Vendor tests use faked APIs like the existing provider tests.

## Testing

- Each tool: unit tests with the database (tenant isolation, current-customer limits, refusals) following
  `apps/api/src/tools.test.ts`.
- `run_workflow` loop guard, `schedule_callback` sweep (claims once), CSV escaping, generator validation with a
  fake model, vendor tools against fake APIs.
- Per the owner's preference, run only the relevant tests during work.

## Left to the builder

- Exact tool descriptions for the model, file layout within `packages/tools`, how service hooks are typed.
- Free-slot calculation details and slot length in `calendar_check_availability`.
- Which model-routing task the generator uses, and the rate-limit numbers.
- Unit price for SMS.
- UI layout of new config forms, within shadcn/ui.

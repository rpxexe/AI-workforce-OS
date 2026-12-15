# Phase F1: Channels Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship PR F1 of Phase F: widget logo/size, demo links, `@workforce/web`, Chat Sessions docs, SMS channel with
opt-outs, WhatsApp insights, broadcasts, sandbox QR test and WhatsApp calling over SIP.

**Architecture:** Everything reuses the existing channel pipeline (`apps/api/src/channels/service.ts`: `receive` ->
job -> `answerRecorded` -> `answer` -> `send`). Demo links and sandbox sessions are *virtual channel rows*: in-memory
`ChannelRow` objects with ids `demo:<linkId>` / `sandbox:<sessionId>`, resolved by one helper, so web chat, calls,
the inbox and logging need no parallel paths (`ChannelMessage.channelId` has no foreign key). SMS is a real
`EmployeeChannel` kind. Broadcasts are a minute sweep like `call-list-sweep`.

**Tech Stack:** Fastify, Prisma 7 (Postgres), node:test, Next.js 16 + shadcn/ui, zod, BullMQ schedules.

**Spec:** `docs/superpowers/specs/2026-12-14-channels-integrations-design.md` (read it first; this plan refines the
spec in one place: demo-link and sandbox messages carry a virtual `channelId` instead of null).

## Global Constraints

- Code outside the dashboard runs on Node type stripping: no enums, no parameter properties, relative imports end in `.ts`.
- Every tenant query filters on `organizationId` (and `workspaceId`) from `guards()` in `apps/api/src/auth.ts`.
- After changing `schema.prisma`, run `pnpm db:generate`. Migrations go in `packages/database/prisma/migrations/`,
  one folder per task, named `202612150900NN_<task>`; generate with `prisma migrate dev --create-only` on the local
  Docker Postgres if it is up, else write the SQL by hand. Never touch Neon.
- Dashboard: shadcn/ui components from `apps/dashboard/src/components/ui/` only, lucide icons, theme tokens; reuse
  `EmptyState`, `ErrorState`, `LoadingState`, `StatTile` from `components/states.tsx`. Read `apps/dashboard/AGENTS.md` first.
- Secrets sealed with `sealCredentials` / `openCredentials` (`@workforce/providers`), never returned by the API.
- Do not read `.env`; new variables go in `.env.example` with a one-line comment.
- Tests: `pnpm --filter @workforce/api test:file src/<file>.test.ts` (needs the local database); dashboard tests
  `pnpm --filter @workforce/dashboard test`. Before each commit: `pnpm typecheck` and `pnpm lint` pass.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A STOP sent in lower case or with punctuation ("stop.", " Stop ")** must still opt out: tested in Task 5.
2. **A broadcast relaunched or a sweep run twice in the same minute** must not send a recipient twice: tested in Task 8 (claim per recipient).
3. **A demo link whose employee was unpublished or paused** must show "not available", not a 500: tested in Task 2.
4. **An inbound SMS to a number with no SMS channel** (voice-only number) is acknowledged and ignored, with no reply: tested in Task 4.
5. **A sandbox message from an unbound phone after the 24 h binding expired** gets the "scan the code" line, not the old employee: tested in Task 9.

---

### Task 1: Widget logo and size

**Files:**
- Modify: `packages/shared/src/channel.ts` (`widgetAppearanceSchema`)
- Modify: `apps/api/src/channels/widget.js`
- Modify: `apps/dashboard/src/components/employees/widget-customize.tsx`
- Test: `apps/api/src/channels.test.ts` (web chat section)

**Interfaces:**
- Produces: `WidgetAppearance.logoUrl?: string` (https URL, max 500), `WidgetAppearance.size?: "compact" | "standard" | "large"`; `export const WIDGET_SIZES`.

- [ ] **Step 1: Write the failing test** `test("widget appearance: logo and size are saved and served")`: PUT the web_chat channel with `appearance: { logoUrl: "https://cdn.example.com/logo.png", size: "large" }`; `GET /chat/:key/config` returns them; `logoUrl: "http://x"` and `"javascript:alert(1)"` are refused with 400.
- [ ] **Step 2: Run it, expect FAIL** (unknown keys are stripped).
- [ ] **Step 3: Implement** the two schema fields (logo must start `https://`); in `widget.js` show the logo in the header (and on the button instead of the icon), and map size to panel width x height: compact 340x480, standard 380x600 (today's), large 440x720, capped by the viewport; add a logo URL `Input` and a size `ToggleGroup` to `widget-customize.tsx` (the preview already passes `look`).
- [ ] **Step 4: Run test, expect PASS.**
- [ ] **Step 5: Commit** `feat(widget): logo and size settings`.

### Task 2: Virtual channels and public demo links

**Files:**
- Create: `apps/api/src/channels/virtual.ts`
- Create: `apps/api/src/demo-links.ts` (routes)
- Create: `packages/shared/src/demo-link.ts` (schemas, types; export from `index.ts`)
- Modify: `packages/database/prisma/schema.prisma` (`DemoLink`, `Conversation.demoLinkId`)
- Modify: `apps/api/src/channels/webchat.ts` (`channelFor`), `apps/api/src/channels/service.ts` (`answerRecorded`, `findConversation` sets `demoLinkId`)
- Modify: `apps/api/src/app.ts` (register routes), `packages/shared/src/public-api.ts`, `apps/api/src/public/routes.ts`, `packages/sdk/src/index.ts`, `packages/sdk/src/types.ts`, `packages/sdk-python/workforce_sdk/__init__.py`
- Create: `apps/dashboard/src/components/employees/employee-demo-links.tsx`; Create: `apps/dashboard/src/app/(marketing)/try/[token]/page.tsx`
- Test: `apps/api/src/demo-links.test.ts`

**Interfaces:**
- Produces (virtual.ts): `export async function channelById(id: string): Promise<ChannelRow | null>` (real row or `demo:<id>`; Task 10 adds `sandbox:<id>`); `export async function webChatByKey(key: string): Promise<ChannelRow | null>` (real `web_chat` row by address, or a demo link when `key` starts `dl_`); `export function demoChannel(link: DemoLink, dashboardOrigin: string): ChannelRow` with `kind: "web_chat"`, `address: link.token`, `enabled: !revoked && !expired`, config `{ greeting: DEFAULT_CHAT_GREETING, allowedOrigins: [dashboardOrigin], requireIdentity: false, calls: link.voice, appearance: {} }`, `secret: link.secret`.
- Produces (schema): `DemoLink { id, organizationId, workspaceId, employeeId, token @unique ("dl_" + 24 random base64url chars), secret, label, voice Boolean @default(true), expiresAt DateTime?, maxConversationsPerDay Int @default(50), maxCallMinutesPerDay Int @default(30), revokedAt DateTime?, createdBy, createdAt }`; `Conversation.demoLinkId String?`.
- Produces (routes): `POST/GET /workspaces/:ws/employees/:id/demo-links` (admin to create, member to list), `DELETE .../demo-links/:linkId` (revoke, admin); `/v1`: `createDemoLink` POST `/v1/employees/{id}/demo-links`, `listDemoLinks` GET, `revokeDemoLink` DELETE `/v1/demo-links/{id}`, scope `employees:write` / `employees:read`. SDK `demoLinks.create/list/revoke`, Python `demo_links`.
- Produces (copy): `DEMO_BUSY = "This demo is busy, try again tomorrow"`, `DEMO_ENDED = "This demo link has ended"`.

- [ ] **Step 1: Write failing tests** in `demo-links.test.ts`:
  - `create, list and revoke a demo link (admin only)`: member POST -> 403; admin POST `{ label: "Website", voice: true }` -> 201 with `url` ending `/try/dl_...`; list shows it; DELETE then `POST /chat/<token>/session` -> 404 with `DEMO_ENDED`.
  - `a demo link chats with the published employee and tags the conversation`: session + message through `/chat/<token>/...` with the dashboard origin; the conversation has `demoLinkId` and the channel log row has `channelId === "demo:<id>"`; another origin -> 403.
  - `limits: conversations per day and per IP`: with `maxConversationsPerDay: 2`, the third new visitor session -> 429 `DEMO_BUSY`; six sessions from one IP in an hour -> the sixth 429.
  - `expired link and unpublished employee`: `expiresAt` in the past -> 404 `DEMO_ENDED`; employee paused -> config route returns `name: null` and messages get the existing "not available" error, never 500.
  - `call minutes cap`: with ended web calls on the link summing 30 minutes today, `POST /chat/<token>/call` -> 429 `DEMO_BUSY`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Schema + migration** `20261215090100_demo_links`; `pnpm db:generate`.
- [ ] **Step 4: Implement `virtual.ts`**, switch `channelFor` to `webChatByKey` and `answerRecorded` to `channelById`; demo limits checked in `channelFor` callers for session (new conversation count today where `demoLinkId` = link, and an in-memory per-IP window of 5/hour, `shortcut:` comment noting it is per process) and call (sum of `Call.durationSec` today for calls whose conversation has the link). `deliverAgentMessage` stays real-channel only (agents cannot reply into demo chats; note it in a comment).
- [ ] **Step 5: Implement routes, `/v1`, SDKs.** `DASHBOARD_URL` (exists? else add to `.env.example`) builds the link URL and the allowed origin.
- [ ] **Step 6: Dashboard:** `employee-demo-links.tsx` card on the employee page (create dialog: label, voice switch, expiry date optional; table of links with copy and revoke) and `/try/[token]` page: server component fetching `GET /chat/<token>/config`, showing the name or `DEMO_ENDED`, and embedding `<script src={API_URL + "/widget.js"} data-key={token} data-open="true">` full page.
- [ ] **Step 7: Run tests, expect PASS; typecheck, lint.**
- [ ] **Step 8: Commit** `feat(channels): public demo links`.

### Task 3: `@workforce/web` SDK and Chat Sessions docs

**Files:**
- Create: `packages/web/package.json` (`"name": "@workforce/web"`, `"type": "module"`, `exports` -> `dist/index.js`, build script with `tsc` or `esbuild` already in the repo; check root devDependencies), `packages/web/src/index.ts`, `packages/web/src/audio.ts`, `packages/web/README.md`
- Modify: `apps/api/src/channels/voice-client.js` (becomes `export`-free IIFE built from `packages/web/src/audio.ts`, or keep it hand-written and have `audio.ts` import nothing from it: pick the one that keeps ONE copy of the mu-law worklet code)
- Modify: `apps/api/src/channels/webchat.ts` (serve `GET /web.js`)
- Modify: `apps/dashboard/src/components/developer/developer-api.tsx` (Chat sessions guide + `@workforce/web` snippet), `packages/shared/src/public-api.ts` (summaries of `/v1/employees/{id}/messages`, `/messages/stream`, `/v1/conversations*`)
- Test: `packages/web/src/index.test.ts` (node:test with a faked `fetch`)

**Interfaces:**
- Produces: `export class WebSession { constructor(o: { widgetKey: string; apiUrl: string; customer?: { id: string; hash: string } }); chat(text: string, o?: { onToken?: (t: string) => void }): Promise<string>; call(o: { onState?: (s: "connecting" | "live" | "ended") => void; onLine?: (l: { speaker: "CUSTOMER" | "EMPLOYEE"; text: string }) => void }): Promise<{ mute(on: boolean): void; hangUp(): void }> }`. It uses `/chat/:key/session`, `/chat/:key/messages` (SSE) and `/chat/:key/call`.

- [ ] **Step 1: Write failing test** `WebSession.chat starts a session once and returns the streamed reply`: fake fetch answers session `{ token }` then an SSE body with two `token` frames and `done`; assert one session call, `Authorization: Bearer <token>` on the message call, returned text is the joined tokens, `onToken` called twice.
- [ ] **Step 2: Run** `node --test packages/web/src/index.test.ts`, expect FAIL.
- [ ] **Step 3: Implement** `WebSession` (chat via fetch + SSE parsing; `call` delegates to the audio module).
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Docs:** Chat sessions guide on the Developer page (start with a `customer`, reuse it to continue, stream, list/read conversations, hand off) and the OpenAPI summary updates.
- [ ] **Step 6: typecheck, lint; commit** `feat(web): @workforce/web SDK and chat sessions guide`.

### Task 4: SMS channel

**Files:**
- Modify: `packages/shared/src/channel.ts` (`CHANNEL_KINDS`, `MESSAGING_CHANNELS`, `CHANNEL_CAPABILITIES.sms = { label: "SMS", maxChars: 1600, inboundMedia: false }`, `channelConfigSchemas.sms`)
- Modify: `packages/telephony/src/types.ts` (`parseSms?`, `configureSmsWebhook?`), `twilio.ts`, `telnyx.ts`, `plivo.ts`, `exotel.ts`
- Create: `apps/api/src/channels/sms.ts` (sender + webhook routes); Modify: `apps/api/src/channels/service.ts` (`senderFor`), `apps/api/src/channels/routes.ts` (save: validate phone number, set webhook), `apps/api/src/app.ts`
- Modify: `apps/dashboard/src/components/employees/employee-channels.tsx` (SMS card), inbox/channel-log labels where channels are listed
- Test: `apps/api/src/sms-channel.test.ts`; parser unit tests in `apps/api/src/telephony-sms.test.ts` (no DB)

**Interfaces:**
- Produces: `channelConfigSchemas.sms = z.object({ phoneNumberId: z.string().min(1), dlt: z.object({ entityId, templateId }).optional() })`; the channel `address` is the number's E.164.
- Produces (telephony): `parseSms?(webhook: Webhook): { messageId: string; from: string; to: string; text: string } | null` (null: not an inbound message, e.g. a status callback); `configureSmsWebhook?(o: { number: string; providerNumberId: string; url: string }): Promise<void>` on Twilio (IncomingPhoneNumbers `SmsUrl`), Telnyx (messaging profile webhook) and Plivo (application `message_url`); Exotel has none: the card shows the URL.
- Produces (routes): `POST /sms/:provider` and `POST /sms/:provider/c/:connection` (connection-scoped like WhatsApp), signature checked with `verifyWebhook`; answers the provider's empty ack (Twilio `<Response/>`).
- Produces (service): `senderFor` returns an SMS `ChannelSender` that loads the `PhoneNumber` by `config.phoneNumberId` and calls `provider.sendSms` (throws `ChannelError` when the provider has no `sendSms`).

- [ ] **Step 1: Write failing parser tests** (`telephony-sms.test.ts`): for each of twilio, telnyx, plivo, exotel a fixture webhook -> `parseSms` returns `{ messageId, from: "+1555...", to: "+1555...", text }`; a Twilio status callback -> null.
- [ ] **Step 2: Write failing DB tests** (`sms-channel.test.ts`, fake model, fake telephony provider injected like `channels.test.ts` does):
  - `inbound SMS is answered by the employee on the same number`: save SMS channel on a Twilio number, post a signed webhook, wait for the job; the fake `sendSms` got the reply from the channel's number, a conversation with channel `sms` exists, two `ChannelMessage` rows (INBOUND ANSWERED, OUTBOUND SENT).
  - `long replies are split at 1600 characters`.
  - `an SMS to a number without an SMS channel is acknowledged and ignored` (200, no rows, no send).
  - `bad signature -> 403`; `another organization's connection cannot reach the number` (as the WhatsApp test does).
  - `saving the channel on a Vonage number is refused` with "This phone provider cannot send SMS".
- [ ] **Step 3: Run, expect FAIL.**
- [ ] **Step 4: Implement** shared schema, adapters' `parseSms` / `configureSmsWebhook`, routes (look up `EmployeeChannel` by `kind_address` `sms` + `to`), sender, save hook (calls `configureSmsWebhook` when present; a failure is returned as a warning on the save response, not an error).
- [ ] **Step 5: Dashboard SMS card:** pick one of the employee's numbers whose provider can send SMS (Select), optional DLT fields, and the webhook URL shown for Exotel.
- [ ] **Step 6: Run tests, expect PASS; typecheck, lint.**
- [ ] **Step 7: Commit** `feat(channels): SMS channel on every provider that sends SMS`.

### Task 5: Opt-outs

**Files:**
- Modify: `packages/database/prisma/schema.prisma` (`OptOut`)
- Create: `packages/shared/src/opt-out.ts` (keyword parser; export from `index.ts`)
- Modify: `apps/api/src/channels/service.ts` (`answer`: handle keywords before the model; `send`: refuse opted-out SMS), `apps/api/src/sms.ts` (`send_sms` tool refuses opted-out numbers)
- Test: `apps/api/src/opt-out.test.ts` (parser, no DB) and cases in `sms-channel.test.ts`

**Interfaces:**
- Produces (schema): `OptOut { organizationId, phone, channel ("sms" | "whatsapp"), sourceMessageId String?, createdAt; @@id([organizationId, phone, channel]) }`.
- Produces: `export function optOutKeyword(text: string, channel: "sms" | "whatsapp"): "stop" | "start" | null` — trims, strips trailing punctuation, case-insensitive, whole message only. SMS stop words: STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT; start: START, UNSTOP. WhatsApp stop: STOP, UNSUBSCRIBE; start: START.
- Produces: `export async function optedOut(organizationId: string, phone: string, channel: "sms" | "whatsapp"): Promise<boolean>` in `apps/api/src/opt-outs.ts`.
- Copy: SMS stop confirmation `"You're unsubscribed and won't get more messages from us. Reply START to subscribe again."`; start: `"You're subscribed again."` (WhatsApp uses the same copy).

- [ ] **Step 1: Failing parser tests:** `"stop"`, `" Stop. "`, `"STOPALL"` -> stop (sms); `"please stop calling"` -> null; `"END"` -> null for whatsapp, stop for sms; `"start"` -> start.
- [ ] **Step 2: Failing DB tests:** `SMS STOP opts the number out of every SMS in the organization` (STOP to number A -> one confirmation, no model call; then an inbound on number B of the same org gets no AI reply, recorded REJECTED "opted out"; `send_sms` to that phone throws; a WhatsApp message from the same phone is still answered); `START opts back in`; `a WhatsApp STOP blocks broadcasts only` (row channel whatsapp; normal replies continue) — the broadcast side is asserted in Task 8.
- [ ] **Step 3: Run, expect FAIL.**
- [ ] **Step 4: Schema + migration `20261215090200_opt_outs`, `pnpm db:generate`; implement.**
- [ ] **Step 5: Run, expect PASS; commit** `feat(channels): SMS and WhatsApp opt-outs`.

### Task 6: WhatsApp insights

**Files:**
- Modify: `packages/database/prisma/schema.prisma` (`ChannelMessage.template String?`), `apps/api/src/channels/service.ts` (`send` writes `template: context.template?.name`)
- Create: `apps/api/src/whatsapp-insights.ts`; `packages/shared/src/insights.ts` or new `whatsapp.ts` (types); `/v1` route in `public-api.ts` + `public/routes.ts` (scope `analytics:read`)
- Create: `apps/dashboard/src/components/analytics/whatsapp-insights.tsx` (tab on Analytics, and the same component on the employee's WhatsApp card filtered by employee)
- Test: `apps/api/src/whatsapp-insights.test.ts`

**Interfaces:**
- Produces: `GET /workspaces/:ws/whatsapp/insights?from&to&employeeId` and `GET /v1/whatsapp/insights` -> `WhatsAppInsights = { sent, delivered, read, failed, replied: number; rates: { delivered, read, replied: number /* 0..1 of sent */ }; topErrors: { error: string; count: number }[] /* max 5 */; byTemplate: { template: string; sent, delivered, read, replied, failed: number }[] }`. "sent" counts outbound rows with status SENT, DELIVERED, READ or FAILED-after-send; "replied": distinct outbound messages followed by an inbound from the same `to` on the same channel within 24 h. Range max 92 days.

- [ ] **Step 1: Failing test** seeding rows directly: 4 outbound (2 READ, 1 DELIVERED, 1 FAILED "131026"), 1 inbound reply 2 h after a READ one, one template row `order_update`; assert counts, rates (`read: 0.5`, `replied: 0.25`), `topErrors[0].error === "131026"`, `byTemplate` has `order_update`; another workspace's rows not counted.
- [ ] **Step 2: Run, FAIL. Step 3: migration `20261215090300_message_template`, implement (one SQL query with FILTER clauses). Step 4: PASS. Step 5: dashboard tab with `StatTile`s and a by-template table. Step 6: commit** `feat(whatsapp): delivery, read and reply insights`.

### Task 7: Broadcast pricing and templates (shared)

**Files:**
- Create: `packages/shared/src/broadcast.ts` (schemas, types, `META_TEMPLATE_PRICES`, `estimateBroadcast`; export from `index.ts`)
- Create: `apps/api/src/whatsapp-templates-list.ts` (list approved templates from Meta / Twilio Content API / Telnyx)
- Test: `apps/api/src/broadcast-shared.test.ts` (no DB)

**Interfaces:**
- Produces: `TEMPLATE_CATEGORIES = ["marketing", "utility", "authentication"] as const`; `META_TEMPLATE_PRICES: { updated: "2026-12-01"; source: string; byCountry: Record<string /* dial code like "91" */, Record<TemplateCategory, number /* USD */>>; fallback: Record<TemplateCategory, number> }` filled from Meta's rate card for at least IN, US, GB, AE, SA, BR, ID, MX, DE, plus `fallback` = Meta's "Other" row (builder copies the current numbers and the URL).
- Produces: `estimateBroadcast(phones: string[], category: TemplateCategory, markup: number, flatPrice: number | null): { recipients: number; costUsd: number; byCountry: { code: string; count: number; usd: number }[] }` (longest dial-code prefix match; `flatPrice` overrides the table).
- Produces: `listTemplates(channel: ChannelRow): Promise<{ name: string; language: string; category: TemplateCategory | null; body: string; variables: number; contentSid?: string }[] | null>` (null: the provider cannot list them; only APPROVED ones).
- Produces: `createBroadcastSchema = z.object({ employeeId, name: max 80, template: { name, language, category, contentSid? }, mapping: z.array(z.union([z.object({ column: dataKey }), z.object({ text: max 300 })])).max(10), recipients: z.array(z.object({ phone, data: rowData })).min(1).max(10_000), defaultCountryCode })`.

- [ ] **Step 1: Failing tests:** `estimateBroadcast` with `["+919812345678", "+14155550100", "+999123"]` marketing -> per-country rows and the fallback for 999; markup 0.2 multiplies; flat price overrides. `listTemplates` per provider against faked HTTP returns only approved ones with category.
- [ ] **Step 2: FAIL. Step 3: implement. Step 4: PASS. Step 5: commit** `feat(broadcasts): template prices and template listing`.

### Task 8: Broadcasts backend

**Files:**
- Modify: `packages/database/prisma/schema.prisma` (`Broadcast`, `BroadcastRecipient`)
- Create: `apps/api/src/broadcasts.ts` (routes), `apps/api/src/broadcast-sweep.ts`
- Modify: `apps/api/src/app.ts` (schedule `{ id: "broadcast-sweep", cron: "* * * * *" }`), `apps/api/src/channels/service.ts` (`receive`: mark the latest SENT/DELIVERED/READ recipient for that phone + channel employee as REPLIED; `delivery`: copy status to the recipient by `channelMessageId`), `apps/api/src/billing/meter.ts` (new usage kind), `.env.example` (`BILLING_PRICE_WHATSAPP_TEMPLATE`)
- Modify: `packages/shared/src/developer.ts` (`API_SCOPES` add `messages:read`, `messages:write`), `public-api.ts`, `public/routes.ts`, SDKs (`broadcasts.create/list/get`, Python `broadcasts`)
- Test: `apps/api/src/broadcasts.test.ts`

**Interfaces:**
- Consumes: `estimateBroadcast`, `listTemplates`, `createBroadcastSchema` (Task 7); `optedOut` (Task 5); `InvalidNumber` (Phase E).
- Produces (schema): `Broadcast { id, organizationId, workspaceId, employeeId, name, template Json, mapping Json, status String @default("DRAFT") /* DRAFT|SENDING|PAUSED|DONE|CANCELED */, pauseReason String?, estimatedCostUsd Float, dailyLimit Int, counts via recipients, createdBy, createdAt, startedAt?, finishedAt? }`; `BroadcastRecipient { id, broadcastId, organizationId, phone, data Json, status String @default("QUEUED") /* QUEUED|SENDING|SENT|DELIVERED|READ|REPLIED|FAILED|SKIPPED */, skipReason String?, channelMessageId String? @unique, error String?, sentAt DateTime?; @@unique([broadcastId, phone]); @@index([broadcastId, status]) }`.
- Produces (routes): `POST /workspaces/:ws/broadcasts/estimate` (body: employeeId, phones, category) -> estimate; `GET .../broadcasts/templates?employeeId` -> `listTemplates`; `POST .../broadcasts` (admin, creates DRAFT with recipients, skipping invalid/opted-out/duplicate with `skipReason`); `POST .../broadcasts/:id/launch|pause|resume|cancel`; `GET .../broadcasts`, `GET .../broadcasts/:id` (counts per status). `/v1`: `POST /v1/broadcasts` (creates and launches; idempotent), `GET /v1/broadcasts`, `GET /v1/broadcasts/{id}`.
- Produces (sweep): `runBroadcasts(send: (channel: ChannelRow, to: string, text: string, template: WhatsAppTemplateSend, ctx) => Promise<{ error: string | null; channelMessageId: string | null; code: string | null }>, log, { now }): Promise<{ sent: number }>`. Per SENDING broadcast: `limit = dailyLimit - recipients sent in the last 24 h by this channel` (all broadcasts of the channel), capped at 80 per tick; claim with `UPDATE ... SET status='SENDING' WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED)`; re-check opt-out before each send; fill variables from `mapping`; on error codes `131048, 131056, 130429, 131049` set broadcast PAUSED with `pauseReason` and return the claimed rest to QUEUED; DONE when nothing QUEUED/SENDING is left.
- Produces: `dailyLimit` at launch = Meta tier from `GET /<phoneNumberId>?fields=messaging_limit_tier` (TIER_250 -> 250, TIER_1K -> 1000, TIER_10K, TIER_100K, TIER_UNLIMITED -> 1_000_000) for Meta channels; else 250.
- Produces (meter): usage rows `kind 'provider'`, `providerType 'whatsapp_template'`, for outbound whatsapp `ChannelMessage` with `template` not null, status not FAILED/PENDING, whose channel config has no `connectionId`; price = `BILLING_PRICE_WHATSAPP_TEMPLATE` if set, else the table price by recipient country for the template category stored on the broadcast (non-broadcast template sends: utility). Add `whatsappTemplatePerSend: number | null` to `UnitPrices`; cost per country is computed in TS before insert if SQL gets unwieldy (builder's call).

- [ ] **Step 1: Failing tests** (fake WhatsApp provider):
  - `create skips invalid, opted-out and duplicate numbers` (skipReason values `invalid_number`, `opted_out`, `duplicate`).
  - `the sweep sends within the daily limit and never twice`: dailyLimit 3, 5 recipients, run the sweep twice concurrently (`Promise.all`) -> exactly 3 sends, no phone twice; next day (`now` + 24 h) the other 2.
  - `variables are filled from the mapping` (column and fixed text, in order).
  - `a Meta quality error pauses the broadcast` (code 131048 on the 2nd send -> PAUSED, `pauseReason` set, remaining QUEUED); `resume` continues.
  - `an opt-out after launch is respected` (WhatsApp STOP between ticks -> SKIPPED `opted_out`).
  - `delivery receipts and replies update recipients` (READ receipt -> READ; inbound from that phone -> REPLIED, and the employee answers it as a normal conversation).
  - `platform-number template sends are metered; own-connection sends are not` (run `meter`, check `UsageEvent`).
  - `/v1/broadcasts` needs `messages:write`; idempotent replay returns the same broadcast.
- [ ] **Step 2: FAIL. Step 3: schema + migration `20261215090400_broadcasts`, `pnpm db:generate`. Step 4: implement routes, sweep, receive/delivery hooks, meter, `/v1`, SDKs. Step 5: PASS; typecheck, lint. Step 6: commit** `feat(broadcasts): WhatsApp broadcasts with tier limits, opt-outs and billing`.

### Task 9: Broadcasts dashboard

**Files:**
- Create: `apps/dashboard/src/app/(app)/calls/broadcasts/page.tsx` (or a "Broadcasts" tab next to call lists on the Calls page: follow how call lists are reached today), `apps/dashboard/src/components/broadcasts/new-broadcast.tsx`, `broadcast-list.tsx`, `broadcast-detail.tsx`
- Test: `apps/dashboard/src/components/broadcasts/mapping.test.ts`

**Interfaces:**
- Consumes: Task 8 routes; CSV parsing as `components/calls/new-call-list.tsx` does it (extract its parser to a shared helper if it is inline, do not copy it).
- Produces: `fillPreview(body: string, mapping: Mapping[], row: Record<string, string>): string` in `components/broadcasts/mapping.ts`.

- [ ] **Step 1: Failing test** `fillPreview("Hi {{1}}, order {{2}}", [{column:"name"},{text:"#42"}], {name:"Asha"}) === "Hi Asha, order #42"`; a missing column leaves `{{1}}` visible.
- [ ] **Step 2: FAIL. Step 3: implement wizard** (employee -> template Select from `/broadcasts/templates` or manual name/language/category when null -> CSV upload -> map each `{{n}}` to a column or text -> three filled previews -> estimate with per-country breakdown and the skipped counts -> Launch), list with status `Badge` and `Progress`, detail with counts, pause/resume/cancel, pause reason in an `Alert`. **Step 4: PASS; dashboard typecheck, lint. Step 5: commit** `feat(broadcasts): dashboard`.

### Task 10: WhatsApp sandbox QR test

**Files:**
- Modify: `packages/database/prisma/schema.prisma` (`WhatsAppSandboxCode`, `WhatsAppSandboxSession`)
- Create: `apps/api/src/whatsapp-sandbox.ts`; Modify: `apps/api/src/channels/routes.ts` (`receive`: before the channel lookup, if Twilio + platform account + `inbound.address === TWILIO_WHATSAPP_SANDBOX_NUMBER`, hand to the sandbox), `apps/api/src/channels/virtual.ts` (`sandboxChannel`), `.env.example`
- Create: `apps/dashboard/src/components/employees/whatsapp-sandbox.tsx` (QR via an installed QR lib if present; else add `qrcode.react` with `pnpm add --filter @workforce/dashboard`)
- Test: `apps/api/src/whatsapp-sandbox.test.ts`

**Interfaces:**
- Produces (schema): `WhatsAppSandboxCode { code @id (6 chars, A-Z2-9), organizationId, workspaceId, employeeId, userId, expiresAt }`; `WhatsAppSandboxSession { id, phone @unique, organizationId, workspaceId, employeeId, expiresAt }` (a new binding replaces the phone's old one).
- Produces: `POST /workspaces/:ws/employees/:id/whatsapp-sandbox` (member) -> `{ number, joinText, joinUrl: "https://wa.me/<digits>?text=join%20<words>", testText: "test <code>", testUrl, expiresAt }`; 404 when the env is unset. `sandboxChannel(session): ChannelRow` with `id: "sandbox:<session.id>"`, `kind: "whatsapp"`, `address: sandbox number`, config `{ provider: "twilio", number }`.
- Copy: unbound `"Scan the code in your dashboard first to test an AI employee here."`; bound `"Connected to <employee name> for 24 hours. Say hi!"`.

- [ ] **Step 1: Failing tests:** `test <code>` from a phone binds it and replies with the bound copy; the next message is answered by that employee (conversation in its workspace, `ChannelMessage.channelId` = `sandbox:<id>`); an expired code or a message from an unbound phone gets the unbound copy and no model call; after `expiresAt` the phone is unbound (Review Focus 5); a second code from another org rebinds the phone; endpoint 404 without env.
- [ ] **Step 2: FAIL. Step 3: schema + migration `20261215090500_whatsapp_sandbox`; implement. Step 4: PASS. Step 5: dashboard card (two QR codes, steps, hidden on 404). Step 6: commit** `feat(whatsapp): QR test through the Twilio sandbox`.

### Task 11: WhatsApp calling over SIP

**Files:**
- Modify: `packages/shared/src/channel.ts` (Meta WhatsApp config gains `calling`), `packages/channels/src/whatsapp-meta.ts` (`enableCalling`), `apps/api/src/channels/routes.ts` (save hook), `apps/api/src/voice/routes.ts` (mark `via: "whatsapp"`), `packages/database/prisma/schema.prisma` (`Call.via String?` if `Call` has no such field; check first), `apps/dashboard/src/components/employees/employee-channels.tsx`
- Test: `apps/api/src/whatsapp-calling.test.ts`

**Interfaces:**
- Produces: Meta config `calling?: { enabled: boolean; sipProvider: "twilio" | "telnyx"; phoneNumberId: string }` (the `PhoneNumber` row id whose employee answers); sealed SIP password stored in the channel's sealed field (add `EmployeeChannel.secretsSealed String?` if no sealed slot exists).
- Produces: `enableCalling(o: { phoneNumberId: string; sipUri: string; enabled: boolean }): Promise<{ sipPassword: string | null }>` on the Meta provider: `POST /<phoneNumberId>/settings` with `{ calling: { status: "ENABLED" | "DISABLED", sip: { status: "ENABLED", servers: [{ hostname, port }] } } }` (builder confirms the exact body against Meta's call-settings and SIP docs at build time and records the doc date in a comment).
- Produces: the SIP URI per provider: Twilio `sip:<e164>@<TWILIO_SIP_DOMAIN>` (a SIP domain whose voice URL is our inbound voice webhook; env `TWILIO_SIP_DOMAIN`), Telnyx the number's SIP connection host (env `TELNYX_SIP_HOST` or from the connection). Inbound SIP from Meta is recognized by its `From`/header domain (`*.whatsapp.net`/Meta's documented SIP host) and the call row gets `via: "whatsapp"`.

- [ ] **Step 1: Failing tests:** saving `calling.enabled` on a Meta channel sends the settings request to a faked Graph API with the right SIP URI and stores the sealed password (never returned in the GET); turning it off sends DISABLED; an inbound Twilio voice webhook whose `From` is `sip:+15551234567@<meta sip host>` to the configured number starts the normal voice session and the call has `via: "whatsapp"`; Twilio/Telnyx WhatsApp channels cannot enable calling (400).
- [ ] **Step 2: FAIL. Step 3: implement (+ migration `20261215090600_whatsapp_calling` if fields were added). Step 4: PASS. Step 5: dashboard: calling switch, provider and number Select on the Meta WhatsApp card, with an `Alert` listing the manual steps the provider API cannot do and the Meta requirements (Cloud API, verified, 2,000/day; test numbers exempt). Step 6: commit** `feat(whatsapp): calls from WhatsApp over SIP`.

### Task 12: Docs, full verification, PR

**Files:**
- Modify: `docs/STATUS.md` (Phase F1 row: what was built, what was tested, what is untested live: SMS on each provider, sandbox, WhatsApp calling on a production number), `docs/ARCHITECTURE.md` (virtual channels, SMS channel, broadcasts, opt-outs, demo links), `docs/DECISIONS.md` (virtual channel ids; opt-out reach per channel org-wide; broadcast billing; SIP over WebRTC; Genesys deferred)

- [ ] **Step 1:** Local Docker Postgres up; `pnpm --filter @workforce/database exec prisma migrate deploy` applies Phase E and F1 migrations locally.
- [ ] **Step 2:** Run `pnpm --filter @workforce/api test:file` on every new test file and on `channels.test.ts`, `call-lists.test.ts`, `billing.test.ts`, `developer.test.ts`; then `pnpm --filter @workforce/dashboard test`. Expected: all pass. Record counts in STATUS.
- [ ] **Step 3:** `pnpm typecheck` and `pnpm lint` pass.
- [ ] **Step 4:** Update the three docs; commit `docs: Phase F1 channels`.
- [ ] **Step 5:** Ask the owner before pushing and opening the PR (base `main`; note it contains Phase E's commit until #E is merged).

# Phase F: channels and integrations (design)

Date: 2026-12-14. Phase F of the OmniDimension parity roadmap (`~/.claude/plans/plan-all-the-things-snuggly-valiant.md`,
sections 6 and 7). Branch `feat/channels` from `feat/campaigns` (b7b9c00, Phase E, not merged yet).

## Intent

Match OmniDimension's channel and integration list and do better, so a customer never has to leave the platform to
reach leads on WhatsApp, SMS or the web, or to wire the AI employee into the tools they already use. The product is an
AI Workforce OS, not a calling vendor: every item reuses the existing channel model, the delivery framework (F4,
`apps/api/src/destinations.ts`), the calendar tools and the public API, instead of adding a parallel system.

## Goals

Two PRs, each merged on its own (owner's choice, 2026-12-14).

**PR F1, channels** (branch `feat/channels`)

1. Web chat widget: a logo and a size setting (the rest of the appearance exists in `widgetAppearanceSchema`).
2. `@workforce/web`: a small browser SDK (`WebSession`) for voice and chat on a customer's own site, built on the
   existing browser call (`voice-client.js`, `WebCall`) and the widget session endpoints.
3. Public demo link per employee: a shareable page where anyone can chat with and call the employee (published
   version). Rate-limited, can expire, can be revoked; its calls and chats show in the dashboard like any other.
4. Chat Sessions API docs: the existing `/v1/employees/{id}/messages` and `/v1/conversations` routes, documented as
   chat sessions (a guide on the Developer page and better OpenAPI descriptions). No new routes.
5. WhatsApp insights: sent, delivered, read, replied and failed rates per employee and per template, over a date
   range. The statuses are already stored on `ChannelMessage` (`service.delivery`), so this is a query and a card.
6. WhatsApp broadcasts: pick an approved template, a contact list (CSV, same parser as call lists) and column ->
   template variable mapping; see the estimated cost before launch; send within the number's Meta messaging tier
   limit; replies land on the employee's WhatsApp channel and the employee answers them as normal conversations.
7. WhatsApp QR test: a QR code in the dashboard that opens the platform's Twilio WhatsApp sandbox, so anyone can try
   an employee on WhatsApp in a minute without their own number.
8. SMS channel: inbound SMS answered by the employee, with conversations in the inbox, on every provider whose
   adapter has `sendSms` (Twilio and SignalWire through the Twilio adapter, Telnyx, Plivo, Exotel). Vonage and
   Omnidimension stay without SMS.
9. WhatsApp calling: a customer taps "call" in WhatsApp and talks to the AI employee. Meta sends the call over SIP to
   the organization's Twilio or Telnyx SIP endpoint, which reaches our existing voice session. Built and tested on a
   Meta public test number; the owner gets a qualifying business number later (Cloud API, verified, messaging limit
   of 2,000 or more a day). User-initiated calls only.

**PR F2, integrations** (branch `feat/integrations`, from F1)

10. Cal.com and Calendly: connected per workspace like Google Calendar, and used by the same calendar tools (busy
    times block slots; bookings are copied there).
11. Google Sheets: a lookup tool during the call (find a row by a column value, return the row), and a sheet as a
    call-list source (instead of uploading a CSV).
12. Instantly and Zoho Bigin as delivery targets (post-call, workflows, alerts).
13. Web search tool for the employee, with a 24 h cache.
14. Ready-made templates for Zapier, Make, n8n and GoHighLevel: signed webhooks and the API, documented with
    copy-paste setups.

## Non-goals

- Genesys (no sandbox to test against; stays a placeholder in the integrations list, "coming soon").
- Business-initiated WhatsApp calls (need the customer's call permission and are billed per minute by Meta).
- WhatsApp calling over WebRTC (we use Meta's SIP option instead).
- Our own Google OAuth app for Sheets (sheets are read through their share link or an Apps Script URL, the same
  choice as the Phase B Sheets delivery).
- A visual broadcast designer, A/B broadcasts, scheduled recurring broadcasts.
- SMS on Vonage or Omnidimension.

## Anti-goals

- A second channel model: SMS must be an `EmployeeChannel` kind like WhatsApp and email, answered by the same
  agent runtime and visible in the same inbox, not a separate SMS screen.
- Broadcasts that can get a customer's WhatsApp number banned: sending must stay inside the tier limit and stop on
  Meta's quality or rate errors, whatever the user asks.
- A public demo link that becomes a free, unlimited AI phone line for strangers: limits are on by default.
- New paid-extra feeling: everything works on every plan, metered like existing calls and messages.

## Constraints

- CLAUDE.md rules: Node type stripping outside the dashboard, `organizationId` from `guards()`, shadcn/ui only, lucide
  icons, theme tokens, `pnpm db:generate` after schema changes, migrations written by hand when no local database.
- Tests run against the local Docker Postgres, never Neon (memory: dev-database-local-only).
- Secrets (API keys, tokens, sheet links that grant access) are sealed with `sealCredentials` and never returned.
- Outbound requests to user-given URLs go through the existing SSRF guard (`packages/tools/src/net.ts`).
- Every feature that a developer might automate gets its `/v1` route, SDK method and Python method where it makes
  sense (roadmap rule F6): broadcasts (create, list, status) and demo links (create, revoke). Insights are read in the
  dashboard and over `/v1` (read scope).

## Approaches considered

1. **One branch, one PR.** Matches the plan's one PR per phase. Rejected: as large as Phases A-D together, hard to
   review, one broken item blocks all.
2. **Two PRs, channels then integrations.** Picked by the owner. The halves share almost no code; each can be tested
   and merged alone.
3. **One PR per item.** Rejected: 12 migrations and 12 rounds of status-doc updates and rebases cost more than they
   save.

For WhatsApp calling specifically: WebRTC media against Meta's Graph API signaling was rejected (new audio stack, ICE,
DTLS-SRTP, Opus); SIP into Twilio or Telnyx reuses the voice path we already run (owner agreed 2026-12-14).

## Design, PR F1

### 1. Widget logo and size

`widgetAppearanceSchema` gains `logoUrl` (https URL, shown in the header and, when set, on the chat button instead of
the icon) and `size` (`"compact" | "standard" | "large"`, panel width and height presets). `widget.js` and the
dashboard's `widget-customize.tsx` preview both read them. The logo is a URL, not an upload (no new storage path).

### 2. `@workforce/web`

New package `packages/web` (TypeScript, ESM, built to plain JS for npm and served too as `GET /web.js`). It exposes:

```ts
const session = new WebSession({ widgetKey, apiUrl, customer? /* { id, hash } when identity is required */ });
await session.chat("Hi");                 // returns the reply; streams with onToken
const call = await session.call({ onState, onLine });  // browser voice call
call.mute(true); call.hangUp();
```

It talks to the existing widget session and web-call endpoints (`apps/api/src/channels/webchat.ts`), so it obeys the
channel's allowed origins, identity rule, the `calls` switch and the 5-call limit. The audio code moves from
`voice-client.js` into the package; `voice-client.js` becomes the built file, so the widget and the SDK share one copy.

### 3. Public demo link

New model `DemoLink` (organization, workspace, employee, `token` (random, unique), `label`, `expiresAt` nullable,
`maxConversationsPerDay` (default 50), `maxCallMinutesPerDay` (default 30), `voice` on/off, `revokedAt`,
`createdBy`). Admins create, list and revoke links on the employee page (a "Share demo" card) and over `/v1`.

The page lives on the dashboard at `/try/[token]` (marketing layout, no sign-in): the employee's name, a chat panel
and, when `voice` is on, a call button. It uses the published version, its tools work as on any other channel, and conversations are tagged with the link so the dashboard shows
"Demo link: <label>" on them. Limits are counted per link per UTC day; past a limit the page says "This demo is busy,
try again tomorrow". Each visitor IP also gets at most 5 conversations an hour. Expired or revoked links show
"This demo link has ended".

The API side reuses the web chat service and `WebCall`, but `DemoLink` stays outside `EmployeeChannel` (that table
allows one `web_chat` row per employee). Its messages are `ChannelMessage` rows with channel `web_chat` and
`channelId` null, and `Conversation` gains a nullable `demoLinkId`, so the inbox and analytics show them as web chat
with a "Demo link: <label>" tag. The existing widget preview page `GET /chat/:key/demo` stays as it is. (Builder's
call, check.)

### 4. Chat Sessions API docs

A "Chat sessions" guide on the Developer page: start a session by sending a message with a `customer` id, keep
context by reusing it, stream replies, list and read conversations, hand off to a person. OpenAPI summaries and
descriptions of those routes are improved. No route changes.

### 5. WhatsApp insights

`GET /workspaces/:ws/whatsapp/insights?from&to&employeeId?` and `GET /v1/whatsapp/insights` return counts and rates
from `ChannelMessage` (channel `whatsapp`, outbound): sent, delivered, read, failed (with the top error reasons), and
replied (an inbound message from the same customer within 24 h of an outbound one). Split by template when the
message was a template send (the template name is stored on the row: new nullable column `ChannelMessage.template`).
Shown as an "Insights" tab on the WhatsApp card of the employee and on Analytics.

### 6. WhatsApp broadcasts

New models `Broadcast` (organization, workspace, employee (the WhatsApp channel's owner), name, template name and
language, variable mapping (template variable -> CSV column or fixed text), status `DRAFT | SENDING | PAUSED | DONE |
CANCELED`, counts, `estimatedCostUsd`, `createdBy`, timestamps) and `BroadcastRecipient` (broadcast, phone, data
(the row), status `QUEUED | SENT | DELIVERED | READ | REPLIED | FAILED | SKIPPED`, `channelMessageId`, error).

**Templates:** read from the provider where its API lists them with their category and approval status (Meta
message templates, Twilio Content API, Telnyx WhatsApp templates), refreshed when the wizard opens. If the provider
cannot list them, the user types name, language and category, as in the `send_whatsapp` tool settings today
(builder's call, check).

Flow in the dashboard (Calls > a new "Broadcasts" tab, or WhatsApp section of the employee; builder picks the place
that fits the nav): upload CSV -> map columns -> preview three filled messages -> cost estimate -> launch.

- **Cost:** per-country Meta template prices for the template's category (marketing, utility, authentication) from
  a price table in `packages/shared` (dated, with a link to Meta's rate card), counted by the recipients' country
  codes. Shown as an estimate.
- **Sending protection:** a sweep sends at most the number's tier limit per rolling 24 h (tier read from Meta's
  phone number API when the channel is Meta, else a per-channel setting, default 250), skips numbers in the
  organization's invalid-number list (Phase E) and numbers that opted out of WhatsApp (see Opt-outs below), and pauses the whole broadcast on Meta errors that signal quality or rate trouble (131048, 131056,
  130429, 131049) with the reason shown.
- **Billing (owner, 2026-12-14):** template sends from platform-account numbers (`connectionId` null) are metered
  as a new usage kind `whatsapp_template`, priced from the same per-country Meta price table plus `BILLING_MARKUP`
  (optional override `BILLING_PRICE_WHATSAPP_TEMPLATE`, a flat USD price per message). Sends through the
  organization's own connection are not billed by us. The broadcast's estimate shows what the organization will be
  charged.
- **Replies:** come in on the employee's WhatsApp channel as usual; the employee answers them. The recipient row is
  marked REPLIED (feeds insights).
- **API:** `POST /v1/broadcasts` (JSON recipients), `GET /v1/broadcasts`, `GET /v1/broadcasts/{id}`, scope
  `messages:write` / `messages:read` (builder adds the scopes if they do not exist); SDK `broadcasts.*`.

### 7. WhatsApp QR test

Env: `TWILIO_WHATSAPP_SANDBOX_NUMBER`, `TWILIO_WHATSAPP_SANDBOX_JOIN` (the sandbox's "join <words>" text), on the
platform's Twilio account. The employee's WhatsApp card shows "Test on WhatsApp" with:

1. a QR to `https://wa.me/<sandbox>?text=join%20<words>` (Twilio requires this first message), then
2. a second QR / link with the text `test <code>`, where `<code>` is a 6-character code bound to the employee and
   the signed-in user, valid 15 minutes.

When the sandbox receives `test <code>` from a phone, that phone is bound to the employee for 24 h (new small table
`WhatsAppSandboxSession`: phone, employee, organization, workspace, expiresAt). Messages from bound phones are
answered by that employee through the normal pipeline. They are `ChannelMessage` rows with channel `whatsapp` and
`channelId` null, belong to the bound employee's organization and workspace, show in its inbox and count toward its
usage like any message (builder's call, check); other sandbox messages get a one-line "Scan the code in your
dashboard first". Hidden when the env is not set.

### 8. SMS channel

- `CHANNEL_KINDS` and `MESSAGING_CHANNELS` gain `sms` (max 1600 chars per message, splitting as WhatsApp does).
- Config: `{ phoneNumberId }`, one of the workspace's `PhoneNumber` rows whose provider can send SMS. The address
  is the number in E.164. The same number can carry voice and SMS.
- Inbound: a webhook per provider (`POST /sms/:provider`), signature-checked with the adapter's existing
  `verifyWebhook`; each adapter gains `parseSms(webhook) -> InboundMessage`. Setting the number's SMS webhook at the
  provider is done when the channel is saved, where the provider API allows it (Twilio, Telnyx, Plivo), else the
  card shows the URL to paste (Exotel).
- Outbound replies: a `ChannelSender` for `sms` that calls the provider's `sendSms`; DLT values (India) come from the
  channel config when set.
- STOP / UNSUBSCRIBE / START are honoured (see Opt-outs below).
- Inbox, conversation view and channel log show SMS like WhatsApp.

### Opt-outs (SMS and WhatsApp)

Owner, 2026-12-14: an opt-out reaches the whole organization, per channel. New table `OptOut` (organization, phone
E.164, channel `sms | whatsapp`, source message id, createdAt; unique on organization + phone + channel), like
Phase E's `InvalidNumber`. An inbound STOP / STOPALL / UNSUBSCRIBE / CANCEL / END / QUIT (SMS) or STOP /
UNSUBSCRIBE (WhatsApp) adds the row and gets one confirmation; START / UNSTOP removes it. An SMS opt-out blocks
every SMS from any of the organization's numbers (AI replies, `send_sms`, broadcasts later); a WhatsApp opt-out
blocks WhatsApp broadcasts and business-started template sends (free replies inside a conversation the customer
starts again are allowed). Calls are not affected.

### 9. WhatsApp calling (SIP)

- WhatsApp channel config (Meta provider only) gains `calling: { enabled, sipProvider: "twilio" | "telnyx",
  phoneNumberId }`, where `phoneNumberId` is a `PhoneNumber` of that provider whose employee answers the calls.
- Saving it calls Meta's settings API on the WhatsApp number: calling `ENABLED`, SIP server = the provider's SIP
  domain for that number (Twilio: a SIP domain routed to our voice webhook; Telnyx: a SIP connection / credential),
  and stores the SIP password Meta returns, sealed. The builder confirms the exact Twilio and Telnyx setup steps from
  their WhatsApp business calling docs and automates what their APIs allow; what they do not allow is shown as
  steps on the card.
- The call then arrives at our voice webhook like any SIP call and runs the normal voice session (greeting,
  transcript, post-call pipeline). The call is marked `via: whatsapp` so the call log and analytics can tell.
- Tested with Meta's public test number: Meta's docs say public test numbers and sandbox accounts may use the
  Calling API without the 2,000 messaging limit. Documented in STATUS as untested on a production number.

## Design, PR F2

### 10. Cal.com and Calendly

`CalendarSync` (`packages/tools/src/types.ts`) is implemented for Cal.com (API v2, an API key) and Calendly
(personal access token), next to Google's. A workspace connects one external calendar (Google, Cal.com or Calendly)
on the Calendar page. `busy` reads booked times (Cal.com bookings / Calendly scheduled events); `push` copies a
booking (Cal.com: create a booking on a chosen event type; Calendly: through its scheduling API if the account allows,
else busy-only, said on the card). The field `googleEventId` on `CalendarEvent` is generalised to `externalEventId`
plus `externalProvider` (migration renames, keeps data).

### 11. Google Sheets

- Tool `sheets_lookup`: settings `{ sheetUrl, column }`; the model passes a value; returns the first matching row
  (up to 20 columns). The sheet is read as CSV from its share link (anyone with the link can view), cached 60 s. The
  sheet link is sealed.
- Call-list source: in the new-call-list wizard, "From a Google Sheet" takes a share link instead of a file; the
  sheet is read once at creation through the same CSV parser. No live sync.

### 12. Instantly and Zoho Bigin

- Instantly: a destination type `instantly` (API key, campaign id); sends the lead (email, name, phone, the call's
  extracted variables as custom fields) to the campaign.
- Zoho Bigin: a CRM provider next to HubSpot and Salesforce (`packages/providers/src/crm/zoho-bigin.ts`), connected
  with a Zoho Self Client (client id, client secret, refresh token, data centre); used by the `crm` destination and
  `syncCrm`.

### 13. Web search tool

Tool `web_search`: the model passes a query; returns the top 5 results (title, URL, snippet) from Tavily
(`TAVILY_API_KEY`, platform account; an organization may add its own key as a provider connection). Results cached
24 h per normalized query in the database or Redis (builder's choice by what the cache layer already is). Off by
default per employee, like other tools.

### 14. Zapier, Make, n8n, GoHighLevel templates

No new connector code. A "Connect apps" page section with, per tool, copy-paste setups: receive `call.completed`
and other events through a signed webhook destination, and act on the platform through the `/v1` API with an API key.
Each comes with a ready JSON (n8n workflow, Make blueprint) or step list (Zapier, GHL), and how to verify the
signature.

## Testing

- F1: `channels.test.ts`-style tests for SMS inbound/outbound per provider parser (no network), STOP handling, demo
  link limits and expiry, broadcast tier limit, skip lists and pause on Meta errors, insights counts, sandbox
  binding. WhatsApp calling: settings payload sent to Meta (faked) and a SIP call reaching the voice session.
- F2: each `CalendarSync` adapter against faked HTTP, sheet lookup and call-list import from a CSV fixture, Instantly
  and Zoho payloads, web search cache hit/miss.
- Database tests run on the local Docker Postgres before each PR is opened.

## Left to the builder

- Exact UI placement of Broadcasts and Insights within the existing nav.
- Whether the search cache lives in Postgres or Redis.
- The exact Meta error codes list, refreshed from Meta's docs at build time.
- Field names and route shapes not fixed above, following existing patterns.

## Calls made without the owner (check these)

- Logo is a URL, not an upload.
- Demo link defaults: 50 conversations and 30 call minutes a day per link, 5 conversations an hour per IP.
- Broadcast tier default 250 a day when the tier cannot be read from Meta.
- Sheets read through a share link (anyone with the link can view), not Google OAuth.
- Zoho Bigin through a Self Client refresh token, not a platform OAuth app.
- Web search through Tavily.
- Calendly booking only if its scheduling API allows it on the account; otherwise busy times only.
- Demo links stay outside `EmployeeChannel`; their chats are web chat tagged with the link.
- WhatsApp sandbox chats belong to the bound employee's organization, show in its inbox and count as its usage.
- Broadcast templates are read from the provider's API where possible, typed in by hand otherwise.
- A WhatsApp opt-out still allows replies when the customer writes again; calls ignore opt-outs.

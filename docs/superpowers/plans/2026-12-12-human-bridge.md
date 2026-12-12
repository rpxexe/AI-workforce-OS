# Human Bridge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Connect a caller to the salesperson the owner's routing webhook names (inbound) or ring a salesperson then a lead (outbound), record both people in two channels, and transcribe each person separately.

**Architecture:** The routing decision runs in code at `/voice/:provider/inbound` before anyone speaks. Each telephony provider gets optional `bridgeMarkup`, `whisperMarkup`, `placeBridge`, `bridgeRecordingOf` and `fetchRecording`. The bridge leg is a `CallTransfer` row, so `/transfer` handles its result and runs the per-number fallback. The recording webhook stores the file, splits the WAV channels, transcribes speech segments, and saves the transcript through the existing `saveReport`. `call.completed` waits for `Call.processedAt`.

**Tech Stack:** Fastify, Prisma 7 (Postgres), node:test, Next.js 16 + shadcn/ui.

**Spec:** `docs/superpowers/specs/2026-12-11-human-bridge-design.md`

## Global Constraints

- Code outside the dashboard runs on Node type stripping: no enums, no parameter properties, relative imports end in `.ts`.
- Every tenant query filters on `organizationId`/`workspaceId` from `guards()` or the API key.
- Routing webhook: public https only (`safeFetch`), 2000 ms timeout, 16 KB answer cap, `to` must be E.164.
- Ring timeout for the bridge leg: 20 s. Recording notice: the employee's `recorded` line ("This call is recorded."), always played.
- Dashboard: shadcn/ui components only, lucide icons, theme tokens.
- Tests: local Docker DB only; run the touched test files, `pnpm typecheck`, `pnpm lint`.

## Review Focus

1. Routing webhook answering slowly or with junk (HTML, huge body, `to: "123"`) must run the fallback, never hang the caller: `askRouting` tests cover timeout, non-JSON, oversize and a bad number.
2. A retried provider webhook (`/inbound`, `/recording`, `/transfer`) must not create a second call, recording or transcript: inbound bridge test re-posts; recording test posts twice.
3. A `/recording` or `/bridge-answer` webhook naming another organization's call must change nothing: scope test.
4. A bridge call whose recording never arrives must still send `call.completed`: scan test with `endedAt` 16 minutes ago.
5. `bridgeFallback: ai` on a number whose employee is unpublished must fall back to the message, not refuse the caller: inbound test.

---

### Task 1: Schema and shared types

**Files:** `packages/database/prisma/schema.prisma`, new migration `*_human_bridge`, `packages/shared/src/voice.ts`, `packages/shared/src/inbox.ts`

- [ ] `PhoneNumber`: `routing String @default("ai")`, `routingUrl String?`, `routingSecretSealed String?`, `bridgeFallback String @default("ai")`, `bridgeAfterCall String @default("summary")`.
- [ ] `Call`: `mode String @default("ai")`, `metadata Json?`, `routing Json?`, `processedAt DateTime?`. `CallTransfer`: `salespersonId String?`. `CallRecording`: `channels Int @default(1)`. `CallParticipantRole`: `SALESPERSON`.
- [ ] `pnpm db:migrate` (name `human_bridge`), `pnpm db:generate`.
- [ ] Shared: `BRIDGE_ROUTING = ["ai","bridge"]`, `BRIDGE_FALLBACKS = ["ai","message"]`, `BRIDGE_AFTER_CALL = ["record","transcript","summary"]`; `updatePhoneNumberSchema` gains optional `routing`, `routingUrl` (https URL or null), `bridgeFallback`, `bridgeAfterCall` (greeting becomes optional); `PhoneNumberInfo` gains `routing`, `routingUrl`, `bridgeFallback`, `bridgeAfterCall`, `hasRoutingSecret`; `bridgeCallSchema = { phoneNumberId, salesperson: e164, lead: e164, salespersonId?: string ≤100, metadata?: record ≤ 4 KB JSON }`; `CallSummary.mode`; `CallDetail.routing`, `.metadata`, `.recordingChannels`; `listCallsQuery.mode`; `CallTransferRecord.salespersonId`; `HANDOFF_TRIGGERS` gains `missed_call` ("Missed call: call back").
- [ ] Typecheck, commit `feat(db): human bridge schema`.

### Task 2: Telephony bridge capabilities

**Files:** `packages/telephony/src/{types,twilio,telnyx,plivo,vonage,exotel}.ts`; test `apps/api/src/telephony-bridge.test.ts`

**Interfaces (types.ts):**
```ts
type BridgeOptions = { to: string; notice: string; actionUrl: string; recordingUrl: string; whisperUrl: string; timeoutSec: number };
bridgeMarkup?(o: BridgeOptions): string;
whisperMarkup?(notice: string): string;
placeBridge?(o: { from: string; first: string; then: string; answerUrl: string; statusCallbackUrl: string; recordingUrl: string; timeLimitSec: number }): Promise<{ providerCallId: string | null }>;
bridgeRecordingOf?(params: Record<string, string>): { recordingId: string; url: string } | null;
fetchRecording?(url: string): Promise<{ audio: Buffer; contentType: string }>;
```
- [ ] Tests per provider: markup contains dial to `to`, record attribute (values from the spec table), the notice, the action and recording URLs (Telnyx: with token), whisper (`<Number url>` Twilio, `confirmSound` Plivo, `onAnswer` Vonage); `placeBridge` posts to the first number with the answer URL (Exotel: `Calls/connect` with `From=first`, `To=then`, `Record=true`, `RecordingChannels=dual`); `bridgeRecordingOf` reads each callback; `fetchRecording` sends credentials only to the provider's host (Twilio appends `.wav`); omni/web have none.
- [ ] Implement; run `node --test apps/api/src/telephony-bridge.test.ts` (via the API's test script); commit.

### Task 3: Bridge helpers

**Files:** create `apps/api/src/voice/bridge.ts`; test `apps/api/src/bridge-helpers.test.ts`

**Produces:**
```ts
askRouting(o: { url: string; secret: string; fetch: typeof fetch; body: object; timeoutMs?: number }): Promise<RoutingAnswer>
// RoutingAnswer = { outcome: "bridge"; to: string; salespersonId: string | null; metadata: Record<string, unknown> | null; latencyMs: number }
//              | { outcome: "no_number" | "error" | "timeout"; latencyMs: number; status?: number }
splitWav(wav: Buffer): { sampleRate: number; channels: Int16Array[] } | null   // 16-bit PCM only
speechSegments(samples: Int16Array, sampleRate: number): { startMs: number; endMs: number }[]
monoWav(samples: Int16Array, sampleRate: number): Buffer
recordingSignature(secret: string, callId: string, exp: number): string
```
- [ ] Tests: `askRouting` signs with `webhook-id/-timestamp/-signature` (`signWebhook`), returns `bridge` for a valid answer, `no_number` for `{to:null}` and a non-E.164 `to`, `error` for 500 / non-JSON / body over 16 KB, `timeout` past `timeoutMs`; `splitWav` round-trips a 2-channel file; `speechSegments` finds two bursts 1 s apart and joins a 300 ms gap.
- [ ] Implement; run; commit.

### Task 4: Inbound bridge, fallback, number settings

**Files:** `apps/api/src/voice/routes.ts`, `apps/api/src/voice/session.ts` (export `recordingNotice(language)`), `apps/api/src/app.ts` (`voice.routingFetch`); test `apps/api/src/bridge.test.ts`

- [ ] Tests (fake Twilio as in `sip.test.ts`, fake routing fetch): number set to bridge via `PATCH` returns `hasRoutingSecret`, secret shown once by `POST .../phone-numbers/:id/routing-secret`; inbound with routing answer → markup has `<Dial`, `record-from-answer-dual`, notice, `transferId`; a `CallTransfer` with `salespersonId`; `Call.mode = bridge`, `metadata` stored, `routing.outcome = bridge`; re-posting the same CallSid makes no second call. Timeout / 500 / `to:null` with fallback `ai` → `<Connect><Stream`; with `message` → callback message, a `WAITING_FOR_HUMAN` conversation and a `missed_call` handoff, and no speech needed. `/transfer` with `no-answer` on a bridge call → fallback; on an AI handoff transfer still `TRANSFER_UNANSWERED`. `bridgeFallback: ai` with an unpublished employee → message. `POST .../routing-test` returns outcome and latency. Routing URL `http://` or private host → 400.
- [ ] Implement: `admit()` branches on `routing`; `/inbound` calls `askRouting` and answers `bridgeMarkup` or `runFallback`; `/notice` answers `whisperMarkup`; `/transfer` runs the fallback for `mode: bridge`; PATCH, rotate-secret and routing-test routes.
- [ ] Run `bridge.test.ts`, `voice.test.ts`, `sip.test.ts`; commit.

### Task 5: Outbound click-to-call

**Files:** `apps/api/src/voice/routes.ts`, `packages/shared/src/public-api.ts`, `packages/shared/src/developer.ts` (`calls:write` scope), `apps/api/src/public/routes.ts`, `apps/api/src/app.ts`; test `bridge.test.ts`

- [ ] Tests: `POST /workspaces/:ws/calls/bridge` places to the salesperson with `answerUrl` `/bridge-answer?callId=`; `/bridge-answer` answers `bridgeMarkup` dialing the lead; unverified SIP number 409; another org's number 404; omnidimension connection 409 "cannot bridge calls"; `/v1/calls/bridge` with an API key (`calls:write`) and `Idempotency-Key` replays.
- [ ] Implement `placeBridgeCall(scope, body)` shared by both routes; run; commit.

### Task 6: Recording, transcript, call.completed

**Files:** `apps/api/src/voice/routes.ts`, `apps/api/src/public/{webhooks,serialize}.ts`, `packages/shared/src/public-api.ts`; test `bridge.test.ts`

- [ ] Tests: `/recording` with a 2-channel WAV (fake `fetchRecording`, fake `stt.transcribe` returning per-segment text) stores `channels: 2`, writes CUSTOMER and SALESPERSON lines in offset order, sets `processedAt`; a second post changes nothing; `record` skips transcript, `transcript` skips summary; the webhook scan sends `call.completed` with `mode`, `metadata`, `transcript`, `summary`, `recordingUrl` only after `processedAt` (or 15 min after `endedAt`); the signed recording URL plays, a bad signature 403s.
- [ ] Implement `processBridgeRecording` (in routes.ts closure, reusing `saveReport` with an awaited `remember`), `/recording` route, Exotel recording from `/status`, `GET /voice/recordings/:callId?exp&sig`, scan gating, `toCall` extras.
- [ ] Run `bridge.test.ts`, `developer.test.ts`; commit.

### Task 7: Billing

**Files:** `apps/api/src/billing/meter.ts`; test `billing.test.ts`

- [ ] Test: a bridge call (no AI fallback) is priced with `BILLING_PRICE_BRIDGE_MINUTE`, meta `mode: bridge`; unset → call-minute price.
- [ ] Implement; run; commit.

### Task 8: Dashboard

**Files:** `apps/dashboard/src/components/employees/employee-phone.tsx`, `components/calls/{call-view,calls-table,recording}.tsx`, customer page, `lib` API client.

- [ ] Number settings: Routing (ToggleGroup AI employee / Bridge to a person), webhook URL Input, fallback and after-call Selects, Show secret once / Rotate, Send test with outcome and latency.
- [ ] Call view: Bridge badge, routing outcome, Salesperson transcript label, salesperson on the transfer row, L/R/both toggle for 2-channel recordings (Web Audio channel split).
- [ ] Calls table: mode filter. Customer page: "Call with a salesperson" Dialog → `POST /workspaces/:ws/calls/bridge`.
- [ ] Dashboard typecheck, lint, dashboard tests; commit.

### Task 9: Docs and PR

- [ ] `docs/STATUS.md`, `docs/DECISIONS.md`, `docs/ARCHITECTURE.md` routes; public API docs for `call.routing`; regenerate SDKs if the repo has a script.
- [ ] Commit, push, open PR (not merged).

# Calling and Speech Parity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give phone employees voicemail detection, SIP trunks, Vonage, per-employee call behaviour, ambient sound, campaign retries and number rotation, browser voice calls, live monitoring with takeover, ElevenLabs voice cloning, custom STT words, an STT comparison page and a self-hosted IndicConformer STT.

**Architecture:** Everything plugs into the existing call pipeline: `runCallSession` (`apps/api/src/voice/session.ts`) stays the one place a call runs. New phone sources (browser, Vonage) are `TelephonyProvider` adapters converting to 8 kHz mu-law at their edge. Cross-instance control of a live call (voicemail result, monitoring, takeover) goes through one call bus built on the existing `Broadcast` (`apps/api/src/shared.ts`, Redis pub/sub when `REDIS_URL` is set). Per-employee call settings are a new versioned `calls` section of `employeeConfigSchema`.

**Tech Stack:** Fastify 5 + `@fastify/websocket`, Prisma 7 / Postgres, zod, Node test runner (type stripping), Next.js 16 + shadcn/ui, plain browser JS for the widget, Python 3.11 + FastAPI + NeMo for the self-hosted STT worker.

**Spec:** `docs/superpowers/specs/2026-12-09-calling-and-speech-parity-design.md`

## Global Constraints

- Code outside the dashboard runs on Node type stripping: no enums, no parameter properties, relative imports end in `.ts`.
- Every tenant query filters on `organizationId` and `workspaceId` from `guards()` (`apps/api/src/auth.ts`); never from the request body.
- Employee versions are immutable; the new `calls` section is versioned with the config. `recordCalls`, the custom ambient loop and phone numbers are not versioned.
- After changing `schema.prisma`: `pnpm db:migrate` (named migration) then `pnpm db:generate`.
- Dashboard: shadcn/ui components from `apps/dashboard/src/components/ui/` only, lucide icons, theme tokens; reuse `EmptyState`, `ErrorState`, `LoadingState`, `StatTile`. Read `apps/dashboard/AGENTS.md` before Next.js code.
- Call audio inside the session is 8 kHz mono mu-law, 160 bytes per 20 ms.
- Defaults keep today's behaviour: an employee that turns nothing on behaves exactly as before (same idle prompt timings, no detection, no ambient, no keyterms).
- Voicemail detection is requested only when `calls.voicemail.action` is `hang_up` or `leave_message`.
- A voicemail where a message was left ends as `MESSAGE_LEFT` and is never retried.
- SIP numbers cannot take or place calls until `verifiedAt` is set.
- Clones on the platform's ElevenLabs key count against plan limit `voiceClones`: Free 0, Starter 1, Growth 3, Scale 10. Clones on an organization's own ElevenLabs connection are not counted.
- Deepgram stays the default STT; nothing switches provider by itself.
- Vendor field names come from the vendor's docs; each unconfirmed detail is listed in STATUS.md under the feature ("unconfirmed from the docs").
- Run tests against the local Docker Postgres (`pnpm infra:up`), never Neon. Single API file: `pnpm --filter @workforce/api test:file src/<name>.test.ts`. Dashboard: `pnpm --filter @workforce/dashboard test`.
- Commit at the end of each task on branch `feat/calling-speech-parity`, message ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Detection result after a person already talked**: a `machine` result arriving after the caller's first saved turn is ignored (the call goes on). Test in Task 4.
2. **Monitor or takeover of another workspace's call**: ticket for a call outside the member's workspace answers 404, and a ticket for call A cannot open call B's monitor. Test in Task 11.
3. **A rotation number removed mid-list**: deleted numbers are skipped; when none of the list's numbers remain the list pauses with reason "None of this list's numbers belong to the employee any more". Test in Task 5.
4. **Browser call socket dropped mid-reply**: the call ends `COMPLETED` with its duration and its minutes are recorded exactly once, even when `finish()` runs twice. Test in Task 10.
5. **Deleting a voice clone an employee uses**: the employee's speech override voice is cleared in the same transaction, so calls fall back to the connection's default voice instead of failing. Test in Task 8.

---

### Task 1: Per-employee call settings (`calls` section)

**Files:**
- Modify: `packages/shared/src/employee.ts` (schema, defaults, `defaultCallSettings`)
- Modify: `apps/api/src/employees.ts` (`configOf` fills `calls` for versions saved before it)
- Create: `apps/dashboard/src/components/employees/employee-calls.tsx` ("Call behaviour" card)
- Modify: `apps/dashboard/src/components/employees/employee-form.tsx` (mount the card where the phone settings live; see `employee-phone.tsx`)
- Test: `apps/api/src/employees.test.ts`, `packages/shared` schema test in `apps/api/src/call-list-shared.test.ts` style (new file `apps/api/src/call-settings.test.ts`)

**Interfaces:**
- Produces:
  ```ts
  export const VOICEMAIL_ACTIONS = ["continue", "hang_up", "leave_message"] as const;
  export const AMBIENT_SOUNDS = ["none", "room", "office", "custom"] as const;
  export const callSettingsSchema: z.ZodObject<{
    silencePromptSec: number;   // int 5..120
    silenceHangUpSec: number;   // int 5..300, measured from the "still there?" prompt
    maxCallMinutes: number;     // int 1..120
    ambient: (typeof AMBIENT_SOUNDS)[number];
    ambientVolume: number;      // int 0..100
    voicemail: { action: (typeof VOICEMAIL_ACTIONS)[number]; message: string /* max 500, required when leave_message */ };
    keyterms: string[];         // max 50 items, each trimmed 1..50 chars, duplicates removed
  }>;
  export type CallSettings = z.infer<typeof callSettingsSchema>;
  export const defaultCallSettings: (limits?: { idleMs: number; maxCallMs: number }) => CallSettings;
  // employeeConfigSchema gains: calls: callSettingsSchema
  ```
  Defaults: `silencePromptSec` and `silenceHangUpSec` = `idleMs/1000` (today's single idle timer; read `VoiceLimits` defaults in `apps/api/src/app.ts`), `maxCallMinutes` = `maxCallMs/60000`, `ambient: "none"`, `ambientVolume: 15`, `voicemail: { action: "continue", message: "" }`, `keyterms: []`. `defaultCallSettings()` with no argument uses the same numbers the API uses as defaults (export them as `DEFAULT_IDLE_SEC`, `DEFAULT_MAX_CALL_MIN` from `packages/shared/src/voice.ts`).

- [ ] **Step 1: Write failing tests** in `apps/api/src/call-settings.test.ts`:
  - `callSettingsSchema` refuses `voicemail: { action: "leave_message", message: "" }` with path `["voicemail","message"]`.
  - refuses 51 keyterms; trims and de-duplicates `[" Acme ", "Acme"]` to `["Acme"]`.
  - `defaultCallSettings()` equals `{ silencePromptSec: DEFAULT_IDLE_SEC, silenceHangUpSec: DEFAULT_IDLE_SEC, maxCallMinutes: DEFAULT_MAX_CALL_MIN, ambient: "none", ambientVolume: 15, voicemail: { action: "continue", message: "" }, keyterms: [] }`.
  - In `employees.test.ts`: a version row written without `calls` (raw prisma insert of an old config) reads back through `GET .../employees/:id` with `calls` equal to `defaultCallSettings()`.
- [ ] **Step 2: Run** `pnpm --filter @workforce/api test:file src/call-settings.test.ts` → FAIL (exports missing).
- [ ] **Step 3: Implement** the schema and defaults; extend `defaultEmployeeConfig` with `calls: defaultCallSettings()`; in `configOf` merge `{ ...defaultCallSettings(), ...stored.calls }` the way `escalation` is merged. The generator's `validateDraft` (`packages/agent-runtime/src/generator.ts`) keeps defaults for `calls` (the model does not write it).
- [ ] **Step 4: Card** `EmployeeCalls` (props: the form's `calls` value and `onChange`): Silence (two number inputs, seconds), Max call length (minutes), Voicemail (Select of the three actions; Textarea for the message, shown for `leave_message`, `{name}` hint), Custom words (input + Badge list with remove), Ambient (Select + Slider for volume; Custom shows the upload control from Task 9 once it exists, until then hidden). Text under Voicemail: "Detection is charged per call by the phone provider. Not available on Exotel, OmniDimension or browser calls."
- [ ] **Step 5: Run** API test file and `pnpm typecheck` → PASS.
- [ ] **Step 6: Commit** `feat: per-employee call behaviour settings`.

---

### Task 2: Session timers from the employee's settings

**Files:**
- Modify: `apps/api/src/voice/session.ts` (`waitForCaller`, `maxTimer`)
- Test: `apps/api/src/voice.test.ts`

**Interfaces:**
- Consumes: `employee.calls` (Task 1). `deps.limits` stays as the platform ceiling: effective max = `min(calls.maxCallMinutes*60000, deps.limits.maxCallMs)`.

- [ ] **Step 1: Failing tests** in `voice.test.ts` using its fake telephony and fake STT harness with fake timers (`mock.timers`): employee with `silencePromptSec: 10, silenceHangUpSec: 20`:
  - after 10 s of silence the transcript has "Are you still there?"; after 19 more seconds no hang-up; at 20 s after the prompt, the idle goodbye line and `endCall` is called.
  - `maxCallMinutes: 1` with platform `maxCallMs` 10 min → time-limit line at 60 s.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**: the first idle stage waits `silencePromptSec`, the second `silenceHangUpSec`; caller speech resets to stage 0 as today.
- [ ] **Step 4: Run** `voice.test.ts` → PASS (existing idle tests still pass with defaults).
- [ ] **Step 5: Commit** `feat: silence and max call length per employee`.

---

### Task 3: Custom words (keyterms)

**Files:**
- Modify: `packages/stt/src/types.ts` (`open` and `transcribe` options gain `keyterms?: string[]`)
- Modify: `packages/stt/src/deepgram.ts`, `packages/stt/src/assemblyai.ts`
- Modify: `apps/api/src/voice/session.ts` (pass `employee.calls.keyterms`)
- Modify: `packages/shared/src/providers.ts` (STT entries that honour keyterms get capability `"keyterms"`; the card lists which do)
- Test: `apps/api/src/speech-adapters.test.ts`

**Interfaces:**
- Produces: `STTProvider.open({ language, onEvent, keyterms? })`, `transcribe(audio, { mimeType, language, signal?, keyterms? })`.

- [ ] **Step 1: Failing tests**: Deepgram `open` with `keyterms: ["Avodah", "EMI plan"]` connects to a URL whose query has two `keyterm` entries (`URLSearchParams.getAll("keyterm")` deep-equals the list) — capture the URL with the fake WebSocket server the file already uses; Deepgram `transcribe` POST URL carries the same. AssemblyAI streaming URL has `keyterms_prompt` equal to `JSON.stringify(list)` (check AssemblyAI's v3 streaming docs for the exact encoding; record it as unconfirmed if the docs are ambiguous). No `keyterm` parameter at all when the list is empty.
- [ ] **Step 2: Run** `pnpm --filter @workforce/api test:file src/speech-adapters.test.ts` → FAIL.
- [ ] **Step 3: Implement** (Deepgram: `keyterm` is a Nova-3 feature; for a non-nova-3 model append `keywords=<term>` instead — Deepgram docs).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat: custom words for speech recognition`.

---

### Task 4: Call bus and voicemail detection

**Files:**
- Create: `apps/api/src/voice/bus.ts`
- Modify: `packages/telephony/src/types.ts` (placeCall options, `answeredByOf`)
- Modify: `packages/telephony/src/twilio.ts` (Twilio and SignalWire), `telnyx.ts`, `plivo.ts`
- Modify: `apps/api/src/voice/routes.ts` (`placeCall` passes detection; new webhook `/amd`)
- Modify: `apps/api/src/voice/session.ts` (subscribe to the bus; voicemail handling)
- Modify: `packages/database/prisma/schema.prisma` (`Call.answeredBy String?`, `Call.endReason String?`)
- Modify: `apps/api/src/app.ts` (build the bus from `shared.broadcast`, pass to `voiceRoutes`)
- Test: `apps/api/src/voice.test.ts`, `apps/api/src/voicemail.test.ts` (new), `apps/api/src/telephony-plivo-exotel.test.ts`

**Interfaces:**
- Produces (`bus.ts`), used again by Tasks 10 and 11:
  ```ts
  export type CallCommand =
    | { type: "answered_by"; result: "human" | "machine"; beepDone: boolean }
    | { type: "watch" }                                  // a monitor is open (heartbeat, every 10 s)
    | { type: "supervisor_audio"; audio: string }        // base64 mu-law, Task 11
    | { type: "take_over"; by: string; mode: "browser" | "phone"; to?: string }
    | { type: "hand_back" };
  export type CallEvent =
    | { type: "line"; speaker: "CUSTOMER" | "EMPLOYEE" | "AGENT"; text: string; offsetMs: number }
    | { type: "audio"; side: "caller" | "employee"; audio: string } // base64 mu-law, batched 100 ms
    | { type: "state"; state: "ai" | "supervisor" | "ended" };
  export type CallBus = {
    command(callId: string, cmd: CallCommand): void;
    onCommand(callId: string, fn: (cmd: CallCommand) => void): () => void;
    publish(callId: string, event: CallEvent): void;
    onEvent(callId: string, fn: (event: CallEvent) => void): () => void;
  };
  export function callBus(broadcast: Broadcast): CallBus;
  ```
  Two broadcast topics (`voice:command`, `voice:event`) registered once; each instance keeps local `Map<callId, Set<fn>>`. `SessionDeps` gains `bus: CallBus`.
- Produces (telephony): `placeCall` options gain `machineDetection?: { callbackUrl: string }`; `TelephonyProvider.answeredByOf?(params): { providerCallId: string; result: "human" | "machine" | "unknown"; beepDone: boolean } | null`.
  - Twilio/SignalWire/Telnyx TeXML: `MachineDetection=DetectMessageEnd`, `AsyncAmd=true`, `AsyncAmdStatusCallback=<url>`, `AsyncAmdStatusCallbackMethod=POST`; `AnsweredBy`: `human` → human; `machine_end_beep|machine_end_silence|machine_end_other` → machine, `beepDone: true`; `machine_start|fax` → machine, `beepDone: false`; `unknown` → unknown.
  - Plivo: `machine_detection=true`, `machine_detection_url`; `Machine=true|false` → machine/human, `beepDone: false` (Plivo docs: check whether it reports end of greeting; unconfirmed if not).
- Route: `POST /voice/:provider/amd` and `/voice/:provider/c/:connection/amd` (signature-checked via the existing `verified`), `?callId=`; stores `Call.answeredBy`, sends `answered_by` on the bus unless result is `unknown`; 204.

- [ ] **Step 1: Failing tests**:
  - `voicemail.test.ts` (`callBus` with `localShared().broadcast`): `onCommand` receives a command sent for its call id only; unsubscribe stops delivery.
  - Twilio `placeCall` with `machineDetection` puts the four AMD fields in the form; without it, none. `answeredByOf({ CallSid: "CA1", AnsweredBy: "machine_end_beep" })` → `{ providerCallId: "CA1", result: "machine", beepDone: true }`.
  - Plivo equivalents in `telephony-plivo-exotel.test.ts`.
  - `voice.test.ts`: employee `voicemail.action: "continue"` → placed call has no detection fields. `hang_up`: placing passes detection; posting a signed `/voice/twilio/amd?callId=` with `AnsweredBy=machine_end_beep` ends the call (`endCall` called), `Call.answeredBy = "machine"`, `endReason = "voicemail"`, no reply generated. `leave_message` with message "Hi {name}, call us back": session speaks the filled message (employee name), transcript has it, then hangs up; `endReason = "message_left"`. With `machine_start` (beep not done) the session waits for a later `machine_end_*` result, or speaks after 30 s at most (Twilio only sends one async result: when `DetectMessageEnd` is used, the single result already means end — assert that path; keep the 30 s cap for providers with `beepDone: false`).
  - Review Focus 1: a `machine` result after the caller's first turn was saved is ignored (call continues, `answeredBy` still stored).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**. Session: on `answered_by machine` before any saved caller turn → stop STT-to-reply (`finished`-like flag `voicemail = true`, drop partials/turns), `interrupt()`, then hang_up or speak message + hang up; write `endReason` on the Call. Migration `call_answered_by`.
- [ ] **Step 4: Run** the three test files → PASS.
- [ ] **Step 5: Commit** `feat: voicemail detection with hang up or leave a message`.

---

### Task 5: Campaign retries and number rotation

**Files:**
- Modify: `packages/database/prisma/schema.prisma` (`CallList`: `maxAttempts Int @default(1)`, `retryAfterMinutes Int @default(60)`, `phoneNumberIds String[]` replacing `phoneNumberId`, `window Json?` (Task 6); `CallListEntry`: `retryAt DateTime?`, `reason String?`; status value `MESSAGE_LEFT`)
- Modify: `packages/shared/src/call-list.ts` (statuses, create schema, summary/entry types)
- Modify: `apps/api/src/call-list-sweep.ts`, `apps/api/src/call-lists.ts`
- Modify: `apps/dashboard/src/components/calls/new-call-list.tsx`, `call-lists.tsx`
- Test: `apps/api/src/call-lists.test.ts`, `apps/api/src/call-list-shared.test.ts`

**Interfaces:**
- Produces: `CALL_ENTRY_STATUSES` gains `"MESSAGE_LEFT"`; `createCallListSchema` gains `maxAttempts: int 1..10 default 1`, `retryAfterMinutes: int 5..1440 default 60`, `phoneNumberIds: string[] (1..20, optional; default: all the employee's numbers when the list starts)` replacing `phoneNumberId`; `CallListSummary` gains `maxAttempts`, `retryAfterMinutes`, `phoneNumberIds`; `CallListEntryInfo` gains `attempts`, `retryAt: string | null`, `reason: string | null`.
- Migration data step: `phoneNumberIds = ARRAY[phoneNumberId]` where set, then drop `phoneNumberId` (write the SQL in the generated migration file before applying).
- `outcomeOf(call)` returns `{ status, error, reason }`: `endReason = "message_left"` → `MESSAGE_LEFT`; `endReason = "voicemail"` → `NOT_REACHED`, reason `voicemail`; `BUSY` → reason `busy`; `NO_ANSWER` → `no_answer`; no result in 45 min → `no_result`.
- Retry rule in `settle`: an entry becoming `NOT_REACHED` with `attempts < maxAttempts` becomes `PENDING` with `retryAt = now + retryAfterMinutes` (keeps `reason`). The dial query takes `PENDING` rows with `retryAt` null or `<= now`, ordered by `retryAt nulls first, row`.
- Rotation: per list, for each free slot, choose among `phoneNumberIds` that still belong to the employee the number with the fewest `CALLING` entries across running lists, ties by the oldest last `placedAt`; skip numbers at their cap (`maxConcurrent` per number). `place()` receives that `phoneNumberId`.

- [ ] **Step 1: Failing tests** in `call-lists.test.ts` (fake place function, fixed `now`):
  - `maxAttempts: 3, retryAfterMinutes: 60`: call ends `NO_ANSWER` → entry `PENDING`, `retryAt = now+60m`, `attempts 1`; a sweep at `now+59m` does not dial it; at `now+60m` it dials (attempts 2); third `NO_ANSWER` → stays `NOT_REACHED`.
  - `endReason: "message_left"` → `MESSAGE_LEFT`, never retried even with attempts left.
  - `FAILED` not retried.
  - Two numbers, `maxConcurrent: 1`, three rows → two calls placed in one sweep, one per number; next sweep after both end uses the least recently used number first.
  - Review Focus 3: list with numbers A,B; delete A from the employee → sweep dials only on B; delete B too → list `PAUSED`, `pauseReason` "None of this list's numbers belong to the employee any more".
  - `call-list-shared.test.ts`: schema defaults `maxAttempts 1`, `retryAfterMinutes 60`; refuses `maxAttempts 11`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** schema + migration (`call_list_retries_rotation`), sweep, routes (list create validates every id is the employee's number, 400 otherwise).
- [ ] **Step 4: Dashboard**: create form gets "Tries per number" (Select 1–10), "Wait between tries" (Select: 15 min, 1 h, 4 h, 24 h, custom minutes), numbers as a ToggleGroup/Checkbox list of the employee's numbers (all checked by default). Entries table shows attempts and "Next try {time}" and the reason as a Badge (Voicemail, Busy, No answer, Message left).
- [ ] **Step 5: Run** call-list tests, `pnpm typecheck`, dashboard tests → PASS.
- [ ] **Step 6: Commit** `feat: call list retries and number rotation`.

---

### Task 6: Calling window per list

**Files:**
- Modify: `packages/shared/src/call-list.ts` (`window: workingHoursSchema.nullable().default(null)`)
- Modify: `apps/api/src/call-list-sweep.ts` (`list.window ?? publishedHours(...)`)
- Modify: `apps/dashboard/src/components/calls/new-call-list.tsx` (Switch "Own calling window"; reuse the working-hours editor the employee form uses)
- Test: `apps/api/src/call-lists.test.ts`

- [ ] **Step 1: Failing test**: employee hours Mon–Fri 09–17 Asia/Kolkata; list window Sat 10–12 Asia/Kolkata; sweep at Saturday 10:30 IST dials; at Monday 10:30 IST it does not.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat: calling window per call list`.

---

### Task 7: Speech-to-text comparison

**Files:**
- Create: `packages/shared/src/speech-test.ts` (`wordErrorRate`, request/response schemas)
- Modify: `packages/shared/src/providers.ts` (`ProviderMeta.pricePerMinuteUsd?: number` on STT entries: Deepgram, AssemblyAI, OpenAI Whisper, Google, Azure; values from each vendor's public price page, noted with the date in a comment)
- Create: `apps/api/src/speech-test.ts` (route)
- Modify: `apps/api/src/app.ts` (register)
- Create: `apps/dashboard/src/app/(app)/settings/speech-test/page.tsx` and `apps/dashboard/src/components/settings/speech-test.tsx`; link from the Speech to text section of Settings
- Test: `apps/api/src/speech-test.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export function wordErrorRate(reference: string, hypothesis: string): number; // (S+D+I)/N on normalized words; 0 when both empty; 1 when reference empty and hypothesis not
  export function normalizeForWer(text: string): string[]; // lower case (Latin), strip punctuation incl. "।", collapse spaces; Devanagari kept as written
  export const speechTestSchema: z.ZodObject<{ callId?: string; audioBase64?: string; mimeType?: string; reference?: string /* max 10000 */; providers: string[] /* connection ids or "platform", 1..6 */; language: string }>;
  export type SpeechTestResult = { provider: string; label: string; transcript: string | null; error: string | null; wer: number | null; latencyMs: number; costUsd: number | null };
  ```
- Route `POST /workspaces/:workspaceId/speech-test` (admin): exactly one of `callId` (recording of a call in the workspace, served as WAV via `wavFromMuLaw`) or `audioBase64` (≤ 4 MB decoded); refuses audio longer than 2 minutes (WAV header / call recording `durationMs`; other formats: by size cap only) with 400 "Use a recording of 2 minutes or less"; rate limit 10/hour/workspace via `shared.count`; runs each provider's `transcribe` in parallel with a 60 s timeout each; records usage per provider through `voice.providers.recorder` (operation `transcribe`). Providers without `transcribe` are refused with 400 naming them.

- [ ] **Step 1: Failing tests**: `wordErrorRate("main kal aaunga", "main kal aunga")` → `1/3`; `wordErrorRate("", "")` → 0; punctuation and case ignored ("Hello, World." vs "hello world" → 0); Devanagari `"मैं कल आऊँगा"` vs same → 0. Route with two fake STT connections (one returning text, one throwing): 200 with two results, the failing one `error` set and `wer` null; `costUsd = minutes × pricePerMinuteUsd`, null when no price; 401/403 for members; 429 on the 11th run; 400 for a 3-minute WAV.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.**
- [ ] **Step 4: Page**: source picker (Tabs: "A call recording" with a Select of recent recorded calls / "Upload a file"), Textarea "Correct transcript (optional)", provider checkboxes (connected STT connections that can transcribe files + "Platform default"), language Select from `LANGUAGES`, Run Button with Spinner; results in a Table: provider, accuracy (100 − WER%, Progress bar), time, cost, transcript (Collapsible). No reference → accuracy column shows "—".
- [ ] **Step 5: Run** tests, typecheck → PASS.
- [ ] **Step 6: Commit** `feat: speech-to-text comparison page`.

---

### Task 8: Voice cloning on ElevenLabs

**Files:**
- Create: `packages/tts/src/elevenlabs-voices.ts`
- Modify: `packages/database/prisma/schema.prisma` (`VoiceClone`)
- Modify: `packages/shared/src/billing.ts` (`LIMIT_KEYS` + `voiceClones`, label "Voice clones", plan values 0/1/3/10)
- Create: `packages/shared/src/voices.ts` (schemas, `VoiceCloneInfo`)
- Create: `apps/api/src/voices.ts` (routes), modify `apps/api/src/app.ts`
- Modify: the plan-limit check (`UsageLimiter` implementation in `apps/api/src/billing/`) to count `VoiceClone` rows with `connectionId = null` for `voiceClones`
- Create: `apps/dashboard/src/app/(app)/settings/voices/page.tsx`, `apps/dashboard/src/components/settings/voices.tsx`
- Modify: the employee Providers override card (TTS voice field) to offer a Select of clones + account voices, keeping free text
- Test: `apps/api/src/voices.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // elevenlabs-voices.ts
  export function elevenLabsVoices(o: { apiKey: string; baseUrl?: string; fetch?: typeof fetch }): {
    clone(input: { name: string; files: { name: string; type: string; data: Buffer }[]; description?: string }): Promise<{ voiceId: string }>; // POST /v1/voices/add multipart (name, files[], remove_background_noise=true)
    remove(voiceId: string): Promise<void>; // DELETE /v1/voices/{id}; 404 counts as removed
  };
  ```
  Prisma `VoiceClone { id, organizationId, workspaceId, name, provider "elevenlabs", connectionId String?, providerVoiceId, consentText, consentBy, createdBy, createdAt; @@index([organizationId, workspaceId]) }`.
  Routes (admin): `GET /workspaces/:id/voices` → `VoiceCloneInfo[]`; `POST /workspaces/:id/voices` multipart: `name` (1..60), `consent` must equal `"yes"`, 1..5 files, `audio/*`, total ≤ 10 MB → 201; uses the organization's default ElevenLabs TTS connection when it has one, else the platform's `ELEVENLABS_API_KEY` after the `voiceClones` limit check (402 with the limiter's message); 503 when neither. `POST /workspaces/:id/voices/:voiceId/preview` → `audio/wav` of "Hello, this is how I sound." `DELETE /workspaces/:id/voices/:voiceId` → removes at ElevenLabs then the row, and in the same transaction clears `providerOverrides.tts.voice` on every employee of the workspace using that `providerVoiceId`.
  Consent text stored verbatim: "I have the speaker's permission to clone this voice and to use it for calls made by this organization."
  Check `@fastify/multipart` is already registered (knowledge uploads); reuse it.

- [ ] **Step 1: Failing tests** (fake ElevenLabs fetch): clone sends multipart with the name and each file, stores the row with `consentBy` = user; missing consent → 400; Free plan with billing on → 402; org with its own ElevenLabs connection → clone made with that key, not counted (Growth plan with 3 platform clones can still add one on its own key); members → 403; Review Focus 5: employee whose tts override voice is the clone's id → after DELETE its override has no `voice`; another workspace's clone id → 404.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (migration `voice_clones`).
- [ ] **Step 4: Page** Settings > Voices: list (Card per voice with Preview Button playing the WAV, Delete with AlertDialog), "Clone a voice" Dialog: name Input, file input (shadcn Input type=file), Checkbox with the consent text (required), usage line "{used} of {limit} voice clones on your plan" from the billing limits endpoint.
- [ ] **Step 5: Run** tests, typecheck → PASS.
- [ ] **Step 6: Commit** `feat: voice cloning with ElevenLabs`.

---

### Task 9: Ambient sound

**Files:**
- Create: `apps/api/src/voice/ambient.ts`
- Modify: `apps/api/src/voice/session.ts` (wrap `out` with the mixer when `calls.ambient !== "none"`)
- Modify: `packages/database/prisma/schema.prisma` (`AiEmployee.ambientAudio Bytes?` — mu-law 8 kHz loop, ≤ 60 s)
- Modify: `apps/api/src/voice/routes.ts` (`PUT/DELETE /workspaces/:ws/employees/:id/ambient`, admin, WAV only)
- Modify: `apps/dashboard/src/components/employees/employee-calls.tsx` (upload for Custom)
- Test: `apps/api/src/ambient.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export function roomTone(seconds: number, seed?: number): Buffer;   // mu-law, brown-ish noise, deterministic for a seed
  export function officeTone(seconds: number, seed?: number): Buffer; // roomTone + sparse clicks (5–20 ms bursts, 0.5–3 s apart)
  export function loopFromWav(wav: Buffer): Buffer;                   // PCM16 WAV any rate/channels -> mono 8 kHz mu-law; throws AmbientError("Upload a 16-bit PCM WAV file") otherwise; max 60 s after conversion
  export class PacedMixer { // drives a 20 ms clock
    constructor(out: { audio(b: Buffer): void; mark(n: string): void; clear(): void }, loop: Buffer, volume: number /* 0..100 */);
    audio(chunk: Buffer): void; mark(name: string): void; clear(): void; stop(): void;
  }
  ```
  `PacedMixer`: queue of speech bytes and marks in order; every 20 ms send 160 bytes = speech (if queued) mixed with `loop` at `volume/100` (decode mu-law to linear, sum, clip, encode — reuse codec helpers in `recording.ts` / `packages/tts/src/wav.ts`, move to a shared place if needed), and emit a mark once the bytes before it were sent; `clear()` drops queued speech and marks (forwarding `out.clear()`), ambient continues. `stop()` on `finish()`.

- [ ] **Step 1: Failing tests** (`mock.timers`): `roomTone(1, 1)` is 8000 bytes and deterministic; `loopFromWav` of a 16 kHz stereo PCM16 WAV of 1 s returns 8000 bytes; a 24-bit WAV throws `AmbientError`. `PacedMixer` with volume 0 and 480 speech bytes then mark "m": after 60 ms, 3 frames of 160 bytes equal to the speech, then mark "m"; with no speech it still sends a frame every 20 ms; `clear()` drops queued speech and its pending marks.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (migration `employee_ambient_audio`). Session: recorder still receives what is sent to the phone (wrap `out.audio` after the mixer so recordings keep the ambient).
- [ ] **Step 4: Run** `ambient.test.ts` and `voice.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: ambient sound on calls`.

---

### Task 10: Browser voice calls

**Files:**
- Create: `packages/telephony/src/web.ts`, export from `packages/telephony/src/index.ts`
- Create: `apps/api/src/channels/voice-client.js` (served at `GET /voice-client.js`, like `widget.js`)
- Modify: `apps/api/src/channels/widget.js` (Call button), `apps/api/src/channels/webchat.ts` (route `POST /widget/:channelId/call`), web chat channel settings gain `calls: boolean` (default false) in `packages/shared/src/channel.ts`
- Modify: `apps/api/src/voice/routes.ts` (`POST /workspaces/:ws/employees/:id/test-call`; `web` provider always in `voice.telephony`; stream route accepts it)
- Modify: `apps/api/src/voice/session.ts` (`SessionDeps.onEnded?(call: { id; organizationId; workspaceId; employeeId; workflowId; provider }, durationSec: number)` called once from `finish()`)
- Modify: `apps/api/src/billing/` unit prices: `BILLING_PRICE_WEB_CALL_MIN` (default 0) used for usage rows with provider `web`; `.env.example`
- Create: `apps/dashboard/src/components/employees/test-call.tsx` (Button + Dialog on the employee page)
- Modify: `apps/dashboard/src/components/employees/employee-channels.tsx` (web chat "Voice calls" Switch)
- Test: `apps/api/src/web-call.test.ts`

**Interfaces:**
- Produces (`web.ts`): `webTelephony(): TelephonyProvider` with `name: "web"`, `hangsUpByClosingStream: true`, `parseMedia` for browser messages `{event:"start", callId, token}` → start (`streamId` = callId, `providerCallId` = `web:<callId>`, parameters `{callId, token}`), `{event:"audio", audio}` → audio, `{event:"mark", name}`, `{event:"stop"}`; `audioMessage/markMessage/clearMessage` → `{event:"audio"|"mark"|"clear", ...}` JSON; `placeCall`, `transferCall`, `configureNumber` throw `TelephonyError("Browser calls cannot ...")`; `verifyWebhook` returns false.
- Routes:
  - `POST /widget/:channelId/call` (public, same origin/visitor checks and rate limit as the web chat message route; channel must have `calls: true`; plan `voiceMinutes` and suspension checks as `admit`) → `{ callId, streamUrl, token }`; creates `Call` with `provider: "web"`, `direction: "INBOUND"`, `status: "RINGING"`, `from: "web:<visitorId>"`, `to: "web"`, published version, customer from the verified visitor when the channel verifies visitors.
  - `POST /workspaces/:ws/employees/:id/test-call` (member) body `{ version: "draft" | "published" }` → same response; `draft` uses the latest version number.
  - Stream URL: `wss://…/voice/web/stream` (existing route; `providerOf("web", null)` returns `webTelephony()`).
- `voice-client.js` exposes `window.WorkforceVoice.start({ streamUrl, callId, token, onState, onLine }) → { hangUp(), mute(on) }`: `getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })`, AudioWorklet (inline Blob module) downsampling to 8 kHz, mu-law encode, 20 ms frames; playback worklet decoding mu-law, queueing, posting back `mark` when the audio before it has played; `clear` empties the queue. The dashboard loads it with a `<script src={API_URL + "/voice-client.js"}>` (Next `Script`, `afterInteractive`) and uses the global.

- [ ] **Step 1: Failing tests** `web-call.test.ts`: `webTelephony().parseMedia` round-trips the four events; test-call route as a member returns a token that `streamToken` accepts; a WebSocket client (the `ws` package) connecting to `/voice/web/stream` and sending start + audio frames drives a fake STT turn and receives `audio` messages from the fake TTS; closing the socket ends the call `COMPLETED` with `durationSec`; Review Focus 4: `finish()` twice (stop event then close) records one usage row; widget call on a channel with `calls: false` → 403; suspended organization → 409.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** Handoff on a web call: `transferTo` is ignored (no phone leg); the employee says the "withPerson" line and stays connected for a supervisor takeover (Task 11) for up to 60 s, then ends.
- [ ] **Step 4: Widget and dashboard UI**: widget Call button (only when the channel's `calls` is on) with in-call bar (timer, mute, hang up); dashboard `TestCall` Dialog: version ToggleGroup (Draft/Published), Start/Hang up Button, live transcript lines, mic-denied Alert "Allow microphone access to test a call".
- [ ] **Step 5: Run** tests, typecheck, dashboard tests → PASS.
- [ ] **Step 6: Commit** `feat: browser voice calls and test calls`.

---

### Task 11: Live call monitoring and takeover

**Files:**
- Modify: `apps/api/src/voice/session.ts` (publish events while watched; handle `supervisor_audio`, `take_over`, `hand_back`)
- Create: `apps/api/src/voice/monitor.ts` (routes)
- Modify: `packages/database/prisma/schema.prisma` (`CallMonitorSession { id, organizationId, workspaceId, callId, userId, startedAt, endedAt?, tookOver Boolean @default(false), mode String? }`; `CallTranscript.speaker` accepts `"AGENT"`)
- Modify: `apps/dashboard/src/components/calls/call-view.tsx` (Live panel), new `apps/dashboard/src/components/calls/live-monitor.tsx`
- Test: `apps/api/src/monitor.test.ts`

**Interfaces:**
- Consumes: `CallBus` (Task 4), `voice-client.js` mic capture and playback (Task 10; add `WorkforceVoice.monitor({ url, onLine, onState }) → { takeOver(mode, to?), handBack(), stop() }`).
- Routes:
  - `POST /workspaces/:ws/calls/:callId/monitor` (member; call in workspace and `IN_PROGRESS`, else 404/409) → `{ url }` with a ticket: HMAC(secret, `monitor:<callId>:<userId>:<exp>`), 60 s.
  - `GET /voice/monitor/:callId?ticket=` (WebSocket): verifies the ticket for that call id; creates `CallMonitorSession`; every 10 s sends `watch` on the bus; forwards `CallEvent`s to the socket; browser messages `{type:"take_over", mode:"browser"}`, `{type:"take_over", mode:"phone", to}` (`to` E.164), `{type:"audio", audio}` (only after a browser takeover by this socket), `{type:"hand_back"}` become bus commands; on close ends the session row and sends `hand_back` if it had taken over.
- Session:
  - `watchedUntil = now + 25 s` on each `watch`; while watched, publish `line` events from `line()`, `audio` events (caller frames from `handle`, employee frames from `out.audio`, batched per 100 ms), and `state`.
  - `take_over browser`: `interrupt()`, mode `supervisor`: caller turns are still transcribed and saved as CUSTOMER lines but `respond()` is not called; `supervisor_audio` frames go to `out.audio`; the supervisor's audio is fed to a second STT stream opened with the same provider, its turns saved as `AGENT` lines and recorded with `recordMessage` as outbound messages from the agent; the conversation is marked human-active through the same function the inbox's take-over uses (find it in `apps/api/src/inbox.ts`) with `by` as the assignee.
  - `take_over phone`: runs `handOver()` with `to` instead of the employee's transfer number (refused with a `state` event `"transfer_unavailable"` when `telephony.name` is `web` or `exotel`).
  - `hand_back`: closes the second STT stream, mode `ai`, `waitForCaller()`.
  - Idle timers are paused while a supervisor has the call.

- [ ] **Step 1: Failing tests** `monitor.test.ts` (fake telephony call in progress, real WebSocket client): member gets a ticket and receives `line` events as the fake STT produces turns; Review Focus 2: ticket request for a call in another workspace → 404; a ticket for call A used on `/voice/monitor/B` → socket closed with 4403; expired ticket refused; takeover browser → the next caller turn produces no employee reply, supervisor audio frames reach the fake telephony's sent audio, a supervisor STT turn is saved as `AGENT`; `hand_back` → next caller turn gets a reply; phone takeover calls `transferCall` with the given number; `CallMonitorSession` has `tookOver: true`, `endedAt` set on close; no `audio` events are published when nobody watches (bus spy).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (migration `call_monitoring`).
- [ ] **Step 4: Live panel** (only for `IN_PROGRESS` calls): Listen Button (starts playback of both sides mixed), scrolling transcript, "Take over" DropdownMenu (In browser / Ring my phone → Dialog with phone Input prefilled from the user's last used number in localStorage `takeover-phone`), "Hand back to AI" Button while in control, mic level Progress, state Badge.
- [ ] **Step 5: Run** tests, typecheck → PASS.
- [ ] **Step 6: Commit** `feat: live call monitoring with takeover`.

---

### Task 12: SIP trunks through Twilio and Telnyx

**Files:**
- Modify: `packages/database/prisma/schema.prisma` (`PhoneNumber`: `via String @default("account")`, `verifiedAt DateTime?`, `verifyCodeSealed String?`, `verifyExpiresAt DateTime?`, `verifyTries Int @default(0)`, `verifyWindows Int @default(0)`, `verifyDay String?`)
- Modify: `packages/shared/src/voice.ts` (`addPhoneNumberSchema` gains `via: "account" | "sip"`; `PhoneNumberInfo` gains `via`, `verified: boolean`, `sipUrls?: { voiceUrl; statusUrl }`)
- Modify: `packages/shared/src/providers.ts` (Twilio: config field `byocTrunkSid` (optional, "BYOC trunk SID for SIP numbers, TK…"); Telnyx: `sipConnectionId`; remove the `soon("sip", …)` entry; notes with setup steps)
- Modify: `packages/telephony/src/twilio.ts`, `telnyx.ts` (`placeCall` options gain `sip?: true`; send `Byoc` / route through `sipConnectionId`)
- Modify: `apps/api/src/voice/routes.ts` (add SIP number, verify routes, `admit` handles unverified SIP numbers and SIP-URI `To`)
- Modify: `apps/dashboard/src/components/employees/employee-phone.tsx` (Add number: "Through my SIP trunk" option, URLs to copy, Verify flow)
- Test: `apps/api/src/sip.test.ts`

**Interfaces:**
- Produces: `numberFromSipUri(to: string): string` in `packages/telephony/src/types.ts` (`sip:+919811000001@x.y;transport=udp` → `+919811000001`; plain numbers unchanged).
- Routes (admin):
  - `POST /workspaces/:ws/phone-numbers` with `via: "sip"`: needs a connection (Twilio or Telnyx, the org's or the platform's), skips `configureNumber`, `providerNumberId: "sip"`, returns `sipUrls`.
  - `POST /workspaces/:ws/phone-numbers/:id/verify` → opens a window: new 6-digit code (crypto random), stored sealed (`seal` from `packages/providers/src/seal.ts` with `AI_CREDENTIALS_KEY`, because our line must read it out and any instance may take the call), `verifyExpiresAt = now+10m`, `verifyTries = 0`, `verifyWindows` +1 for the day (UTC date in `verifyDay`); 429 after 5 a day. Returns `{ expiresAt }` (the code is never returned).
  - `POST /workspaces/:ws/phone-numbers/:id/verify/confirm` `{ code }` → correct and not expired: `verifiedAt = now`, clears fields, 200; wrong: `verifyTries+1`, 400 "Wrong code"; 4th try or expired: 410 "Start the verification again".
  - `admit`: `to = numberFromSipUri(to)`; unverified SIP number with an open window → answers `sayAndHangUp("Your verification code is 1 2 3 4 5 6. Again: 1 2 3 4 5 6.")` (digits spaced, unsealed from `verifyCodeSealed`). Unverified without a window → "This number is not in service."
  - `placeCall` refuses an unverified SIP number with 409 "Verify this SIP number before it makes calls".

- [ ] **Step 1: Failing tests** `sip.test.ts`: `numberFromSipUri` cases; adding a SIP number does not call `configureNumber` and returns URLs; outbound call from an unverified SIP number → 409; verify → signed inbound webhook to that number answers TwiML containing the spaced code; confirm with the wrong code three times → 400, 400, 400, then 410; correct code → verified, then outbound call places with `Byoc=<trunk sid>` on Twilio; a 6th verify in one day → 429; a SIP number of another organization's connection is not admitted (existing connection check still holds).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (migration `sip_numbers`). Check Twilio BYOC (`Byoc` parameter on Calls) and Telnyx TeXML outbound through a SIP connection in their docs; record unconfirmed details.
- [ ] **Step 4: Dashboard**: Add number Dialog gets a RadioGroup "Number on my Twilio/Telnyx account" / "Number on my own carrier (SIP trunk)"; SIP numbers show a Badge "Not verified", the two URLs with copy Buttons, setup steps (Collapsible), "Verify" Button → Dialog: "Call {number} from any phone now. Our line will read a 6-digit code." + InputOTP (6) + countdown.
- [ ] **Step 5: Run** tests, typecheck → PASS.
- [ ] **Step 6: Commit** `feat: SIP trunk numbers through Twilio and Telnyx with verification`.

---

### Task 13: Vonage telephony

**Files:**
- Create: `packages/telephony/src/vonage.ts`, export it
- Create: `packages/telephony/src/pcm.ts` if Exotel's PCM/mu-law helpers are inline in `exotel.ts` (move them; add 16 kHz ⇄ 8 kHz resampling)
- Modify: `packages/providers/src/registry.ts` and `packages/shared/src/providers.ts` (Vonage `supported`: credentials `applicationId`, `privateKey` (secret), `signatureSecret` (secret))
- Test: `apps/api/src/telephony-vonage.test.ts`

**Interfaces:**
- Produces: `vonageProvider(o: { applicationId: string; privateKey: string; signatureSecret: string; api?: string; fetch?: typeof fetch }): TelephonyProvider` with `name: "vonage"`.
  - Auth: RS256 JWT (`node:crypto` sign) with `application_id`, `iat`, `jti`, `exp` (+15 min).
  - Inbound and answer: Vonage fetches an NCCO by URL (like Plivo): `inboundOf` reads `uuid`, `from`, `to` (JSON webhook); `connectToStream` returns NCCO JSON `[{ action: "connect", endpoint: [{ type: "websocket", uri, "content-type": "audio/l16;rate=16000", headers: parameters }] }]`; `sayAndHangUp` → `[{ action: "talk", text }]`.
  - Webhooks are signed JWTs (`Authorization: Bearer`, HS256 with `signatureSecret`, `payload_hash` = SHA-256 of the body): `verifyWebhook` checks both.
  - Media: first text message is the headers JSON (→ `start` with `parameters`), then binary 640-byte L16 16 kHz frames (→ `audio` converted to mu-law 8 kHz); `audioMessage` returns binary frames converted back (the session sends strings; extend `TelephonyProvider.audioMessage` return type to `string | Buffer | (string|Buffer)[]` and `send` in `session.ts` accordingly). Vonage has no marks or clear over the socket: emit marks locally by timing (bytes sent ÷ 32 bytes/ms) and implement `clearMessage` by dropping the local unsent queue (pace sending at real time).
  - `placeCall`: `POST /v1/calls` with `answer_url` (our `/answer?callId=`), `event_url` (status), `from`, `to`, `length_timer`; `statusOf` maps Vonage `status` (`started`, `ringing`, `answered`, `completed`, `busy`, `timeout`, `failed`, `rejected`, `cancelled`), `duration`.
  - `transferCall`: `PUT /v1/calls/{uuid}` `{ action: "transfer", destination: { type: "ncco", ncco: [{ action: "connect", endpoint: [{ type: "phone", number }], eventUrl: [actionUrl] }] } }`; `dialResultOf` reads the connect leg's event.
  - `configureNumber`: `POST https://rest.nexmo.com/number/update` with `app_id` (needs `apiKey`/`apiSecret` too — add them as credentials) or document that the number must be linked to the application in the Vonage dashboard and only verify ownership via `GET /account/numbers`. Pick the documented path and note it.
- [ ] **Step 1: Failing tests**: JWT verifies with the public key; webhook signature valid/invalid; `placeCall` body; NCCO for connect; media start/audio parse (640 bytes L16 → 160 bytes mu-law); outbound audio paced and `clear` drops queued frames; status mapping table.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** this file and `voice.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: Vonage telephony`.

---

### Task 14: Self-hosted IndicConformer STT

**Files:**
- Create: `workers/indic-stt/` — `server.py` (FastAPI), `requirements.txt`, `Dockerfile` (CUDA base), `README.md` (GPU, model download, `INDIC_STT_API_KEY`, running behind TLS), `test_server.py` (stub model)
- Create: `packages/stt/src/indic.ts`, export it
- Modify: `packages/shared/src/providers.ts` and `packages/providers/src/registry.ts` (`indic_stt`: config `baseUrl` (url), credential `apiKey` optional; capabilities `live`, `transcribe`)
- Test: `apps/api/src/speech-adapters.test.ts`

**Interfaces:**
- Protocol (owned here): `wss://<base>/v1/stream?language=hi|en|hi-en` with header `Authorization: Bearer <key>`; client sends binary PCM16 16 kHz mono; server sends `{"type":"partial","text"}` and `{"type":"final","text"}` (a final = end of a turn by server VAD, 600 ms silence); `POST <base>/v1/transcribe` (multipart `file`, `language`) → `{ "text" }`.
- Produces: `indicProvider(o: { baseUrl: string; apiKey?: string; fetch?: typeof fetch; WebSocketImpl?: typeof WebSocket }): STTProvider` named `indic_stt`: converts mu-law 8 kHz to PCM16 16 kHz, maps `partial` → partial, `final` → turn; reconnect and buffering behaviour copied from `deepgram.ts`.
- Server: loads `ai4bharat/indic-conformer-600m-multilingual` (check the current model id on Hugging Face; note it), `webrtcvad` for turn cuts, decodes each utterance with the model's CTC decoding for the language (`hi` for `hi` and `hi-en`; English through the same model's `en` support if present, else 400 "language not supported").
- [ ] **Step 1: Failing tests**: TS adapter against a fake `ws` server: audio arrives as PCM16 at twice the byte rate ×2 (160 mu-law bytes → 640 PCM bytes); `final` produces a `turn`; auth header sent; `transcribe` posts multipart and returns text. Python: `test_server.py` with a stub model that returns "namaste" → final message after speech then 600 ms silence.
- [ ] **Step 2: Run** `pnpm --filter @workforce/api test:file src/speech-adapters.test.ts` and `cd workers/indic-stt && python -m pytest` → FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run** both → PASS.
- [ ] **Step 5: Commit** `feat: self-hosted IndicConformer speech recognition`.

---

### Task 15: Docs and full check

**Files:**
- Modify: `docs/STATUS.md` (new row "Calling" with what was built, tests, and every "unconfirmed from the docs" item; open items for live testing), `docs/ARCHITECTURE.md` (call bus, web provider, monitoring, new routes and models), `docs/DECISIONS.md` (SIP verification by inbound call; Sarvam dropped; ambient generated; paced mixer), `.env.example` (`BILLING_PRICE_WEB_CALL_MIN`)

- [ ] **Step 1:** `pnpm typecheck` → no errors.
- [ ] **Step 2:** `pnpm lint` → only the known untracked `seed-dummy.tmp.ts` warning, if any.
- [ ] **Step 3:** `pnpm test` (local Docker Postgres) → all new test files pass; report any failures with their output (known environmental failures listed in STATUS.md stay listed).
- [ ] **Step 4:** Update the three docs and `.env.example`.
- [ ] **Step 5: Commit** `docs: calling and speech parity status`.

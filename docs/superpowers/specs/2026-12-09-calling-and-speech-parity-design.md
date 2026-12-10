# Calling and speech parity with Ringg and OmniDimension

Date: 2026-12-09. Owner request, no phase prompt. Integrations and live testing come after this work.

## Why

Ringg AI and OmniDimension sell voice agents that do things ours cannot: hang up on voicemail, take calls from a
website, let a supervisor listen to a live call, run campaigns that retry and spread calls over many numbers, clone a
voice, transcribe Hinglish well. The owner wants those before the integrations and the live testing round. Success:
each feature exists in the product, works against fakes in tests, and is ready for the testing round that follows.

## Goals

The owner asked for every calling feature from the comparison except buying numbers in the app, and every speech
feature:

1. **Voicemail detection** on outbound calls, with a per-employee action.
2. **SIP trunks**: a customer's own carrier, through Telnyx or Twilio (owner's choice). **Vonage** too (it was listed
   "coming soon" next to SIP).
3. **Call behaviour settings** per employee: silence prompts and hang-up, maximum call length, ambient sound. **Call
   window** per call list.
4. **Campaign extras**: automatic retries (count and delay) and number rotation across several calling numbers.
5. **Browser voice calls**: a website visitor talks to the employee from the web widget; also a "Test call" button in
   the dashboard.
6. **Live call monitoring**: a supervisor listens to a live call and reads the transcript as it happens, then takes
   over by talking from the browser **or** by having the call rung through to their phone (owner chose both).
7. **Voice cloning** from a sample, through ElevenLabs (owner's choice).
8. **Our own Hinglish speech-to-text**: a self-hosted option running AI4Bharat's IndicConformer. Deepgram Nova-3
   (`multi`) stays the default for Hindi and Hinglish (owner: Deepgram already handles Hindi; no Sarvam).
9. **Custom words** for speech-to-text (domain terms, brand names).
10. **Speech-to-text comparison**: run one recording through each connected provider and compare accuracy and cost.

## Non-goals

- Buying phone numbers in the app (owner excluded it).
- Our own SIP server (owner chose Telnyx/Twilio SIP instead).
- Training a speech model. The self-hosted option runs a published model; it is not fine-tuned.
- Cloning on Cartesia or other providers.
- Integrations (Zapier, Slack, Sheets...) and real-account testing: the next round.

## Anti-goals

- A cloned voice without a recorded consent statement from the person who uploaded the sample.
- A supervisor able to listen to calls of another workspace or organization.
- Voicemail detection that hangs up on real people more than it saves: detection is the provider's, and when the
  provider is unsure the call goes on as a person.
- Any of this changing how calls behave for employees that do not turn it on (defaults keep today's behaviour).

## Constraints

- Rules in `CLAUDE.md`: tenant scoping from `guards()`, type-stripped Node outside the dashboard (no enums, `.ts`
  imports), shadcn/ui only in the dashboard, employee versions immutable.
- Call audio inside the session is always 8 kHz mono mu-law (`packages/telephony/src/types.ts`). New sources (browser,
  Vonage, self-hosted STT) convert at their edge.
- More than one API instance can run (Redis via `REDIS_URL`, `apps/api/src/shared.ts`). The instance holding a call's
  media stream is not necessarily the one a supervisor's browser is connected to.
- Every provider adapter is written from its docs and tested against a fake, like the existing ones. Unconfirmed
  details go into STATUS.md as "unconfirmed from the docs".

## Approaches considered

**Hinglish STT.** (a) Sarvam AI's streaming API; (b) self-host AI4Bharat IndicConformer on our own GPU; (c) train our
own model; (d) keep Deepgram. (c) is research, not app work. Owner first chose (a) and (b), then dropped Sarvam:
Deepgram Nova-3 `multi` already transcribes Hindi and Hindi-English switching, so a second cloud vendor adds little.
Built: **(b) next to (d)**; the speech test (10) measures Deepgram on real Hindi recordings against it.

**SIP.** (a) Customer's carrier trunk points at a Telnyx SIP connection or a Twilio BYOC trunk, and calls arrive on the
webhooks we already have; (b) run our own SIP server (Jambonz/Asterisk) that bridges SIP to our media stream. Owner
chose **(a)**: no new server to keep alive.

**Take over a live call.** (a) supervisor talks from the browser; (b) the call is transferred to the supervisor's phone
with the transfer we already have. Owner chose **both**.

**Voice cloning.** ElevenLabs alone, or ElevenLabs and Cartesia. Owner chose **ElevenLabs**: already the main phone
voice.

**Browser voice calls (my call).** (a) a "web" telephony provider: the browser speaks our own small WebSocket protocol
and the existing call session (`runCallSession`) runs unchanged; (b) WebRTC through a media server (LiveKit). (a) reuses
everything (transcripts, recordings, tools, handoff, metering) and needs no new server; (b) gives better audio over bad
networks but adds a server. Going with **(a)**.

**Live monitoring across instances (my call).** (a) the session publishes audio and transcript lines through the
existing `Broadcast` (Redis pub/sub when set); (b) sticky routing so supervisors land on the call's instance. (a) uses
what exists; phone audio is 8 KB/s per direction, small for Redis. Going with **(a)**.

## Design

### Shared: per-employee call settings (versioned)

`employeeConfigSchema` gains a `calls` section (filled with defaults for older versions, like `escalation`):

```
calls: {
  silencePromptSec: 8..120 (default: today's idle value),
  silenceHangUpSec: 8..300 (default: today's),
  maxCallMinutes: 1..120 (default: today's VoiceLimits.maxCallMs),
  ambient: "none" | "room" | "office" | "custom" (default "none"),
  ambientVolume: 0..100 (default 15),
  voicemail: { action: "continue" | "hang_up" | "leave_message", message: string } (default continue),
  keyterms: string[] (up to 50, each up to 50 chars; default []),
}
```

`session.ts` reads its idle and max-call timers from these instead of `deps.limits` (the platform limits stay as
upper bounds). The employee page gets a "Call behaviour" card. Ambient `custom` takes an uploaded WAV loop stored like
knowledge files (per employee, not versioned, like `recordCalls`).

### 1. Voicemail detection

- `TelephonyProvider.placeCall` gains `machineDetection?: boolean` and an `amdCallbackUrl`; new optional
  `TelephonyProvider.answeredByOf(params)` reads the result into `"human" | "machine" | "unknown"`.
- Twilio and SignalWire: `MachineDetection=DetectMessageEnd`, `AsyncAmd=true`, `AsyncAmdStatusCallback`
  (`AnsweredBy`). Telnyx TeXML: the same parameter names. Plivo: `machine_detection` with `machine_detection_url`.
  Exotel and OmniDimension: not supported (OmniDimension does its own); the Call behaviour card says so for those
  numbers.
- Detection is requested only when the action is `hang_up` or `leave_message` (owner: providers charge per detection;
  `continue` keeps today's calls unchanged).
- Asynchronous detection: the media stream starts at once (no dead air for people). When the callback says
  `machine`, the API stores `Call.answeredBy` and sends a `voicemail` command to the call's session through
  `Broadcast` (any instance can receive the webhook). The session then: `hang_up` → hangs up; `leave_message` → stops
  listening and replying, waits for the end of the greeting (`machine_end_beep` / `machine_end_silence` already mean
  that), speaks `message` (template like the greeting), hangs up.
- Call lists: a call that reached voicemail and hung up counts as `NOT_REACHED` with reason `voicemail` (retried,
  see 4). A call where a message was left ends as a new row status `MESSAGE_LEFT`, never retried, so nobody hears the
  same message twice (owner's choice).

### 2. SIP trunks and Vonage

- `PhoneNumber` gains `via: "account" | "sip"` (default `account`). A SIP number skips `configureNumber` (the account
  does not own it); the Phone card shows the voice URL and status URL to put on the trunk instead.
- **Proof of ownership** (owner's choice): a SIP number starts `verifiedAt = null` and can neither take nor place calls.
  "Verify" opens a 10-minute window; the admin dials the number from any phone; the call reaches our webhook through
  the customer's trunk, and our line reads a 6-digit code (twice, then hangs up); the admin types it in the dashboard
  (3 tries, 5 windows a day per number). Correct code sets `verifiedAt`. This proves the number reaches the
  customer's trunk and the trunk reaches us. (Calling the number ourselves would loop back through the trunk to us,
  with nobody to hear a code.) Inbound SIP calls whose `To` is
  a SIP URI are read as the phone number in its user part.
- Telephony connection config gains optional SIP settings: Twilio `byocTrunkSid` (outbound calls send `Byoc`), Telnyx
  `sipConnectionId` (outbound through that connection). Outbound calls from a SIP number use them. Inbound needs no new
  code: the trunk sends calls to our existing webhook.
- Settings > Telephony shows step-by-step text for both providers (what to create in their console, which URL to
  paste).
- **Vonage** adapter (`packages/telephony/src/vonage.ts`): Voice API with JWT auth (application id + private key),
  NCCO `connect` to a WebSocket endpoint, 16 kHz linear PCM converted to and from 8 kHz mu-law at the edge (Exotel
  already converts PCM), signed webhooks (JWT). Transfer by NCCO transfer. Replaces the "coming soon" entry.

### 3. Call behaviour settings and call window

- Silence, max length, keyterms, voicemail: see the shared section. The hang-up timer runs from the "Are you still
  there?" prompt, not from the caller's last words (builder's call).
- Ambient sound: `Speaker` output and silence are mixed with a loop at `ambientVolume` and sent as a steady stream
  (20 ms frames) while the call is up, so the caller hears the room between sentences too. `room` and `office` are
  built in: `room` is generated soft noise; `office` is generated too (noise shaped like a room plus faint, random
  keyboard-like clicks), so no audio file or licence is needed (planner's call). Barge-in `clear` drops speech only; the ambient stream keeps going.
  Recordings keep what the caller heard.
- **Call window per list**: `CallList.window` (optional, `workingHoursSchema`). When set the sweep uses it instead of
  the employee's working hours.

### 4. Campaign extras

- `CallList` gains `maxAttempts` (1..10, default 1 = today) and `retryAfterMinutes` (5..1440, default 60), and
  `phoneNumberIds String[]` replacing the single `phoneNumberId` (migrated: one element).
- A row ending `NOT_REACHED` (no answer, busy, voicemail, no result) with attempts left goes back to `PENDING` with
  `retryAt = now + retryAfterMinutes`; the sweep only takes rows whose `retryAt` has passed. `FAILED` rows are not
  retried automatically (the manual Retry stays).
- Number rotation: each dial picks the list's number with the fewest calls in flight (ties: least recently used);
  the per-number concurrency cap applies per number, so more numbers means more calls at once.
- The call list page shows attempts per row and the retry time; the create form adds the fields and a multi-select of
  the employee's numbers.

### 5. Browser voice calls

- New telephony provider `web` (`packages/telephony/src/web.ts`) speaking our own JSON over WebSocket: browser sends
  `start` (signed call token), `audio` (base64 mu-law 8 kHz, 20 ms frames), `mark` echoes, `stop`; server sends `audio`,
  `mark`, `clear`, `end`. `hangsUpByClosingStream`, no transfer (handoff on a web call takes the "someone will get back
  to you" path, or the supervisor takes over in the browser).
- `POST /widget/:channelId/call` (web chat channel's origin checks and rate limits, plus the plan's voice minutes)
  creates a `Call` (`provider: "web"`, `direction: INBOUND`, `from` = the widget visitor id) and returns the stream URL
  with its token. The session is the existing `runCallSession`.
- Browser side: `getUserMedia` with echo cancellation, an AudioWorklet that resamples to 8 kHz and encodes mu-law,
  playback through a second worklet that decodes and queues audio and reports marks when a chunk has played.
  Shared module used by `widget.js` (a Call button next to the chat box, when the channel turns calls on) and by the
  dashboard's "Test call" button on the employee page (signed-in, uses the latest draft or published version, chosen).
- Web call minutes count against the plan's voice minutes; they are priced with `BILLING_PRICE_WEB_CALL_MIN` (default
  0: no phone network cost) in place of the per-minute call price (builder's call).

### 6. Live call monitoring

- The session publishes, through `Broadcast` on topic `call:<callId>`: transcript lines as they are saved, both
  audio directions (mu-law frames, batched per 100 ms), and state changes (AI speaking, supervisor joined, ended).
  Only while at least one monitor is subscribed (a presence count through the same broadcast), so idle calls cost
  nothing.
- `GET /workspaces/:id/calls/:callId/monitor` (WebSocket, members of the workspace; the call must be in the
  workspace and in progress) streams those to the dashboard. The call view gets a "Live" panel: listen (both sides
  mixed in the browser), transcript scrolling, Take over buttons. Audit row for every monitor session
  (`CallMonitorSession`: who, when, listened/took over).
- **Take over in the browser**: the supervisor's mic audio goes up the same socket as mu-law frames, the API
  broadcasts them to the session, the session stops STT-to-reply (keeps transcribing the caller for the transcript,
  marks the supervisor's lines as `AGENT`), interrupts the employee, and sends the supervisor's audio to the phone.
  "Hand back to AI" resumes normal turns. Transcript of the supervisor: their audio runs through the same STT stream
  type (a second stream) so the conversation record stays whole.
- **Take over by phone**: the supervisor enters or picks a number; the session runs the existing `handOver()` with
  that number (providers that cannot transfer, Exotel and web calls, show only the browser option).
- Takeover marks the conversation handoff state like the inbox's "take over", so the AI stays silent everywhere
  else too.

### 7. Voice cloning (ElevenLabs)

- `VoiceClone` model: organization, workspace, name, connection id (the organization's ElevenLabs connection; the
  platform key when none), ElevenLabs `voice_id`, consent text and who confirmed it, created at.
- Quota (owner's choice): clones on the platform's ElevenLabs account count against a new plan limit `voiceClones`
  (Free 0, Starter 1, Growth 3, Scale 10; custom limits on the platform pages apply). Clones on an organization's own
  ElevenLabs connection are not counted.
- Settings > Voices (admins): upload one or more samples (WAV/MP3/M4A, total up to 10 MB, 1 to 5 minutes advised),
  name, a required consent checkbox ("I have the speaker's permission to clone this voice"), Create calls ElevenLabs
  `POST /v1/voices/add`; Preview speaks a sentence; Delete calls `DELETE /v1/voices/{id}`.
- The employee's speech override voice field becomes a picker: the account's voices plus the workspace's clones
  (free text stays possible for other providers).

### 8. Hinglish speech-to-text

- Deepgram stays the default for every language; nothing switches by itself. An admin picks the self-hosted provider
  per employee or as the organization default, like any STT connection (falling back to Deepgram on connection
  failure, existing fallback rules).
- **Self-hosted IndicConformer**: a small Python service in `workers/indic-stt/` (FastAPI, WebSocket, Dockerfile,
  README with GPU requirements) running AI4Bharat's IndicConformer. Protocol: client sends binary 16-bit PCM 16 kHz,
  server answers `{type:"partial"|"final", text}`; voice activity detection on the server cuts turns. A matching
  adapter `indic_stt` in `packages/stt` (connection config: base URL, optional API key). Tested in the API suite with
  a fake server; the Python service gets its own small test with a stub model.

### 9. Custom words

- `calls.keyterms` reaches `STTProvider.open({ keyterms })` and `transcribe(..., { keyterms })`.
- Deepgram Nova-3: one `keyterm` query parameter per term. AssemblyAI streaming: `keyterms_prompt`. Others
  ignore it. Providers that ignore it are labelled on the card.

### 10. Speech-to-text comparison

- Page Settings > Speech test (admins): pick a call recording or upload a file (up to 2 minutes), optionally paste the
  correct transcript, choose providers (connected ones that can transcribe files, plus the platform's), Run.
- `POST /workspaces/:id/speech-test` transcribes with each provider in parallel (each one's own timeout), returns per
  provider: transcript, word error rate against the reference (normalized: lower case, punctuation stripped, Hindi
  and Latin script compared as written), latency, and cost (audio minutes × the provider's per-minute price from the
  catalog, `null` when unknown). Results are not stored. Each run is metered like other provider usage. Rate limited
  (10 an hour per workspace).

## Order of building

Smallest risk first, each its own commit series on one feature branch: shared call settings → silence/max length
→ custom words → voicemail → campaign retries and rotation → call window → speech test → voice cloning →
ambient sound → browser calls → live monitoring → SIP → Vonage → self-hosted IndicConformer.

## Left to the builder

- Exact provider field names, checked against each vendor's docs (record unconfirmed ones in STATUS.md).
- The ambient `office` loop source (CC0, licence noted in the repo).
- Card layouts within the shadcn rules.
- Test split per feature (fakes for every vendor, as in the existing suites).

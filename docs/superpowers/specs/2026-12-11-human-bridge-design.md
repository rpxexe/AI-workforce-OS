# Human bridge: connect a lead to their salesperson

Date: 2026-12-11. Owner request, no phase prompt. This is Phase A of the OmniDimension parity roadmap (plan
`plan-all-the-things-snuggly-valiant.md`). The owner may stop after this phase, so it has to work on its own.

## Why

The owner's product qualifies leads with an AI caller, then connects each lead to a salesperson. Later calls between the
lead and the company must reach the same salesperson. On OmniDimension this failed:
- The bridge depended on the model calling a "transfer" tool, and the model often didn't call it.
- The human-to-human part of the call was neither recorded nor transcribed.

We decide the routing in code before anyone speaks, record both people, and transcribe each person separately.

## Goals

1. **Inbound bridge.** A number set to `routing: bridge` asks the organization's **routing webhook** who should take an
   incoming call, then connects the caller to that person. Both hear a recording notice. The call is recorded.
2. **Fallback, set per number.** The fallback runs when the webhook fails, is slow (over 2 s), returns no number, or
   the person doesn't answer in 20 s.
   - `bridgeFallback: "ai"`: the number's **AI employee** answers as it does today, with the caller's memory.
   - `bridgeFallback: "message"`: the caller hears "Sorry, no one could take your call right now. We will call you
     back shortly." and a callback task is logged: a voice conversation waiting in the inbox queue with a `missed_call`
     handoff. No AI is used.

   The bridge itself never uses AI. With `message` and `bridgeAfterCall: "record"`, the call costs telephony only.
   - `bridgeAfterCall: "record"`: recording only.
   - `bridgeAfterCall: "transcript"`: recording plus speech-to-text per person.
   - `bridgeAfterCall: "summary"` (the default): recording, transcript and an LLM summary.
3. **Outbound click-to-call.** `POST /v1/calls/bridge` (and a button on a customer's page) rings the salesperson first,
   then the lead from the company number. Both hear the notice. The call is recorded.
4. **Recording and transcript.** The provider records in two channels (one per person). After the call we fetch the
   file, store it like our own recordings, and transcribe each channel separately. The transcript says who said what.
5. **Results to the owner's system.** `call.completed` carries the recording URL, the transcript and summary (when `bridgeAfterCall` includes them), and
   the `metadata` the owner passed in, returned unchanged.
6. **Every provider that can bridge:** Twilio, SignalWire, Telnyx (TeXML), Plivo, Vonage, Exotel. The Omnidimension
   provider and browser calls refuse with a clear message.

## Non-goals (later phases)

- Lead status, sentiment, extracted variables and per-employee deliveries (Phase B). `call.completed` gets a summary
  only.
- Owning leads or salespeople in our app. The owner's system decides; we only ask it.
- Ringing several salespeople, hunt groups and warm transfer with an AI whisper (later).
- Bridges started from inside an AI call (the existing handoff transfer stays as it is).

## Design

### Data model (one migration, additive)

- `PhoneNumber`:
  - `routing String @default("ai")`, either `ai` or `bridge`
  - `routingUrl String?`, the https URL of the routing webhook
  - `routingSecretSealed String?`, the signing secret sealed with the credentials key, shown once on creation
  - `bridgeFallback String @default("ai")`, either `ai` or `message`
  - `bridgeAfterCall String @default("summary")`, one of `record`, `transcript`, `summary`
  - With `bridgeFallback: message`, `admit()` skips the speech and live-version checks: no AI is needed.
- `Call`:
  - `mode String @default("ai")`, either `ai` or `bridge`
  - `metadata Json?`, the caller's metadata, returned unchanged in webhooks
  - `routing Json?`, the routing webhook's outcome (`{ outcome, latencyMs, status?, fallback? }`), shown on the call view
  - `processedAt DateTime?`, set when a bridge call's recording, transcript and summary are done (or a fallback ran)
- `CallTransfer`: `salespersonId String?`. A bridge leg is a `CallTransfer` row; the existing status, talk time and
  `/transfer` handling are reused.
- `CallParticipantRole`: add `SALESPERSON` for transcript lines and the participant row.
- `CallRecording`: add `channels Int @default(1)`. Bridge files are stored as the provider sends them (WAV/MP3), so
  `contentType` covers it.

`Call.employeeId` stays required: a bridge number keeps its AI employee as the fallback. Existing rows are unchanged.

### The routing webhook (owner's system)

```
POST {routingUrl}
X-Workforce-Signature: t=...,v1=...   (signWebhook, apps/api/src/public/webhooks.ts:43)
{ "event": "call.routing", "callId": "...", "from": "+91...", "to": "+91...", "customer": { "id", "name"? } }

200 { "to": "+91...", "salespersonId": "rahul-01", "metadata": { ... } }   bridge to this number
200 { "to": null } / non-2xx / timeout over 2000 ms                         fallback (AI or message)
```

- The URL must be public https. We reuse the SSRF guard from the `http_request` tool.
- `to` must be valid E.164. A bad number counts as no answer.
- The answer is logged on the call (latency and outcome) so the owner can debug it.

### Inbound flow (`/voice/:provider/inbound`, voice/routes.ts:458)

1. `admit()` runs the checks it runs today: the number belongs to this connection, the organization isn't suspended,
   SIP verification, and plan limits. For `routing: bridge` it creates the `Call` with `mode: bridge` and skips nothing
   else. The speech checks stay when `bridgeFallback: ai`; they are skipped for `message`.
2. Call the routing webhook with a 2 s timeout.
3. If it returns a number:
   - create a `CallTransfer` row with `salespersonId`
   - answer with `telephony.bridgeMarkup({ to, notice, actionUrl: /transfer?transferId, recordingUrl: /recording?callId, whisperUrl: /notice })`
4. Otherwise run the fallback: `connectToStream` (today's AI path) for `ai`, or `sayAndHangUp(callback message)` and a callback task for `message`.
5. `/transfer` (routes.ts:548), when the bridge leg was `no-answer`, `busy` or `failed`:
   - for a `mode: bridge` call, it runs the number's fallback (AI or message), not `TRANSFER_UNANSWERED`
   - the existing AI-handoff transfers keep today's behaviour

### Outbound flow (`POST /v1/calls/bridge` and `POST /voice/calls/bridge` for the dashboard)

```
{ "phoneNumberId": "...", "salesperson": "+91...", "lead": "+91...", "salespersonId"?: "...", "metadata"?: {...} }
```

1. Scope comes from `guards()` / the API key. The number must belong to the organization, be callable, and not be an
   unverified SIP number.
2. Create the `Call` with `mode: bridge`, `direction: OUTBOUND`, `to: lead`. Create a `CallTransfer` with `to: lead`.
3. `telephony.placeBridge({ from: number, first: salesperson, answerUrl })`. When the salesperson answers, the provider
   fetches `answerUrl`, which returns `bridgeMarkup({ to: lead, notice, ... })`, the same markup the inbound flow uses.
4. Idempotency key header, as for other `/v1` writes.

### Telephony interface (packages/telephony/src/types.ts)

Two optional methods, plus one generalised:
- `bridgeMarkup?(o: { to, notice, actionUrl, recordingUrl, whisperUrl, timeoutSec }): string`: the provider's markup
  that plays the notice, dials `to` with the notice whispered to them, and records in two channels.
- `placeBridge?(o: { from, to, answerUrl, statusCallbackUrl, timeLimitSec }): Promise<{ providerCallId }>`
- `recordingOf`, which exists for delegated calls, becomes `fetchRecording?(ref): Promise<{ audio: Buffer, contentType, channels }>`.
  It fetches the file with the connection's credentials.

| Provider | `bridgeMarkup` | Recording callback |
|---|---|---|
| Twilio, SignalWire | `<Say>` + `<Dial record="record-from-answer-dual" recordingStatusCallback action timeout=20><Number url=whisper>` | `RecordingUrl` + `RecordingSid` (fetched as `.wav`) |
| Telnyx (TeXML) | `<Say>` + the same `<Dial record="record-from-answer-dual" ...>`, URLs through `withToken`. `<Number url>` may hold only `<Gather>`/`<Hangup>`, so there is **no whisper**: the dialed person hears no notice from us | `RecordingUrl`, `RecordingSid`, `RecordingChannels` |
| Plivo | `<Speak>` + `<Record startOnDialAnswer="true" recordChannelType="stereo" fileFormat="wav" redirect="false" callbackUrl>` + `<Dial action timeout=20 confirmSound=whisper><Number>`. Dial has no record attribute; `confirmSound` (on Dial, not Number) is the whisper | `RecordUrl` + `RecordingID` |
| Vonage | NCCO `talk` + `record{split:"conversation", channels:2, format:"wav", eventUrl}` + `connect{eventType:"synchronous", timeout:20, endpoint:[{type:"phone", onAnswer:{url:whisper}}], eventUrl}` | `recording_url` + `recording_uuid` (JWT fetch) |
| Exotel | inbound: Connect applet with a Programmable Connect dynamic URL (`GET /voice/exotel/connect-to`) answering JSON `{destination:{numbers:[to]}, record:true, recording_channels:"dual", max_ringing_duration:20, start_call_playback:{playback_to:"both", type:"text", value:notice}}`; outbound: `Calls/connect` with `Record=true`, `RecordingChannels=dual` (no whisper on this API) | `RecordingUrl` in the status callback |
| Omnidimension, web | refused: "<provider> cannot bridge calls" | n/a |

Verified against the providers' docs on 2026-12-12. Dial results: Twilio and Telnyx send `DialCallStatus`
(`completed`/`busy`/`no-answer`/`canceled`/`failed`), Plivo `DialStatus` (`completed`/`busy`/`failed`/`cancel`/`timeout`/
`no-answer`); every value but `completed` runs the fallback. Not confirmed by the docs, to check live: whether Plivo
connects after `confirmSound` when no `confirmKey` is set, and whether Exotel's Programmable Connect posts the recording
to the flow's status callback.

Exotel records MP3 only and Telnyx's format is not documented. Per-person transcripts need a WAV file (we split the two
channels ourselves): an MP3 recording is stored and played, but not transcribed (logged on the call).

### Recording and transcript (`/voice/:provider/recording`)

1. The webhook is idempotent per call: a call already holding a recording ignores it.
2. In the background (retried at 30 s, 2 min and 10 min, like delegated recordings): `fetchRecording`, then store through
   `saveRecording` (`voice/recording.ts`) with `channels: 2`.
3. A 2-channel 16-bit WAV is split into its channels. Each channel is cut into speech segments by loudness (20 ms frames,
   gaps under 700 ms joined, segments at most 30 s), and each segment is transcribed with the organization's file-capable
   STT (`STTProvider.transcribe`). The left channel is the call's first leg (the caller inbound, the salesperson outbound),
   the right one the dialed person. The STT returns plain text, so a segment's start is its `offsetMs`.
4. `CallTranscript` rows with `speaker: CUSTOMER | SALESPERSON`, merged by `offsetMs`, saved with the conversation and
   message log the way a delegated call's report is (`saveReport`).
5. For `summary`, customer memory runs on it (`memory.remember`), which writes the conversation's summary. Then
   `Call.processedAt` is set. The `call.completed` scan waits for `processedAt` on bridge calls, or 15 minutes after the
   call ended if no recording ever comes.

### Recording notice

The text is `"This call is recorded."`, the line the AI greeting already uses. It is spoken in the number's language
using the fixed lines (`LINES_BY_LANGUAGE`, session.ts:78-116). It always plays on bridge calls; there's no setting to
turn it off (consent).

### Billing

Bridge minutes are metered as `voice_minutes` with `meta.mode = bridge`, priced by `BILLING_PRICE_BRIDGE_MINUTE`
(default the call-minute price until the owner sets it) through `billing/meter.ts:77`. They are free on the
organization's own connection, as today. If the AI answers as a fallback, those minutes are billed as normal AI
minutes.

### Dashboard (shadcn only)

- **Number settings** (`employee-phone.tsx`):
  - Routing: AI employee / Bridge to a person
  - Routing webhook URL
  - "Show secret" once, "Rotate"
  - "Send test", which posts a sample and shows the answer and latency
- **Customer page:** a "Call with a salesperson" button. It opens a dialog to pick the number and type the salesperson's
  phone, then calls the dashboard bridge route.
- **Call view** (`call-view.tsx`):
  - a "Bridge" badge
  - the bridge leg: who, status, talk time
  - the routing webhook outcome
  - a 2-channel player (mono mix with an L/R toggle)
  - transcript lines labelled "Salesperson"
- **Calls table:** a mode filter (AI / Bridge).

### Public API and docs

- `packages/shared/src/public-api.ts` gets the bridge route, `metadata` on calls, and `mode` and the `SALESPERSON`
  speaker in call payloads.
- `call.routing` is documented as a webhook the organization implements.
- The TypeScript and Python SDKs are regenerated from `/v1/openapi.json`.

## Security

- The organization comes from the session or API key, never from the body (`guards()`).
- The routing secret is sealed at rest and shown once.
- The routing URL is public https only (SSRF guard), with a 2 s timeout and a 16 KB answer cap.
- The provider webhooks are signature-checked as today. The new `/recording` and `/notice` routes use the same
  `verified()`.
- Recording files are fetched only from the provider's own host, with the connection's credentials.

## Testing (local Docker Postgres, faked providers, `voice.test.ts` style)

1. Inbound: the webhook returns a number, and each provider's markup contains the dial, the record and the notice.
2. Inbound: webhook timeout, 500 or `to: null` all run the fallback: `ai` gives `connectToStream` and the AI session runs; `message` gives the callback message and a callback task, with no speech providers needed.
3. Inbound: the bridge leg's `no-answer` reaches `/transfer`, which runs the fallback. An AI-handoff transfer
   still gets `TRANSFER_UNANSWERED`.
4. Outbound: `placeBridge` is called with the salesperson first, the answer URL returns the markup for the lead, and an
   unverified SIP number is refused.
5. Recording: a duplicate webhook is ignored, the 2-channel file is stored, the transcript is labelled per channel and
   merged by offset, and `call.completed` carries the transcript, summary and metadata. `bridgeAfterCall: record` skips the transcript and summary, and `transcript` skips the summary.
6. Scope: another organization's number or call id gets a 404.
7. Omnidimension and web: a clear refusal.

Live check (owner), on each provider: an inbound call with the salesperson answering; one with them not answering,
where the AI should answer; an outbound click-to-call. Then check the recording, the transcript and the webhook
payload.

## Open questions

- The fixed price for bridge minutes (`BILLING_PRICE_BRIDGE_MINUTE`): it defaults to the call-minute price.
- Exotel inbound needs the owner to add a Connect applet in Exotel's flow builder (the same shortcut as today's
  Voicebot applet).

# Phase C: call quality (F5 speech options + F2 call event timeline)

Roadmap section 3. Owner go-ahead 2026-12-12 ("now do the phase C").

## What gets built

All new settings live in the employee's versioned `calls` settings (`callSettingsSchema`), each with a default, so
versions saved earlier read the same as before (`configOf` merges defaults).

| Setting | Default | What it does |
|---|---|---|
| `listening` `{preset, endpointingMs, minWordsToInterrupt}` | default, 400 ms, 1 word | Presets: quiet office, noisy street, elderly callers, custom. `endpointingMs` goes to the speech recognizer (Deepgram `endpointing`, ElevenLabs VAD silence, AssemblyAI end-of-turn silence). `minWordsToInterrupt` is applied in the session to barge-in. |
| `languages` + `languageSwitch` (`fixed`, `first_turn`, `any_time`) | none, fixed | Extra languages the caller may use. Deepgram listens with `multi`; the language it detects switches speech synthesis, fixed lines and the reply language (once, or on every turn). Other recognizers stay on the employee's language. |
| `idleMessages` (up to 3) | none | Said one after another on silence, before the goodbye. None: today's "Are you still there?", in the caller's current language. |
| `endCallWhen` | empty | Added to the prompt: when to end the call with `end_call` (the model says its own goodbye). |
| `fillers` | off | A short phrase ("One moment.") synthesized once per voice and language, cached in the process, played only when the reply's first audio is later than 700 ms. |
| `hesitations` | off | Prompt-level: the model may use a natural "um" or "let me see". |
| `ringSeconds` (0 to 10) | 0 | Inbound calls hear a ring tone this long before the greeting. |
| `screener` `{enabled, message}` | on, default line | Outbound calls: a call-screening assistant's phrases are recognised, the employee introduces itself in one line and waits. The model is not asked. |
| `welcomeInterruptible` | on | Off: the caller cannot talk over the greeting. |
| `voiceSpeed` (0.7 to 1.3) | 1 | Passed to speech synthesis where the provider supports speed (ElevenLabs, OpenAI, Google, Azure, PlayHT). |
| `knowledgeTerms` | off | Up to 20 names taken from the employee's knowledge are added to the recognizer's key terms. |

Greetings fill `{{variables}}` from the call's lead details and variables; unknown ones are dropped.

**DTMF.** Digits the caller presses (Twilio, SignalWire, Plivo, Telnyx, Exotel already parse them) become a caller turn
("Pressed 1 2") after 1.5 s without another digit. A new `send_dtmf` tool lets the employee press digits in a phone menu:
the session plays in-band DTMF tones into the call, so it works on every provider with no provider API.

**Call event timeline (F2).** A `CallEvent` table (`callId`, `type`, `offsetMs`, `data`). The session always records
`stt_final`, `llm_first_token`, `tts_first_audio`, `barge_in`, `tool_call`, `transfer`, `silence`, `voicemail`,
`screener`, `filler`, `dtmf`, `language` and a `noise` level (dBFS of the quietest tenth of the caller's audio), and
writes them in one insert when the call ends. Phase D reads them (replay, latency profile).

## Not built, and why

- Noise-reduction switch: none of our live recognizers takes one; the per-call noise level is measured instead.
- Dynamic (model-written) idle messages, VAD confidence and minimum speech length: kept out to stay small.
- LLM fallback models and per-model latency: they belong to model routing and analysis (Phase D).
- Voice catalog filters and side-by-side comparison: the voice picker and speech comparison exist already.
- Voicemail "leave a message once" and max call length already work.

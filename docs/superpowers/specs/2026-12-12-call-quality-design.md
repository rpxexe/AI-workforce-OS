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

**Call event timeline (F2).** A `CallEvent` table (`callId`, `type`, `offsetMs`, `data`). The session always records
`stt_final`, `llm_first_token`, `tts_first_audio`, `barge_in`, `tool_call`, `transfer`, `silence`, `voicemail`,
`screener`, `filler`, `language` and a `noise` level (dBFS of the quietest tenth of the caller's audio), and
writes them in one insert when the call ends. Phase D reads them (replay, latency profile).

## Not built, and why

- Key presses (DTMF): removed at the owner's request; calls should not feel like an IVR menu.
- Noise-reduction switch: none of our live recognizers takes one; the per-call noise level is measured instead.

## Added after review (owner, 2026-12-12)

- `listening.confidence` (unsure speech ignored) and `listening.minSpeechMs` (talk this long to interrupt).
- `idleMode: "ai"`: the model writes each silence prompt from the last 6 transcript lines, within 1.5 s, else the fixed one.
- P50/P95 time to answer per model on Model routing > Usage. LLM fallback models already existed (policies).
- Compare voices: one line from up to 3 voices, side by side, with time to first audio.
- Handover lines sound like a person passing the phone, in English, Hindi and Hinglish.
- Voicemail "leave a message once" and max call length already work.

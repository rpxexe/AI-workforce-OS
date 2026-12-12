# Plan: call quality (Phase C)

Spec: `docs/superpowers/specs/2026-12-12-call-quality-design.md`. Branch `feat/call-quality` from `feat/post-call`.

1. Shared: new `callSettingsSchema` fields with defaults, `LISTENING_PRESET_VALUES`, `CALL_EVENT_TYPES`, `send_dtmf` in `TOOL_NAMES`.
2. Speech: STT `endpointingMs` and `languages` (Deepgram, ElevenLabs, AssemblyAI); Deepgram reports the turn's language. TTS `speed` and `voice`.
3. Database: `CallEvent` model, migration `20261212150000_call_events` (written by hand: no local database that day).
4. Session: event timeline, current language, idle prompts, fillers, ring, screener, greeting variables and lock, barge-in word count, DTMF in and out, knowledge terms, noise level.
5. Runtime: tool events carry their input; `callSection` adds hesitations and the end-call condition to the phone prompt.
6. Tool `send_dtmf`; dashboard catalog entries.
7. Dashboard: "Call quality" card on the employee form.
8. Tests: `call-quality.test.ts` (filler only when late, clip cache, tones, noise meter, greeting variables, knowledge terms, prompt lines); `call-settings.test.ts` defaults.
9. Docs: STATUS, DECISIONS, ARCHITECTURE.

import assert from "node:assert/strict";
import { test } from "node:test";
import { callTone, eventLabel, formatDuration, formatSeconds, statusLabel } from "./call-format.ts";

test("callTone colors a call by how it ended", () => {
  assert.equal(callTone("COMPLETED"), "success");
  for (const s of ["NO_ANSWER", "BUSY", "CANCELED"] as const) assert.equal(callTone(s), "warning");
  assert.equal(callTone("FAILED"), "destructive");
  for (const s of ["QUEUED", "RINGING", "IN_PROGRESS"] as const) assert.equal(callTone(s), "muted");
});

test("formatDuration reads like a clock", () => {
  assert.equal(formatDuration(143), "2:23");
  assert.equal(formatDuration(0), "0:00");
  assert.equal(formatDuration(3725), "1:02:05");
  assert.equal(formatDuration(null), "—");
});

test("statusLabel says the status in words", () => {
  assert.equal(statusLabel("NO_ANSWER"), "No answer");
  assert.equal(statusLabel("IN_PROGRESS"), "In progress");
  assert.equal(statusLabel("COMPLETED"), "Completed");
});

test("timeline events read as plain sentences; per-turn steps are left out", () => {
  assert.equal(eventLabel({ type: "tts_first_audio", data: { ms: 1240 } }), "Answer started after 1.2 s");
  assert.equal(eventLabel({ type: "tool_call", data: { tool: "end_call", status: "SUCCEEDED" } }), "Tool end_call: succeeded");
  assert.equal(eventLabel({ type: "dtmf", data: { digit: "5", direction: "in" } }), "Caller pressed 5");
  assert.equal(eventLabel({ type: "stt_final", data: { chars: 4 } }), null);
  assert.equal(eventLabel({ type: "llm_first_token", data: null }), null);
  assert.equal(formatSeconds(12_400), "12 s");
});

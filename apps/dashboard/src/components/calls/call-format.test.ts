import assert from "node:assert/strict";
import { test } from "node:test";
import { callTone, formatDuration, statusLabel } from "./call-format.ts";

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

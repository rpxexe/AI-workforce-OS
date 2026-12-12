// Phase D, call analysis: the parts that need no database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { latencyOf } from "@workforce/shared";

test("a call's response-time profile comes from when each answer's audio started", () => {
  const answer = (ms: number) => ({ type: "tts_first_audio" as const, data: { ms } });
  const events = [answer(900), { type: "barge_in" as const, data: { words: 2 } }, answer(700), answer(3000), answer(800), { type: "tts_first_audio" as const, data: null }];
  assert.deepEqual(latencyOf(events), { turns: 4, p50Ms: 800, p95Ms: 3000, maxMs: 3000 });
  assert.equal(latencyOf([{ type: "barge_in", data: null }]), null, "the employee never answered");
});

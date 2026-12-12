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

test("an alert reads as one sentence with the value, the threshold and the window", async () => {
  const { alertText } = await import("./call-alerts.ts");
  assert.equal(
    alertText("slow_answers", 4.2, 3, 60, "Sales"),
    "Slow answers in Sales: the slowest 5% of answers took 4.2 seconds (alert above 3) in the last 60 minutes.",
  );
  assert.equal(alertText("connect_rate", 18, 30, 120, "Sales"), "Connect rate drop in Sales: 18% of outbound calls reached a person (alert below 30%) in the last 120 minutes.");
});

test("speaker turns from the model: valid ones kept, the same speaker's turns joined, code fences ignored", async () => {
  const { parseTurns } = await import("@workforce/agent-runtime");
  const text = 'Sure:\n```json\n{"turns":[{"speaker":"agent","text":"Hello, Acme."},{"speaker":"agent","text":"How can I help?"},{"speaker":"robot","text":"x"},{"speaker":"customer","text":"  I want a quote. "}]}\n```';
  assert.deepEqual(parseTurns(text), [
    { speaker: "agent", text: "Hello, Acme. How can I help?" },
    { speaker: "customer", text: "I want a quote." },
  ]);
  assert.deepEqual(parseTurns("no json here"), []);
});

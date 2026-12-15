import assert from "node:assert/strict";
import { test } from "node:test";
import { avoChips } from "./avo-chips.ts";

test("avoChips: failures first, Hindi for English employees, the basics always", () => {
  assert.deepEqual(avoChips({ hasFailures: false, language: "hi" }), ["Shorter replies", "Sound friendlier"]);
  assert.deepEqual(avoChips({ hasFailures: true, language: "hi" }), ["Fix the latest failures", "Shorter replies", "Sound friendlier"]);
  assert.deepEqual(avoChips({ hasFailures: false, language: "en-IN" }), ["Shorter replies", "Sound friendlier", "Add Hindi + English"]);
});

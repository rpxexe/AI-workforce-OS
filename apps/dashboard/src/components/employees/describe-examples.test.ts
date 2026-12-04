import assert from "node:assert/strict";
import { test } from "node:test";
import { describeExamples, isIndianZone } from "./describe-examples.ts";

const none = { sources: [], whatsapp: false, phone: false, india: false };

test("examples from what the workspace has come first, then general ones, at most 6", () => {
  const examples = describeExamples({ sources: ["Price list", "Brochure"], whatsapp: true, phone: true, india: true });
  assert.equal(examples.length, 6);
  assert.match(examples[0]!, /"Price list" on WhatsApp/);
  assert.match(examples[1]!, /answers calls on our number in Hindi and English/);
  assert.match(examples[2]!, /WhatsApp assistant/);
  assert.match(examples[3]!, /"Brochure"/);
  assert.match(examples[4]!, /Pune/);
});

test("an empty workspace gets the general examples for its region", () => {
  assert.equal(describeExamples(none).length, 3);
  assert.ok(describeExamples(none).every((e) => !/Hindi|Pune|GST/.test(e)));
  assert.ok(describeExamples({ ...none, india: true }).some((e) => /Pune/.test(e)));
  assert.equal(isIndianZone("Asia/Kolkata"), true);
  assert.equal(isIndianZone("Europe/London"), false);
});

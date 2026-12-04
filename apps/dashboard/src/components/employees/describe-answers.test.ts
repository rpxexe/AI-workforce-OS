import assert from "node:assert/strict";
import { test } from "node:test";
import { allAnswers } from "./describe-answers.ts";

test("allAnswers keeps earlier rounds and lets a new answer replace an old one", () => {
  const round1 = allAnswers([], { "Webhook URL?": "https://hooks.clinic.in/new", "Hours?": "" });
  assert.deepEqual(round1, [{ question: "Webhook URL?", answer: "https://hooks.clinic.in/new" }]);
  const round2 = allAnswers(round1, { "Hours?": "9 to 6", "Webhook URL?": "https://hooks.clinic.in/v2" });
  assert.deepEqual(round2, [
    { question: "Webhook URL?", answer: "https://hooks.clinic.in/v2" },
    { question: "Hours?", answer: "9 to 6" },
  ]);
});

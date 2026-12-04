import assert from "node:assert/strict";
import { test } from "node:test";
import { allAnswers } from "./describe-answers.ts";

test("allAnswers keeps every question asked: answers replace older ones, skipped ones stay as blanks", () => {
  const round1 = allAnswers([], ["Webhook URL?", "Hours?"], { "Webhook URL?": " https://hooks.clinic.in/new ", "Hours?": "" });
  assert.deepEqual(round1, [
    { question: "Webhook URL?", answer: "https://hooks.clinic.in/new" },
    { question: "Hours?", answer: "" },
  ]);
  const round2 = allAnswers(round1, ["Hours?", "Webhook URL?"], { "Hours?": "9 to 6", "Webhook URL?": "" });
  assert.deepEqual(round2, [
    { question: "Webhook URL?", answer: "https://hooks.clinic.in/new" }, // a blank does not wipe an answer
    { question: "Hours?", answer: "9 to 6" },
  ]);
});

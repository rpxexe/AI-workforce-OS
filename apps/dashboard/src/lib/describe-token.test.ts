import assert from "node:assert/strict";
import { test } from "node:test";
import { tokenAt } from "./describe-token.ts";

test("tokenAt: a trigger at the start or after a space, with what is typed after it", () => {
  assert.deepEqual(tokenAt("/pl", 3), { kind: "/", query: "pl", start: 0 });
  assert.deepEqual(tokenAt("use @Price", 10), { kind: "@", query: "Price", start: 4 });
  assert.deepEqual(tokenAt("hi @", 4), { kind: "@", query: "", start: 3 });
});

test("tokenAt: nothing inside emails, URLs, after a finished word, or before the caret's word", () => {
  assert.equal(tokenAt("mail desk@clinic.in", 19), null);
  assert.equal(tokenAt("see https://x.com/a", 19), null);
  assert.equal(tokenAt("@Price list", 11), null);
  assert.equal(tokenAt("/plan now", 9), null);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { distinctTags, parseTags } from "./tags.ts";

test("parseTags splits on commas, trims, lower-cases and drops blanks and repeats", () => {
  assert.deepEqual(parseTags(" Sales, VIP,,sales , "), ["sales", "vip"]);
  assert.deepEqual(parseTags(""), []);
});

test("distinctTags lists every tag once, alphabetically", () => {
  assert.deepEqual(distinctTags([{ tags: ["vip", "sales"] }, { tags: ["sales", "hindi"] }, { tags: [] }]), ["hindi", "sales", "vip"]);
});

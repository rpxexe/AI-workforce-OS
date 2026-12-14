import assert from "node:assert/strict";
import { test } from "node:test";
import { fillPreview } from "./mapping.ts";

test("fillPreview fills columns and fixed text", () => {
  assert.equal(fillPreview("Hi {{1}}, order {{2}}", [{ column: "name" }, { text: "#42" }], { name: "Asha" }), "Hi Asha, order #42");
});

test("fillPreview leaves a placeholder visible when its column is missing or unmapped", () => {
  assert.equal(fillPreview("Hi {{1}}, order {{2}}", [{ column: "name" }, { column: "order" }], { name: "Asha" }), "Hi Asha, order {{2}}");
  assert.equal(fillPreview("Hi {{1}} {{3}}", [{ text: "A" }], {}), "Hi A {{3}}");
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { EMPLOYEE_TEMPLATES } from "@workforce/shared";
import { templatesIn } from "./templates.ts";

test("templatesIn keeps list order and filters by category", () => {
  assert.deepEqual(templatesIn("all"), EMPLOYEE_TEMPLATES);
  const sales = templatesIn("sales");
  assert.ok(sales.length > 0);
  assert.ok(sales.every((t) => t.category === "sales"));
  assert.deepEqual(sales, EMPLOYEE_TEMPLATES.filter((t) => t.category === "sales"));
});

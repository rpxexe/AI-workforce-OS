import assert from "node:assert/strict";
import { test } from "node:test";
import type { EvalRunInfo, PublishCheck } from "@workforce/shared";
import { publishCheckMessage } from "./publish-check.ts";

const run = { total: 5 } as EvalRunInfo;
const failure = { caseId: "c", name: "Upset caller", conversationId: "v", finding: null };

test("publishCheckMessage warns unless every simulation passed (or there are none)", () => {
  const check = (status: PublishCheck["status"], failed: PublishCheck["failed"] = []): PublishCheck => ({ status, run, failed });
  assert.deepEqual(publishCheckMessage(check("passed"), 3), { tone: "ok", text: "All 5 simulations passed" });
  assert.deepEqual(publishCheckMessage(check("failed", [failure, failure]), 3), { tone: "warn", text: "2 of 5 simulations failed" });
  assert.deepEqual(publishCheckMessage({ status: "not_run", run: null, failed: [] }, 3), { tone: "warn", text: "Simulations have not run on version 3" });
  assert.deepEqual(publishCheckMessage(check("running"), 3), { tone: "warn", text: "Simulations are still running" });
  assert.deepEqual(publishCheckMessage({ status: "no_simulations", run: null, failed: [] }, 3), { tone: "ok", text: "Add simulations to test before publishing" });
});

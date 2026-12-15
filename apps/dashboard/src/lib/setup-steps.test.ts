import assert from "node:assert/strict";
import { test } from "node:test";
import type { EmployeeSummary } from "@workforce/shared";
import { setupSteps } from "./setup-steps.ts";

const employee = (publishedVersion: number | null): EmployeeSummary => ({
  id: "e1", name: "Asha", role: "Receptionist", description: "", avatar: "bot", language: "en",
  status: "DRAFT", latestVersion: 1, publishedVersion, updatedAt: "2026-01-01T00:00:00.000Z", tags: [],
});
const summary = (list: EmployeeSummary[], setup = { knowledgeSources: 0, testChats: 0, channels: 0 }) => ({
  employees: { counts: { ACTIVE: 0, PAUSED: 0, DRAFT: list.length, ARCHIVED: 0 }, list },
  setup,
});

test("setupSteps: an empty workspace has nothing done and every link starts at creating an employee", () => {
  const steps = setupSteps(summary([]));
  assert.deepEqual(steps.map((s) => s.key), ["create-employee", "add-knowledge", "test-chat", "connect-channel", "publish"]);
  assert.equal(steps.filter((s) => s.done).length, 0);
  assert.equal(steps[2]!.href, "/employees/new");
});

test("setupSteps: each step ticks from its own count and links to the latest employee", () => {
  const steps = setupSteps(summary([employee(1)], { knowledgeSources: 2, testChats: 1, channels: 1 }));
  assert.ok(steps.every((s) => s.done));
  assert.equal(steps[2]!.href, "/employees/e1/chat");
  assert.equal(steps[3]!.href, "/employees/e1?tab=channels");
  const draft = setupSteps(summary([employee(null)]));
  assert.deepEqual(draft.map((s) => s.done), [true, false, false, false, false]);
});

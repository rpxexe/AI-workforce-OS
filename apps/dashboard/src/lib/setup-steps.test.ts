import assert from "node:assert/strict";
import { test } from "node:test";
import type { EmployeeSummary } from "@workforce/shared";
import { currentStep, parseSkipped, setupSteps } from "./setup-steps.ts";
import { employeeFromPath, nextInFlow, SETUP_FLOW, stepPage, TOURS } from "./tours.ts";

const employee = (publishedVersion: number | null): EmployeeSummary => ({
  id: "e1", name: "Asha", role: "Receptionist", description: "", avatar: "bot", language: "en",
  status: "DRAFT", latestVersion: 1, publishedVersion, updatedAt: "2026-01-01T00:00:00.000Z",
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

test("tours: every step has a target, and :employee pages fall back to the list without an employee", () => {
  for (const [id, tour] of Object.entries(TOURS)) {
    assert.ok(tour.steps.length > 0, id);
    for (const step of tour.steps) {
      assert.ok(step.title && step.body, `${id}: ${step.title}`);
      // A step either points at something or waits for something; a wait step always knows what it waits for.
      assert.ok(step.target || step.advanceOn === "wait", `${id}: ${step.title} has no target`);
      if (step.advanceOn === "wait") assert.ok(step.until, `${id}: ${step.title} waits for nothing`);
    }
  }
  assert.equal(stepPage(TOURS["test-chat"].steps[1]!, "e1"), "/employees/e1/chat");
  assert.equal(stepPage(TOURS["test-chat"].steps[1]!, null), "/employees");
  assert.equal(stepPage(TOURS.welcome.steps[0]!, "e1"), undefined);
});

test("setup flow: follows the checklist order, skips parts already done, ends after Publish", () => {
  assert.deepEqual([...SETUP_FLOW], setupSteps(summary([])).map((s) => s.key));
  assert.equal(nextInFlow("create-employee", []), "add-knowledge");
  assert.equal(nextInFlow("create-employee", ["add-knowledge", "test-chat"]), "connect-channel");
  assert.equal(nextInFlow("publish", []), null);
  assert.equal(nextInFlow("welcome", []), null);
});

test("employeeFromPath: the id on employee pages, not the New page", () => {
  assert.equal(employeeFromPath("/employees/abc"), "abc");
  assert.equal(employeeFromPath("/employees/abc/chat"), "abc");
  assert.equal(employeeFromPath("/employees/new"), null);
  assert.equal(employeeFromPath("/knowledge/abc"), null);
});

test("skipping: the current step is the first neither done nor skipped; bad storage counts as nothing skipped", () => {
  const steps = setupSteps(summary([employee(null)]));
  assert.equal(currentStep(steps, [])?.key, "add-knowledge");
  assert.equal(currentStep(steps, ["add-knowledge", "test-chat"])?.key, "connect-channel");
  assert.equal(currentStep(steps, ["add-knowledge", "test-chat", "connect-channel", "publish"]), undefined);
  assert.deepEqual(parseSkipped('["test-chat"]'), ["test-chat"]);
  assert.deepEqual(parseSkipped("not json"), []);
  assert.deepEqual(parseSkipped('{"a":1}'), []);
  assert.deepEqual(parseSkipped(null), []);
});

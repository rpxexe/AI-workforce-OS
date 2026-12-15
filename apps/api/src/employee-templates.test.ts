// No database.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AVATARS,
  CHANNEL_KINDS,
  EMPLOYEE_TEMPLATES,
  MARKETPLACE_CATEGORIES,
  TOOL_NAMES,
  employeeConfigSchema,
  templateByKey,
  templateDraft,
  toolConfigSchemas,
} from "@workforce/shared";

test("every template is a valid employee with valid tools", () => {
  assert.ok(EMPLOYEE_TEMPLATES.length >= 12);
  assert.equal(new Set(EMPLOYEE_TEMPLATES.map((t) => t.key)).size, EMPLOYEE_TEMPLATES.length, "keys are unique");
  for (const t of EMPLOYEE_TEMPLATES) {
    const config = employeeConfigSchema.safeParse(t.config);
    assert.ok(config.success, `${t.key}: ${config.error?.message}`);
    assert.ok(t.config.systemInstructions.length > 100, `${t.key} has real instructions`);
    assert.ok(AVATARS.includes(t.config.avatar));
    for (const tool of t.tools) {
      assert.ok(TOOL_NAMES.includes(tool.name), `${t.key}: ${tool.name}`);
      assert.ok(toolConfigSchemas[tool.name].safeParse(tool.config).success, `${t.key}: ${tool.name} settings need nothing from the owner`);
    }
    for (const name of t.setUpLater) assert.ok(TOOL_NAMES.includes(name) && !t.tools.some((x) => x.name === name), `${t.key}: ${name}`);
    for (const c of t.channels) assert.ok(CHANNEL_KINDS.includes(c));
  }
});

test("every marketplace category has a template, and the starter cards are kept", () => {
  for (const category of Object.keys(MARKETPLACE_CATEGORIES)) assert.ok(EMPLOYEE_TEMPLATES.some((t) => t.category === category), category);
  for (const name of ["Receptionist", "Appointment booker", "Sales caller", "Support agent", "Lead qualifier"])
    assert.ok(EMPLOYEE_TEMPLATES.some((t) => t.name === name), name);
});

test("a template becomes a draft for the New employee form, in the viewer's time zone", () => {
  const t = templateByKey("appointment-booker");
  assert.ok(t);
  const draft = templateDraft(t, "Asia/Kolkata");
  assert.equal(draft.config.workingHours.timezone, "Asia/Kolkata");
  assert.equal(draft.config.name, t.config.name);
  assert.deepEqual(draft.tools, t.tools);
  assert.deepEqual(draft.missing, []);
  assert.deepEqual(draft.knowledgeSourceIds, []);
  assert.equal(templateByKey("nope"), undefined);
});

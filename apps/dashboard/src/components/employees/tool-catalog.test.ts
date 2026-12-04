import assert from "node:assert/strict";
import { test } from "node:test";
import { TOOL_NAMES, type ToolInfo, type ToolName } from "@workforce/shared";
import { fromConfig } from "./tool-config.ts";
import { groupTools, invalidTools, needsSetup, toolCopy } from "./tool-catalog.ts";

const info = (name: string, title = "x") => ({ name, title, description: "", permissions: [], timeoutMs: 1, retry: { attempts: 1, backoffMs: 0 } }) as unknown as ToolInfo;

test("every ToolName has copy", () => {
  for (const name of TOOL_NAMES) {
    const copy = toolCopy(info(name));
    assert.notEqual(copy.group, "Other", name);
    assert.ok(copy.blurb.length >= 1 && copy.blurb.length < 70, `${name}: ${copy.blurb}`);
    assert.notEqual(copy.label, "x", name);
  }
});

test("groupTools orders groups and drops empty ones", () => {
  const groups = groupTools([info("send_sms"), info("calendar_cancel"), info("run_workflow")]);
  assert.deepEqual(
    groups.map((g) => g.group),
    ["Calendar", "Messages", "Automations & integrations"],
  );
});

test("unknown tool falls back", () => {
  const copy = toolCopy(info("future_tool", "Future"));
  assert.equal(copy.label, "Future");
  assert.equal(copy.group, "Other");
  const groups = groupTools([info("future_tool", "Future"), info("send_sms")]);
  assert.equal(groups.at(-1)?.group, "Other");
});

test("needsSetup", () => {
  const empty = (name: ToolName) => ({ ...fromConfig(name, {}), on: true });
  assert.equal(needsSetup("send_sms", empty("send_sms")), true);
  assert.equal(needsSetup("lookup_customer", empty("lookup_customer")), false);
});

test("invalidTools skips tools the dashboard does not know yet", () => {
  const errors = invalidTools([
    { name: "future_tool" as ToolName, config: {} },
    { name: "send_sms", config: {} },
    { name: "lookup_customer", config: {} },
  ]);
  assert.deepEqual(Object.keys(errors), ["send_sms"]);
});

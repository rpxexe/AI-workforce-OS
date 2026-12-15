import assert from "node:assert/strict";
import { test } from "node:test";
import { toolConfigSchemas, TOOL_NAMES } from "@workforce/shared";
import { DEFAULT_LEAD_FIELDS, emptyToolDraft, fromConfig, toConfig, unavailableWorkflowIds } from "./tool-config.ts";

const draft = (patch: object) => ({ ...emptyToolDraft(), ...patch });

test("toConfig/fromConfig round-trip each tool's settings", () => {
  const configs = {
    http_request: { allowedHosts: ["api.example.com", "b.example.com"] },
    send_webhook: { url: "https://hooks.example.com/x" },
    calendar_book_meeting: { reminderMinutes: 15 },
    run_workflow: { workflowIds: ["w1", "w2"] },
    send_sms: {
      phoneNumberId: "p1",
      dlt: { entityId: "E1", senderId: "ABCDEF", templates: [{ name: "otp", templateId: "T1", text: "Code {#var#}" }] },
    },
    schedule_callback: { phoneNumberId: "p2" },
    send_whatsapp: {
      templates: [
        { name: "booking_reminder", language: "en_US", text: "Hi {{1}}" },
        { name: "follow_up", language: "en", text: "Still interested, {{1}}?", contentSid: `HX${"0".repeat(32)}` },
      ],
    },
    capture_lead: { fields: ["name", "budget"], webhookUrl: "https://hooks.example.com/lead" },
    sheets_lookup: { column: "Phone", sheet: { sealed: "abc", hint: "…edit#gid" } },
  } as const;
  for (const [name, config] of Object.entries(configs)) {
    const n = name as keyof typeof configs;
    assert.deepEqual(toConfig(n, fromConfig(n, config)), config, name);
    assert.ok(toolConfigSchemas[n].safeParse(toConfig(n, fromConfig(n, config))).success, name);
  }
  assert.deepEqual(toConfig("send_sms", fromConfig("send_sms", { phoneNumberId: "p1" })), { phoneNumberId: "p1" });
  assert.deepEqual(toConfig("schedule_callback", fromConfig("schedule_callback", {})), {});
  for (const n of TOOL_NAMES) assert.ok(toolConfigSchemas[n]);
});

test("capture_lead fields split on lines and trimmed", () => {
  const config = toConfig("capture_lead", draft({ fields: " name \n\nbudget\r\n  need  \n", webhookUrl: "  " }));
  assert.deepEqual(config, { fields: ["name", "budget", "need"] });
});

test("capture_lead with empty or blank fields omits them so the schema default applies", () => {
  for (const fields of ["", "  \n \r\n"]) {
    const config = toConfig("capture_lead", draft({ fields }));
    assert.deepEqual(config, {});
    assert.deepEqual(toolConfigSchemas.capture_lead.parse(config).fields, [...DEFAULT_LEAD_FIELDS]);
  }
});

test("workflow ids missing from the available list are reported, not dropped", () => {
  const d = draft({ workflowIds: ["a", "gone"] });
  assert.deepEqual(unavailableWorkflowIds(d.workflowIds, ["a", "b"]), ["gone"]);
  assert.deepEqual(toConfig("run_workflow", d), { workflowIds: ["a", "gone"] });
});

test("sheets_lookup: the loaded link is remembered so a replacement can be undone", () => {
  const sheet = { sealed: "abc", hint: "Sheet …KEY789" };
  const d = fromConfig("sheets_lookup", { column: "Phone", sheet });
  assert.deepEqual(d.savedSheet, sheet);
  assert.deepEqual(toConfig("sheets_lookup", { ...d, sheet: null, sheetUrl: "" }), { column: "Phone" });
  assert.deepEqual(toConfig("sheets_lookup", { ...d, sheet: d.savedSheet, sheetUrl: "" }), { column: "Phone", sheet });
});

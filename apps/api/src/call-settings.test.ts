import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_IDLE_SEC, DEFAULT_MAX_CALL_MIN, callSettingsSchema, defaultCallSettings } from "@workforce/shared";

test("leave_message needs a message", () => {
  const r = callSettingsSchema.safeParse({ ...defaultCallSettings(), voicemail: { action: "leave_message", message: "" } });
  assert.ok(!r.success);
  assert.deepEqual(r.error.issues[0]?.path, ["voicemail", "message"]);
});

test("keyterms: at most 50, trimmed and de-duplicated", () => {
  const base = defaultCallSettings();
  assert.ok(!callSettingsSchema.safeParse({ ...base, keyterms: Array.from({ length: 51 }, (_, i) => `t${i}`) }).success);
  const r = callSettingsSchema.parse({ ...base, keyterms: [" Acme ", "Acme"] });
  assert.deepEqual(r.keyterms, ["Acme"]);
});

test("defaults keep today's idle and length limits", () => {
  assert.deepEqual(defaultCallSettings(), {
    silencePromptSec: DEFAULT_IDLE_SEC,
    silenceHangUpSec: DEFAULT_IDLE_SEC,
    maxCallMinutes: DEFAULT_MAX_CALL_MIN,
    ambient: "none",
    ambientVolume: 15,
    voicemail: { action: "continue", message: "" },
    keyterms: [],
  });
  assert.ok(callSettingsSchema.safeParse(defaultCallSettings()).success);
});

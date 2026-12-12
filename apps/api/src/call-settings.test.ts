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
    listening: { preset: "default", endpointingMs: 400, minWordsToInterrupt: 1, confidence: 0, minSpeechMs: 0 },
    languages: [],
    languageSwitch: "fixed",
    idleMode: "fixed",
    idleMessages: [],
    endCallWhen: "",
    fillers: false,
    hesitations: false,
    ringSeconds: 0,
    screener: { enabled: true, message: "" },
    welcomeInterruptible: true,
    voiceSpeed: 1,
    knowledgeTerms: false,
    keypad: false,
    noiseReduction: false,
    backchannel: false,
    expressiveness: "voice",
  });
  assert.ok(callSettingsSchema.safeParse(defaultCallSettings()).success);
});

test("call-quality settings saved before Phase C parse to their defaults", () => {
  const before: Record<string, unknown> = { ...defaultCallSettings() };
  for (const key of ["listening", "languages", "languageSwitch", "idleMode", "idleMessages", "fillers", "screener", "voiceSpeed", "keypad", "noiseReduction", "backchannel", "expressiveness"]) delete before[key];
  assert.deepEqual(callSettingsSchema.parse(before), defaultCallSettings());
});

test("call-quality limits: at most 3 idle messages and 4 extra languages, speed 0.7 to 1.3", () => {
  const base = defaultCallSettings();
  assert.ok(!callSettingsSchema.safeParse({ ...base, idleMessages: ["a", "b", "c", "d"] }).success);
  assert.ok(!callSettingsSchema.safeParse({ ...base, languages: ["hi", "es", "fr", "de", "it"] }).success);
  assert.ok(!callSettingsSchema.safeParse({ ...base, voiceSpeed: 1.5 }).success);
  assert.ok(!callSettingsSchema.safeParse({ ...base, listening: { preset: "custom", endpointingMs: 50, minWordsToInterrupt: 1 } }).success);
  assert.ok(!callSettingsSchema.safeParse({ ...base, listening: { ...base.listening, confidence: 0.95 } }).success);
  // Listening saved with only the first three values reads the new two as off.
  const older = callSettingsSchema.parse({ ...base, listening: { preset: "custom", endpointingMs: 500, minWordsToInterrupt: 2 } });
  assert.deepEqual([older.listening.confidence, older.listening.minSpeechMs], [0, 0]);
});

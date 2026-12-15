// The STOP / START keyword parser (no database).
import assert from "node:assert/strict";
import { test } from "node:test";
import { optOutKeyword } from "@workforce/shared";

test("SMS stop and start words match the whole message, any case, ignoring surrounding space and punctuation", () => {
  for (const text of ["stop", " Stop. ", "STOPALL", "Unsubscribe!", "cancel", "end", "QUIT"]) assert.equal(optOutKeyword(text, "sms"), "stop", text);
  for (const text of ["start", " Unstop. "]) assert.equal(optOutKeyword(text, "sms"), "start", text);
});

test("other messages are not keywords", () => {
  for (const text of ["please stop calling", "stop it", "", "  ", "starting", "yes"]) assert.equal(optOutKeyword(text, "sms"), null, text);
});

test("WhatsApp only knows STOP, UNSUBSCRIBE and START", () => {
  assert.equal(optOutKeyword("END", "whatsapp"), null);
  assert.equal(optOutKeyword("cancel", "whatsapp"), null);
  assert.equal(optOutKeyword("UNSTOP", "whatsapp"), null);
  assert.equal(optOutKeyword("Unsubscribe", "whatsapp"), "stop");
  assert.equal(optOutKeyword("stop", "whatsapp"), "stop");
  assert.equal(optOutKeyword("start", "whatsapp"), "start");
});

// The call bus and the providers' voicemail (answering machine) detection fields. No database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { telnyxProvider, twilioProvider } from "@workforce/telephony";
import { localShared } from "./shared.ts";
import { callBus, type CallCommand } from "./voice/bus.ts";

test("call bus: a command reaches only its call's listeners, and unsubscribing stops delivery", () => {
  const bus = callBus(localShared().broadcast);
  const got: CallCommand[] = [];
  const other: CallCommand[] = [];
  const stop = bus.onCommand("c1", (cmd) => got.push(cmd));
  bus.onCommand("c2", (cmd) => other.push(cmd));
  bus.command("c1", { type: "answered_by", result: "machine", beepDone: true });
  assert.deepEqual(got, [{ type: "answered_by", result: "machine", beepDone: true }]);
  assert.deepEqual(other, []);
  stop();
  bus.command("c1", { type: "hand_back", monitor: "m" });
  assert.equal(got.length, 1);

  const events: unknown[] = [];
  const unwatch = bus.onEvent("c1", (e) => events.push(e));
  bus.publish("c1", { type: "state", state: "ended" });
  bus.publish("c2", { type: "state", state: "ai" });
  unwatch();
  bus.publish("c1", { type: "state", state: "ai" });
  assert.deepEqual(events, [{ type: "state", state: "ended" }]);
});

const capture = () => {
  const bodies: string[] = [];
  const http = (async (_url: string, init: RequestInit = {}) => {
    bodies.push(String(init.body ?? ""));
    return new Response(JSON.stringify({ sid: "CA1" }), { status: 201 });
  }) as typeof fetch;
  return { bodies, http };
};
const options = { to: "+15550000001", from: "+15550000002", streamUrl: "wss://h.test/s", parameters: {}, statusCallbackUrl: "https://h.test/st", timeLimitSec: 660 };

test("Twilio: detection asks for the end of the message, asynchronously; without it, no detection fields", async () => {
  const { bodies, http } = capture();
  const twilio = twilioProvider({ accountSid: "AC1", authToken: "t" }, "https://api.twilio.test", http);
  await twilio.placeCall({ ...options, machineDetection: { callbackUrl: "https://h.test/voice/twilio/amd?callId=c1" } });
  await twilio.placeCall(options);
  const [withAmd, without] = bodies.map((b) => new URLSearchParams(b));
  assert.deepEqual(
    ["MachineDetection", "AsyncAmd", "AsyncAmdStatusCallback", "AsyncAmdStatusCallbackMethod"].map((k) => withAmd?.get(k)),
    ["DetectMessageEnd", "true", "https://h.test/voice/twilio/amd?callId=c1", "POST"],
  );
  for (const k of ["MachineDetection", "AsyncAmd", "AsyncAmdStatusCallback", "AsyncAmdStatusCallbackMethod"]) assert.equal(without?.has(k), false);

  assert.deepEqual(twilio.answeredByOf?.({ CallSid: "CA1", AnsweredBy: "machine_end_beep" }), { providerCallId: "CA1", result: "machine", beepDone: true });
  assert.deepEqual(twilio.answeredByOf?.({ CallSid: "CA1", AnsweredBy: "machine_end_silence" }), { providerCallId: "CA1", result: "machine", beepDone: true });
  assert.deepEqual(twilio.answeredByOf?.({ CallSid: "CA1", AnsweredBy: "machine_start" }), { providerCallId: "CA1", result: "machine", beepDone: false });
  assert.deepEqual(twilio.answeredByOf?.({ CallSid: "CA1", AnsweredBy: "fax" }), { providerCallId: "CA1", result: "machine", beepDone: false });
  assert.deepEqual(twilio.answeredByOf?.({ CallSid: "CA1", AnsweredBy: "human" }), { providerCallId: "CA1", result: "human", beepDone: false });
  assert.deepEqual(twilio.answeredByOf?.({ CallSid: "CA1", AnsweredBy: "unknown" }), { providerCallId: "CA1", result: "unknown", beepDone: false });
  assert.equal(twilio.answeredByOf?.({ CallSid: "CA1" }), null);
});

test("Telnyx TeXML: the same detection fields, the callback URL carrying the webhook token", async () => {
  const { bodies, http } = capture();
  const telnyx = telnyxProvider({ apiKey: "k", accountSid: "acct", applicationId: "app" }, "https://api.telnyx.test", http);
  await telnyx.placeCall({ ...options, machineDetection: { callbackUrl: "https://h.test/voice/telnyx/amd?callId=c1" } });
  await telnyx.placeCall(options);
  const [withAmd, without] = bodies.map((b) => JSON.parse(b) as Record<string, unknown>);
  assert.equal(withAmd?.MachineDetection, "DetectMessageEnd");
  assert.equal(withAmd?.AsyncAmd, true);
  assert.equal(withAmd?.AsyncAmdStatusCallbackMethod, "POST");
  assert.match(String(withAmd?.AsyncAmdStatusCallback), /^https:\/\/h\.test\/voice\/telnyx\/amd\?callId=c1&token=[0-9a-f]+$/);
  assert.equal("MachineDetection" in (without ?? {}), false);
  assert.deepEqual(telnyx.answeredByOf?.({ CallSid: "v3:1", AnsweredBy: "machine_end_other" }), { providerCallId: "v3:1", result: "machine", beepDone: true });
});

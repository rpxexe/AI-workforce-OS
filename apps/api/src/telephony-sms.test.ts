// Inbound SMS parsing and webhook configuration of each telephony adapter. No database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { exotelProvider, plivoProvider, telnyxProvider, twilioProvider, type Webhook } from "@workforce/telephony";

const hook = (params: Record<string, string>, rawBody = ""): Webhook => ({ url: "https://h.test/sms/x", params, rawBody, headers: {} });
const fakeApi = (answer: (url: string, init: RequestInit) => { status?: number; body?: unknown }) => {
  const calls: { url: string; method: string; body: string }[] = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), method: init.method ?? "GET", body: init.body === undefined ? "" : String(init.body) });
    const { status = 200, body = {} } = answer(String(url), init);
    return new Response(JSON.stringify(body), { status });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
};

test("Twilio and SignalWire: an inbound message is read, a status callback is not one", () => {
  for (const name of ["twilio", "signalwire"]) {
    const p = twilioProvider({ accountSid: "AC1", authToken: "t", name });
    assert.deepEqual(p.parseSms?.(hook({ MessageSid: "SM1", From: "+15551110000", To: "+15552220000", Body: "Hi there", SmsStatus: "received" })), {
      messageId: "SM1",
      from: "+15551110000",
      to: "+15552220000",
      text: "Hi there",
    });
    assert.equal(p.parseSms?.(hook({ MessageSid: "SM2", MessageStatus: "delivered", From: "+15552220000", To: "+15551110000" })), null);
  }
});

test("Telnyx: message.received is read, other events are not", () => {
  const p = telnyxProvider({ apiKey: "k", applicationId: "app" });
  const received = { data: { event_type: "message.received", payload: { id: "m1", direction: "inbound", from: { phone_number: "+15551110000" }, to: [{ phone_number: "+15552220000" }], text: "Hello" } } };
  assert.deepEqual(p.parseSms?.(hook({}, JSON.stringify(received))), { messageId: "m1", from: "+15551110000", to: "+15552220000", text: "Hello" });
  assert.equal(p.parseSms?.(hook({}, JSON.stringify({ data: { event_type: "message.finalized", payload: { id: "m1" } } }))), null);
  assert.equal(p.parseSms?.(hook({}, "not json")), null);
  assert.equal(p.parseSms?.(hook({}, "null")), null);
});

test("Plivo: numbers get their +, status callbacks are not messages", () => {
  const p = plivoProvider({ authId: "MA1", authToken: "t" });
  assert.deepEqual(p.parseSms?.(hook({ Type: "sms", MessageUUID: "u1", From: "15551110000", To: "15552220000", Text: "Yo" })), { messageId: "u1", from: "+15551110000", to: "+15552220000", text: "Yo" });
  assert.equal(p.parseSms?.(hook({ MessageUUID: "u2", Status: "delivered", From: "15552220000", To: "15551110000" })), null);
});

test("Exotel: Indian numbers are normalised; no webhook is set by API", () => {
  const p = exotelProvider({ apiKey: "k", apiToken: "t", accountSid: "acct" });
  assert.deepEqual(p.parseSms?.(hook({ SmsSid: "e1", From: "09811000001", To: "+919811000002", Body: "Namaste" })), { messageId: "e1", from: "+919811000001", to: "+919811000002", text: "Namaste" });
  assert.equal(p.parseSms?.(hook({ From: "09811000001", To: "+919811000002" })), null);
  assert.equal(p.configureSmsWebhook, undefined);
  // The URL given for the provider's SMS setting carries the token its own verifyWebhook asks for.
  const url = p.webhookUrl!("https://h.test/sms/exotel");
  assert.equal(p.verifyWebhook(hook({}, "")), false);
  assert.equal(p.verifyWebhook({ ...hook({}), url }), true);
});

test("Twilio, Telnyx and Plivo point the number's SMS webhook at us", async () => {
  const twilioApi = fakeApi((url) => (url.includes("IncomingPhoneNumbers.json") ? { body: { incoming_phone_numbers: [{ sid: "PN1" }] } } : {}));
  await twilioProvider({ accountSid: "AC1", authToken: "t" }, "https://api.twilio.test", twilioApi.fetch).configureSmsWebhook?.({ number: "+15552220000", providerNumberId: "PN1", url: "https://h.test/sms/twilio" });
  assert.match(twilioApi.calls.at(-1)!.url, /IncomingPhoneNumbers\/PN1\.json$/);
  assert.match(twilioApi.calls.at(-1)!.body, /SmsUrl=https%3A%2F%2Fh\.test%2Fsms%2Ftwilio/);

  const telnyxApi = fakeApi((url) => (url.endsWith("/messaging") ? { body: { data: { messaging_profile_id: "prof1" } } } : { body: { data: { webhook_url: null } } }));
  await telnyxProvider({ apiKey: "k", applicationId: "app" }, "https://api.telnyx.test", telnyxApi.fetch).configureSmsWebhook?.({ number: "+15552220000", providerNumberId: "pn1", url: "https://h.test/sms/telnyx?token=x" });
  assert.deepEqual(JSON.parse(telnyxApi.calls.at(-1)!.body), { webhook_url: "https://h.test/sms/telnyx?token=x" });
  // A profile that already sends events elsewhere (WhatsApp) is left alone and the admin is told what to set.
  const busyApi = fakeApi((url) => (url.endsWith("/messaging") ? { body: { data: { messaging_profile_id: "prof1" } } } : { body: { data: { webhook_url: "https://h.test/channels/whatsapp/telnyx/webhook" } } }));
  await assert.rejects(
    () => telnyxProvider({ apiKey: "k", applicationId: "app" }, "https://api.telnyx.test", busyApi.fetch).configureSmsWebhook!({ number: "+1", providerNumberId: "pn1", url: "https://h.test/sms/telnyx?token=x" }),
    /already sends events to https:\/\/h\.test\/channels\/whatsapp\/telnyx\/webhook.*set https:\/\/h\.test\/sms\/telnyx\?token=x/,
  );
  assert.ok(busyApi.calls.every((c) => c.method === "GET"), "nothing was overwritten");
  assert.match(telnyxApi.calls.at(-1)!.url, /\/v2\/messaging_profiles\/prof1$/);
  const noProfile = telnyxProvider({ apiKey: "k", applicationId: "app" }, "https://api.telnyx.test", fakeApi(() => ({ body: { data: {} } })).fetch);
  await assert.rejects(() => noProfile.configureSmsWebhook!({ number: "+1", providerNumberId: "pn1", url: "https://h.test" }), /messaging profile/);

  const plivoApi = fakeApi(() => ({}));
  await plivoProvider({ authId: "MA1", authToken: "t" }, "https://api.plivo.test", plivoApi.fetch).configureSmsWebhook?.({ number: "+15552220000", providerNumberId: "app9", url: "https://h.test/sms/plivo" });
  assert.match(plivoApi.calls.at(-1)!.url, /\/Application\/app9\/$/);
  assert.deepEqual(JSON.parse(plivoApi.calls.at(-1)!.body), { message_url: "https://h.test/sms/plivo", message_method: "POST" });
});

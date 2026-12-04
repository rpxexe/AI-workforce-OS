// Template sends on each WhatsApp provider: the wire body each one expects. No database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { metaWhatsApp, telnyxWhatsApp, twilioWhatsApp } from "@workforce/channels";

const template = { name: "booking_reminder", language: "en_US", variables: ["Asha", "8 pm"] };

function recorder(reply: unknown) {
  const calls: { url: string; body: string }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), body: String(init.body) });
    return new Response(JSON.stringify(reply), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

test("Meta sends a template with positional body parameters", async () => {
  const r = recorder({ messages: [{ id: "wamid.1" }] });
  const wa = metaWhatsApp({ accessToken: "t", appSecret: "s", verifyToken: "v", fetch: r.fetch });
  const sent = await wa.send({ address: "123", to: "+919800000000", text: "Hi Asha, your table is at 8 pm.", template });
  assert.equal(sent.providerMessageId, "wamid.1");
  const body = JSON.parse(r.calls[0]!.body);
  assert.equal(body.type, "template");
  assert.equal(body.text, undefined);
  assert.deepEqual(body.template, {
    name: "booking_reminder",
    language: { code: "en_US" },
    components: [{ type: "body", parameters: [{ type: "text", text: "Asha" }, { type: "text", text: "8 pm" }] }],
  });
});

test("Twilio sends ContentSid and numbered ContentVariables, and refuses a template without a SID", async () => {
  const r = recorder({ sid: "SM1" });
  const wa = twilioWhatsApp({ accountSid: "AC1", authToken: "t", fetch: r.fetch });
  await assert.rejects(wa.send({ address: "+14155550000", to: "+919800000000", text: "x", template }), /no Twilio Content SID/);
  const contentSid = `HX${"a".repeat(32)}`;
  await wa.send({ address: "+14155550000", to: "+919800000000", text: "x", template: { ...template, contentSid } });
  const form = new URLSearchParams(r.calls[0]!.body);
  assert.equal(form.get("ContentSid"), contentSid);
  assert.deepEqual(JSON.parse(form.get("ContentVariables")!), { 1: "Asha", 2: "8 pm" });
  assert.equal(form.get("Body"), null);
});

test("Telnyx sends Meta's template object with a deterministic language policy", async () => {
  const r = recorder({ data: { id: "tx-1" } });
  const wa = telnyxWhatsApp({ apiKey: "k", publicKey: Buffer.alloc(32).toString("base64"), fetch: r.fetch });
  await wa.send({ address: "+14155550000", to: "+919800000000", text: "x", template });
  const body = JSON.parse(r.calls[0]!.body);
  assert.deepEqual(body.whatsapp_message.template.language, { policy: "deterministic", code: "en_US" });
  assert.equal(body.whatsapp_message.type, "template");
  assert.equal(body.whatsapp_message.template.components[0].parameters.length, 2);
});

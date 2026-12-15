// Broadcast price estimate, create schema and template listing per WhatsApp provider. No database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { metaWhatsApp, telnyxWhatsApp, twilioWhatsApp } from "@workforce/channels";
import { createBroadcastSchema, estimateBroadcast, META_TEMPLATE_PRICES } from "@workforce/shared";
import { listTemplates } from "./whatsapp-templates-list.ts";

const P = META_TEMPLATE_PRICES;
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test("estimate groups by longest dial-code prefix and falls back for unknown codes", () => {
  const e = estimateBroadcast(["+919812345678", "+14155550100", "+999123", "+919800000000"], "marketing", 0, null);
  assert.equal(e.recipients, 4);
  const by = Object.fromEntries(e.byCountry.map((r) => [r.code, r]));
  assert.equal(by["91"]!.count, 2);
  near(by["91"]!.usd, 2 * P.byCountry["91"]!.marketing);
  near(by["1"]!.usd, P.byCountry["1"]!.marketing);
  near(by["other"]!.usd, P.fallback.marketing);
  near(e.costUsd, e.byCountry.reduce((a, r) => a + r.usd, 0));
});

test("estimate: markup multiplies, flat price overrides the table, category picks the rate", () => {
  const base = estimateBroadcast(["+919812345678"], "utility", 0, null);
  near(base.costUsd, P.byCountry["91"]!.utility);
  near(estimateBroadcast(["+919812345678"], "utility", 0.2, null).costUsd, P.byCountry["91"]!.utility * 1.2);
  // A flat price is a cost like every BILLING_PRICE_*: the markup applies on top (0.05 x 1.2 = 0.06 each).
  near(estimateBroadcast(["+919812345678", "+14155550100"], "marketing", 0.2, 0.05).costUsd, 0.12);
  near(estimateBroadcast(["+919812345678"], "marketing", 0.2, 0.05).costUsd, 0.06);
});

test("a longer dial code wins over a shorter one", () => {
  // 971 (UAE) must not be read as 9 or 97.
  assert.equal(estimateBroadcast(["+971501234567"], "marketing", 0, null).byCountry[0]!.code, "971");
});

test("create schema takes a column or fixed text per variable and needs a recipient", () => {
  const ok = {
    employeeId: "e1",
    name: "Diwali",
    template: { name: "offer", language: "en", category: "marketing" },
    mapping: [{ column: "first_name" }, { text: "20%" }],
    recipients: [{ phone: "+919812345678", data: { first_name: "Asha" } }],
    defaultCountryCode: "+91",
  };
  assert.ok(createBroadcastSchema.safeParse(ok).success);
  assert.ok(!createBroadcastSchema.safeParse({ ...ok, recipients: [] }).success);
  assert.ok(!createBroadcastSchema.safeParse({ ...ok, mapping: [{ column: "Bad Key" }] }).success);
  assert.ok(!createBroadcastSchema.safeParse({ ...ok, template: { ...ok.template, category: "spam" } }).success);
});

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const channel = (config: object, address = "123") => ({ address, config }) as never;

test("Meta lists only approved templates with category, body and variable count", async () => {
  const urls: string[] = [];
  const fetch = (async (url: string) => {
    urls.push(String(url));
    return json({
      data: [
        { name: "offer", language: "en_US", category: "MARKETING", status: "APPROVED", components: [{ type: "BODY", text: "Hi {{1}}, {{2}} off" }] },
        { name: "old", language: "en", category: "UTILITY", status: "REJECTED", components: [] },
      ],
    });
  }) as typeof globalThis.fetch;
  const wa = metaWhatsApp({ accessToken: "t", appSecret: "s", verifyToken: "v", fetch });
  const list = await listTemplates(channel({ provider: "meta", phoneNumberId: "123", wabaId: "999" }), wa);
  assert.deepEqual(list, [{ name: "offer", language: "en_US", category: "marketing", body: "Hi {{1}}, {{2}} off", variables: 2 }]);
  assert.match(urls[0]!, /\/999\/message_templates\?.*status=APPROVED/);
  // No WABA id stored: Meta cannot be listed.
  assert.equal(await listTemplates(channel({ provider: "meta", phoneNumberId: "123" }), wa), null);
});

test("Twilio lists approved Content templates with their SID", async () => {
  const fetch = (async () =>
    json({
      contents: [
        { sid: "HX1", language: "en", friendly_name: "f", variables: { "1": "a" }, types: { "twilio/text": { body: "Hello {{1}}" } }, approval_requests: { status: "approved", category: "UTILITY", name: "hello_tpl" } },
        { sid: "HX2", language: "en", friendly_name: "g", types: { "twilio/text": { body: "x" } }, approval_requests: { status: "pending", category: "MARKETING", name: "g" } },
        { sid: "HX3", language: "en", friendly_name: "h", types: { "twilio/text": { body: "x" } } },
      ],
      meta: { next_page_url: null },
    })) as unknown as typeof globalThis.fetch;
  const wa = twilioWhatsApp({ accountSid: "AC1", authToken: "t", fetch });
  const list = await listTemplates(channel({ provider: "twilio", number: "+14155550000" }), wa);
  assert.deepEqual(list, [{ name: "hello_tpl", language: "en", category: "utility", body: "Hello {{1}}", variables: 1, contentSid: "HX1" }]);
});

test("Telnyx lists approved templates", async () => {
  const fetch = (async () =>
    json({ data: [{ name: "otp", language: "en", category: "AUTHENTICATION", status: "APPROVED", components: [{ type: "BODY", text: "{{1}} is your code" }] }, { name: "x", language: "en", category: "MARKETING", status: "PENDING", components: [] }] })) as unknown as typeof globalThis.fetch;
  const wa = telnyxWhatsApp({ apiKey: "k", publicKey: Buffer.alloc(32).toString("base64"), fetch });
  const list = await listTemplates(channel({ provider: "telnyx", number: "+14155550000" }), wa);
  assert.deepEqual(list, [{ name: "otp", language: "en", category: "authentication", body: "{{1}} is your code", variables: 1 }]);
});

test("no provider, or one that cannot list, gives null", async () => {
  assert.equal(await listTemplates(channel({ provider: "meta" }), null), null);
  assert.equal(await listTemplates(channel({}), { kind: "whatsapp" } as never), null);
});

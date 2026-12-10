// Needs the local database (pnpm infra:up). SIP numbers: added through the API, verified by a call that reads out a code.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { prisma } from "@workforce/database";
import { defaultEmployeeConfig, type EmployeeDetail, type PhoneNumberInfo, type Workspace } from "@workforce/shared";
import { numberFromSipUri, telnyxProvider, twilioProvider, twilioSignature, type TelephonyProvider } from "@workforce/telephony";
import type { AIProvider } from "@workforce/ai-provider";
import type { STTProvider } from "@workforce/stt";
import type { TTSProvider } from "@workforce/tts";
import { openKey, sealKey } from "@workforce/providers";
import { buildApp } from "./app.ts";
import { adminOf, deleteOrgs, headerAuth, newOrg } from "./testing.ts";

const PUBLIC = "https://voice.example.test";
const TOKEN = "test-auth-token";
const CREDENTIALS_KEY = "credentials-key";
const TRUNK = "BY0123456789abcdef0123456789abcdef";
const SIP = "+919811000001";
const orgA = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let ava: string;
let configured: string[] = [];
let calls: URLSearchParams[] = [];

const fetchFake = (async (_url: string, init?: RequestInit) => {
  calls.push(new URLSearchParams(String(init?.body)));
  return Response.json({ sid: `CA${Math.random().toString(36).slice(2)}` });
}) as unknown as typeof fetch;
const real = twilioProvider({ accountSid: "ACtest", authToken: TOKEN, byocTrunkSid: TRUNK }, "https://twilio.test", fetchFake);
const telephony: TelephonyProvider = {
  ...real,
  async configureNumber(number) {
    configured.push(number);
    return { providerNumberId: "PN1" };
  },
};
const model: AIProvider = { name: "fake", model: "f", async *stream() { yield { type: "done", inputTokens: 1, outputTokens: 1 }; } };
const stt: STTProvider = { name: "s", open: () => ({ send() {}, close() {} }) };
const tts: TTSProvider = { name: "t", synthesize: async function* () {} };

const call = (method: "GET" | "POST" | "DELETE", url: string, payload?: object) => app.inject({ method, url, headers: adminOf(orgA), payload });
const inbound = (to: string) => {
  const params = { CallSid: `CA-in-${Math.random()}`, From: "+15557654321", To: to, CallStatus: "ringing", AccountSid: "ACtest" };
  const path = "/voice/twilio/inbound";
  return app.inject({
    method: "POST",
    url: path,
    headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": twilioSignature(TOKEN, PUBLIC + path, params) },
    payload: new URLSearchParams(params).toString(),
  });
};
const sipNumber = async () => (await call("GET", `/workspaces/${ws}/phone-numbers`)).json<PhoneNumberInfo[]>().find((n) => n.number === SIP)!;
const codeOf = async () => openKey((await prisma.phoneNumber.findUniqueOrThrow({ where: { number: SIP } })).verifyCodeSealed!, CREDENTIALS_KEY);

before(async () => {
  app = await buildApp({ authenticate: headerAuth, provider: model, logger: false, voice: { telephony: [telephony], stt, tts, publicUrl: PUBLIC, secret: TOKEN, credentialsKey: CREDENTIALS_KEY, limits: { idleMs: 60_000, maxCallMs: 600_000 } } });
  await app.ready();
  ws = (await call("GET", "/workspaces")).json<Workspace[]>()[0]!.id;
  ava = (await call("POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig("Asia/Kolkata"), name: "Ava", role: "Sales" })).json<EmployeeDetail>().id;
  assert.equal((await call("POST", `/workspaces/${ws}/employees/${ava}/publish`, { version: 1 })).statusCode, 200);
});
beforeEach(() => {
  configured = [];
  calls = [];
});
after(async () => {
  await app.close();
  await deleteOrgs(orgA);
});

test("numberFromSipUri", () => {
  assert.equal(numberFromSipUri("sip:+919811000001@x.y;transport=udp"), "+919811000001");
  assert.equal(numberFromSipUri("sips:%2B919811000001@x.y"), "+919811000001");
  assert.equal(numberFromSipUri("+919811000001"), "+919811000001");
});

test("a SIP number needs the organization's own Twilio or Telnyx connection; it is added without configuring the provider", async () => {
  // On the platform's account it could claim any number: refused.
  const refused = await call("POST", `/workspaces/${ws}/phone-numbers`, { number: SIP, employeeId: ava, via: "sip" });
  assert.equal(refused.statusCode, 400, refused.payload);
  assert.match(refused.json<{ error: string }>().error, /your own Twilio or Telnyx connection/);

  const conn = await call("POST", "/providers/connections", { providerType: "telephony", providerId: "twilio", displayName: "Our Twilio", credentials: { accountSid: "ACsip000111", authToken: "sip-twilio-token-5555" }, configuration: {} });
  assert.equal(conn.statusCode, 201, conn.payload);
  const connectionId = conn.json<{ id: string }>().id;
  const res = await call("POST", `/workspaces/${ws}/phone-numbers`, { number: "+919811000006", employeeId: ava, via: "sip", connectionId });
  assert.equal(res.statusCode, 201, res.payload);
  const n = res.json<PhoneNumberInfo>();
  assert.deepEqual(configured, []);
  assert.equal(n.via, "sip");
  assert.equal(n.verified, false);
  assert.equal(n.sipUrls?.voiceUrl, `${PUBLIC}/voice/twilio/c/${connectionId}/inbound`);
  assert.ok(n.sipUrls?.statusUrl);
  await prisma.phoneNumber.delete({ where: { number: "+919811000006" } });
  await prisma.providerConnection.delete({ where: { id: connectionId } });

  // The rest of this file runs on a SIP number on the platform's account, written directly (as rows made before the rule).
  await prisma.phoneNumber.create({ data: { organizationId: orgA, workspaceId: ws, employeeId: ava, number: SIP, provider: "twilio", providerNumberId: "sip", via: "sip", greeting: "Hi", createdBy: "user_admin" } });
  assert.equal((await sipNumber()).sipUrls?.voiceUrl, `${PUBLIC}/voice/twilio/inbound`);
});

test("an unverified SIP number cannot place calls", async () => {
  const res = await call("POST", `/workspaces/${ws}/employees/${ava}/calls`, { to: "+15557654321" });
  assert.equal(res.statusCode, 409);
  assert.match(res.json<{ error: string }>().error, /Verify this SIP number before it makes calls/);
  assert.equal(calls.length, 0);
});

test("without a verification window the number is not in service", async () => {
  assert.match((await inbound(SIP)).payload, /This number is not in service/);
});

test("verify: the line reads out the code; wrong codes 400 x3 then 410; the right code verifies", async () => {
  const opened = await call("POST", `/workspaces/${ws}/phone-numbers/${(await sipNumber()).id}/verify`);
  assert.equal(opened.statusCode, 200, opened.payload);
  assert.ok(opened.json<{ expiresAt: string }>().expiresAt);
  assert.ok(!opened.payload.includes(await codeOf()));
  const code = await codeOf();
  const spaced = code.split("").join(" ");
  const said = await inbound(`sip:${SIP}@trunk.example;transport=udp`);
  assert.match(said.payload, new RegExp(`Your verification code is ${spaced}\\. Again: ${spaced}\\.`));

  const id = (await sipNumber()).id;
  const wrong = code === "000000" ? "111111" : "000000";
  const confirm = (c: string) => call("POST", `/workspaces/${ws}/phone-numbers/${id}/verify/confirm`, { code: c });
  for (let i = 0; i < 3; i++) assert.equal((await confirm(wrong)).statusCode, 400);
  assert.equal((await confirm(code)).statusCode, 410);

  await call("POST", `/workspaces/${ws}/phone-numbers/${id}/verify`);
  assert.equal((await confirm(await codeOf())).statusCode, 200);
  const n = await sipNumber();
  assert.equal(n.verified, true);
  assert.equal((await prisma.phoneNumber.findUniqueOrThrow({ where: { number: SIP } })).verifyCodeSealed, null);

  // Verified: it places calls through the BYOC trunk.
  const placed = await call("POST", `/workspaces/${ws}/employees/${ava}/calls`, { to: "+15557654321" });
  assert.equal(placed.statusCode, 201, placed.payload);
  assert.equal(calls.at(-1)?.get("Byoc"), TRUNK);
});

test("an expired window answers 410; the sixth verification in a day answers 429", async () => {
  const id = (await sipNumber()).id;
  await prisma.phoneNumber.update({ where: { id }, data: { verifiedAt: null } });
  await call("POST", `/workspaces/${ws}/phone-numbers/${id}/verify`);
  await prisma.phoneNumber.update({ where: { id }, data: { verifyExpiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await call("POST", `/workspaces/${ws}/phone-numbers/${id}/verify/confirm`, { code: "123456" })).statusCode, 410);
  await prisma.phoneNumber.update({ where: { id }, data: { verifyWindows: 0, verifyDay: null } });
  for (let i = 0; i < 5; i++) assert.equal((await call("POST", `/workspaces/${ws}/phone-numbers/${id}/verify`)).statusCode, 200);
  assert.equal((await call("POST", `/workspaces/${ws}/phone-numbers/${id}/verify`)).statusCode, 429);
});

test("a SIP number on another connection is not admitted", async () => {
  const other = "+919811000002";
  const mine = await prisma.phoneNumber.findUniqueOrThrow({ where: { number: SIP } });
  await prisma.phoneNumber.create({
    data: { ...mine, id: undefined, number: other, connectionId: "someone-elses", verifiedAt: new Date(), verifyCodeSealed: sealKey("123456", CREDENTIALS_KEY) },
  });
  assert.match((await inbound(other)).payload, /not in service/);
  await prisma.phoneNumber.delete({ where: { number: other } });
});

test("numberFromSipUri survives a malformed escape", () => {
  assert.equal(numberFromSipUri("sip:%E0%A4%A@x.y"), "%E0%A4%A");
});

test("an unverified SIP number added first does not block the default call from a usable number", async () => {
  const usable = "+919811000004";
  const mine = await prisma.phoneNumber.findUniqueOrThrow({ where: { number: SIP } });
  await prisma.phoneNumber.update({ where: { id: mine.id }, data: { verifiedAt: null } });
  await prisma.phoneNumber.create({ data: { ...mine, id: undefined, number: usable, via: "account", verifiedAt: null, verifyCodeSealed: null, createdAt: new Date() } });
  const placed = await call("POST", `/workspaces/${ws}/employees/${ava}/calls`, { to: "+15557654321" });
  assert.equal(placed.statusCode, 201, placed.payload);
  assert.equal(calls.at(-1)?.get("From"), usable);
});

test("a window sealed under another key does not break the line", async () => {
  await prisma.phoneNumber.update({
    where: { number: SIP },
    data: { verifyCodeSealed: sealKey("123456", "some-other-key"), verifyExpiresAt: new Date(Date.now() + 60_000) },
  });
  const res = await inbound(SIP);
  assert.equal(res.statusCode, 200);
  assert.match(res.payload, /not in service/);
});

test("the verification code is sealed with the credentials key, not the provider secret", async () => {
  const id = (await sipNumber()).id;
  await prisma.phoneNumber.update({ where: { id }, data: { verifyWindows: 0, verifyDay: null } });
  assert.equal((await call("POST", `/workspaces/${ws}/phone-numbers/${id}/verify`)).statusCode, 200);
  const sealed = (await prisma.phoneNumber.findUniqueOrThrow({ where: { id } })).verifyCodeSealed!;
  assert.match(openKey(sealed, CREDENTIALS_KEY), /^\d{6}$/);
  assert.throws(() => openKey(sealed, TOKEN));
});

test("two verifications at once cannot both take the last window of the day", async () => {
  const id = (await sipNumber()).id;
  await prisma.phoneNumber.update({ where: { id }, data: { verifyWindows: 4, verifyDay: new Date().toISOString().slice(0, 10) } });
  const codes = (await Promise.all([1, 2, 3].map(() => call("POST", `/workspaces/${ws}/phone-numbers/${id}/verify`)))).map((r) => r.statusCode);
  assert.equal(codes.filter((c) => c === 200).length, 1, codes.join());
  assert.ok(codes.every((c) => c === 200 || c === 429));
});

test("Telnyx SIP numbers get URLs that carry the webhook token, and a request to them is accepted", async () => {
  const telnyx = telnyxProvider({ apiKey: "telnyx-test-key", accountSid: "acct", applicationId: "app1", sipConnectionId: "sipc" });
  const app2 = await buildApp({ authenticate: headerAuth, provider: model, logger: false, voice: { telephony: [telnyx], stt, tts, publicUrl: PUBLIC, secret: TOKEN, credentialsKey: CREDENTIALS_KEY, limits: { idleMs: 60_000, maxCallMs: 600_000 } } });
  await app2.ready();
  try {
    const row = await prisma.phoneNumber.create({ data: { organizationId: orgA, workspaceId: ws, employeeId: ava, number: "+919811000005", provider: "telnyx", providerNumberId: "sip", via: "sip", greeting: "Hi", createdBy: "user_admin" } });
    // Reconnecting a SIP number only answers its trunk URLs.
    const shown = await app2.inject({ method: "POST", url: `/workspaces/${ws}/phone-numbers/${row.id}/reconnect`, headers: adminOf(orgA) });
    assert.equal(shown.statusCode, 200, shown.payload);
    const { voiceUrl, statusUrl } = shown.json<PhoneNumberInfo>().sipUrls!;
    for (const u of [voiceUrl, statusUrl]) assert.match(u, /[?&]token=[0-9a-f]{64}/);
    const url = new URL(voiceUrl);
    const body = new URLSearchParams({ CallSid: "CA-tx-1", From: "+15557654321", To: "+919811000005", CallStatus: "ringing" }).toString();
    const res = await app2.inject({ method: "POST", url: url.pathname + url.search, headers: { "content-type": "application/x-www-form-urlencoded" }, payload: body });
    assert.equal(res.statusCode, 200, res.payload);
    assert.equal((await app2.inject({ method: "POST", url: url.pathname, headers: { "content-type": "application/x-www-form-urlencoded" }, payload: body })).statusCode, 403);
  } finally {
    await app2.close();
  }
});

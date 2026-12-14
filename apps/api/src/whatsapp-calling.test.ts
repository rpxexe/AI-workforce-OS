// Needs the local database. WhatsApp calling over SIP: the channel save turns calling on at Meta (fake Graph API),
// and a call Meta sends over SIP to the Twilio SIP domain is recognized by its From host.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import type { AIProvider } from "@workforce/ai-provider";
import { metaWhatsApp } from "@workforce/channels";
import { prisma } from "@workforce/database";
import { openKey } from "@workforce/providers";
import { defaultEmployeeConfig, isWhatsAppSip, type EmployeeChannelInfo, type EmployeeChannels, type EmployeeDetail, type Workspace } from "@workforce/shared";
import type { STTProvider } from "@workforce/stt";
import { twilioProvider, twilioSignature } from "@workforce/telephony";
import type { TTSProvider } from "@workforce/tts";
import { buildApp } from "./app.ts";
import { adminOf, deleteOrgs, headerAuth, newOrg } from "./testing.ts";

const PUBLIC = "https://voice.example.test";
const TOKEN = "test-auth-token";
const KEY = "credentials-key";
const SIP_DOMAIN = "acme.sip.twilio.test";
const NUMBER = `+1555${String(Date.now()).slice(-7)}`;
const WA_NUMBER = `+1666${String(Date.now()).slice(-7)}`; // the WhatsApp business number: what Meta puts in To
const PNID = `3${Date.now()}`;
const orgA = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let ava: string;
let numberId: string;
let displayNumber = ""; // what the fake Graph API says the phone number id's number is
let graph: { method: string; path: string; body: unknown }[] = [];

const fetchFake = (async (url: string, init?: RequestInit) => {
  const path = new URL(url).pathname + new URL(url).search;
  graph.push({ method: init?.method ?? "GET", path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
  if (path.includes("display_phone_number")) return Response.json({ display_phone_number: displayNumber });
  if (path.includes("include_sip_credentials")) return Response.json({ calling: { sip: { servers: [{ hostname: SIP_DOMAIN, sip_user_password: "s3cret-pw" }] } } });
  return Response.json({ success: true });
}) as unknown as typeof fetch;
const meta = metaWhatsApp({ accessToken: "t", appSecret: "a", verifyToken: "v", graphUrl: "https://graph.test", fetch: fetchFake });
const twilio = twilioProvider({ accountSid: "ACtest", authToken: TOKEN }, "https://twilio.test", (async () => Response.json({ sid: "CA1" })) as unknown as typeof fetch);
const model: AIProvider = { name: "fake", model: "f", async *stream() { yield { type: "done", inputTokens: 1, outputTokens: 1 }; } };
const stt: STTProvider = { name: "s", open: () => ({ send() {}, close() {} }) };
const tts: TTSProvider = { name: "t", synthesize: async function* () {} };

const call = (method: "GET" | "PUT", url: string, payload?: object) => app.inject({ method, url, headers: adminOf(orgA), payload });
const save = (config: object) => call("PUT", `/workspaces/${ws}/employees/${ava}/channels/whatsapp`, { config });
const calling = (enabled: boolean, extra: object = {}) => ({ provider: "meta", phoneNumberId: PNID, displayNumber: WA_NUMBER, calling: { enabled, sipProvider: "twilio", phoneNumberId: numberId, ...extra } });
const inbound = (from: string, to = `sip:${WA_NUMBER}@${SIP_DOMAIN}`, sid = `CA-in-${Math.random()}`) => {
  const params = { CallSid: sid, From: from, To: to, CallStatus: "ringing", AccountSid: "ACtest" };
  const path = "/voice/twilio/inbound";
  return app.inject({
    method: "POST",
    url: path,
    headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": twilioSignature(TOKEN, PUBLIC + path, params) },
    payload: new URLSearchParams(params).toString(),
  });
};

before(async () => {
  process.env.TWILIO_SIP_DOMAIN = SIP_DOMAIN;
  app = await buildApp({ authenticate: headerAuth, provider: model, logger: false, credentialsKey: KEY, whatsapp: [meta], voice: { telephony: [twilio], stt, tts, publicUrl: PUBLIC, secret: TOKEN, credentialsKey: KEY, limits: { idleMs: 60_000, maxCallMs: 600_000 } } });
  await app.ready();
  ws = (await call("GET", "/workspaces")).json<Workspace[]>()[0]!.id;
  ava = (await call("POST" as "PUT", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig("UTC"), name: "Ava", role: "Sales" })).json<EmployeeDetail>().id;
  assert.equal((await call("POST" as "PUT", `/workspaces/${ws}/employees/${ava}/publish`, { version: 1 })).statusCode, 200);
  numberId = (await prisma.phoneNumber.create({ data: { organizationId: orgA, workspaceId: ws, employeeId: ava, number: NUMBER, providerNumberId: "PN1", greeting: "Hi", createdBy: "u" } })).id;
});
beforeEach(() => {
  displayNumber = WA_NUMBER.replace(/^\+1(\d{3})(\d+)$/, "+1 $1-$2"); // Meta writes it formatted
  graph = [];
});
after(async () => {
  await app.close();
  await deleteOrgs(orgA);
});

test("isWhatsAppSip recognizes Meta's SIP host in the From header", () => {
  assert.equal(isWhatsAppSip("sip:+15551234567@wa.meta.vc"), true);
  assert.equal(isWhatsAppSip('"x" <sip:+15551234567@WA.META.VC;transport=tls>'), true);
  assert.equal(isWhatsAppSip("sip:+15551234567@evil-wa.meta.vc.example.com"), false);
  assert.equal(isWhatsAppSip("+15551234567"), false);
});

test("saving calling on a Meta channel enables it at Meta with the SIP host and seals the password", async () => {
  const res = await save(calling(true));
  assert.equal(res.statusCode, 200, res.payload);
  const post = graph.find((g) => g.method === "POST");
  assert.equal(post?.path, `/v26.0/${PNID}/settings`);
  assert.deepEqual(post?.body, { calling: { status: "ENABLED", sip: { status: "ENABLED", servers: [{ hostname: SIP_DOMAIN, port: 5061 }] } } });
  assert.ok(graph.some((g) => g.method === "GET" && g.path.endsWith("/settings?include_sip_credentials=true")));
  const row = await prisma.employeeChannel.findUniqueOrThrow({ where: { employeeId_kind: { employeeId: ava, kind: "whatsapp" } } });
  assert.equal(openKey(row.secretsSealed!, KEY), "s3cret-pw");
  // Shown once, in the save response only, for the provider's credential list.
  assert.deepEqual(res.json<EmployeeChannelInfo>().sipCredentials, { username: WA_NUMBER.replace(/\D/g, ""), password: "s3cret-pw" });
  assert.ok(!res.payload.includes("secretsSealed"));
  const list = await call("GET", `/workspaces/${ws}/employees/${ava}/channels`);
  assert.ok(!list.payload.includes("s3cret-pw") && !list.payload.includes("secretsSealed"));
  assert.equal(((list.json<EmployeeChannels>().channels.find((c) => c.kind === "whatsapp") as EmployeeChannelInfo).config.calling as { enabled: boolean }).enabled, true);
});

test("an inbound SIP call from WhatsApp starts the voice session and is marked via whatsapp", async () => {
  const res = await inbound("sip:+15551234567@wa.meta.vc");
  assert.equal(res.statusCode, 200, res.payload);
  assert.match(res.payload, /Stream/);
  const row = await prisma.call.findFirstOrThrow({ where: { organizationId: orgA, to: NUMBER }, orderBy: { createdAt: "desc" } });
  assert.equal(row.via, "whatsapp");
  assert.equal(row.to, NUMBER, "routed to the chosen answering number, not the WhatsApp number");
  assert.equal(row.from, "+15551234567");
  const plain = await inbound("+15557654321", `sip:${NUMBER}@${SIP_DOMAIN}`);
  assert.equal(plain.statusCode, 200);
  assert.equal((await prisma.call.findFirstOrThrow({ where: { organizationId: orgA, from: "+15557654321" } })).via, null);
});

test("calling needs the WhatsApp phone number and an answering number of the chosen provider", async () => {
  assert.equal((await save({ provider: "meta", phoneNumberId: PNID, calling: { enabled: true, sipProvider: "twilio", phoneNumberId: numberId } })).statusCode, 400);
  assert.equal((await save(calling(true, { sipProvider: "telnyx" }))).statusCode, 400);
});

test("calling is refused when Meta's number for the phone number id differs from the one typed", async () => {
  displayNumber = "+1 555-000-9999";
  const res = await save(calling(true));
  assert.equal(res.statusCode, 400, res.payload);
  assert.match(res.payload, /does not match/);
  assert.equal(graph.filter((g) => g.method === "POST").length, 0, "calling settings are not sent");
});

test("a WhatsApp number cannot take calls for two employees: refused at save and inbound", async () => {
  const bob = (await call("POST" as "PUT", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig("UTC"), name: "Bob", role: "Sales" })).json<EmployeeDetail>().id;
  const PNID2 = `4${Date.now()}`;
  const dup = await call("PUT", `/workspaces/${ws}/employees/${bob}/channels/whatsapp`, { config: { ...calling(true), phoneNumberId: PNID2, calling: { enabled: true, sipProvider: "twilio", phoneNumberId: numberId } } });
  assert.equal(dup.statusCode, 400, dup.payload);
  assert.equal(graph.filter((g) => g.method === "POST").length, 0, "Meta is not called for a refused save");
  // Two claims that got in some other way: the call is refused, not given to either.
  const claim = await prisma.employeeChannel.create({
    data: { organizationId: orgA, workspaceId: ws, employeeId: bob, kind: "whatsapp", address: PNID2, secret: "x", createdBy: "u", config: calling(true, { phoneNumberId: numberId }) as object, enabled: true },
  });
  const sid = `CA-amb-${Math.random()}`;
  const refused = await inbound("sip:+15551234567@wa.meta.vc", `sip:${WA_NUMBER}@${SIP_DOMAIN}`, sid);
  assert.doesNotMatch(refused.payload, /Stream/);
  assert.equal(await prisma.call.findUnique({ where: { providerCallId: sid } }), null);
  await prisma.employeeChannel.delete({ where: { id: claim.id } });
  // A To without the "+" still finds the channel.
  const bare = await inbound("sip:+15551234567@wa.meta.vc", `sip:${WA_NUMBER.slice(1)}@${SIP_DOMAIN}`, `CA-bare-${Math.random()}`);
  assert.match(bare.payload, /Stream/);
});

test("another organization cannot change calling at Meta for a number it does not own", async () => {
  const orgB = newOrg();
  try {
    const asB = (method: "GET" | "PUT" | "POST", url: string, payload?: object) => app.inject({ method: method as "PUT", url, headers: adminOf(orgB), payload });
    const wsB = (await asB("GET", "/workspaces")).json<Workspace[]>()[0]!.id;
    const eve = (await asB("POST", `/workspaces/${wsB}/employees`, { ...defaultEmployeeConfig("UTC"), name: "Eve", role: "Sales" })).json<EmployeeDetail>().id;
    const numberB = (await prisma.phoneNumber.create({ data: { organizationId: orgB, workspaceId: wsB, employeeId: eve, number: `+1777${String(Date.now()).slice(-7)}`, providerNumberId: "PNB", greeting: "Hi", createdBy: "u" } })).id;
    const saveB = (config: object) => asB("PUT", `/workspaces/${wsB}/employees/${eve}/channels/whatsapp`, { config });
    // Enabling on org A's phone number id, with A's public number (Meta's check would pass).
    const enable = await saveB(calling(true, { phoneNumberId: numberB }));
    assert.equal(enable.statusCode, 409, enable.payload);
    // Switching a channel of B's own with calling on to A's id, to turn A's calling off.
    await prisma.employeeChannel.create({
      data: { organizationId: orgB, workspaceId: wsB, employeeId: eve, kind: "whatsapp", address: `5${Date.now()}`, secret: "x", createdBy: "u", config: { provider: "meta", phoneNumberId: "x", calling: { enabled: true } }, enabled: true },
    });
    const disable = await saveB(calling(false));
    assert.equal(disable.statusCode, 409, disable.payload);
    assert.equal(graph.filter((g) => g.method === "POST").length, 0, "Meta's settings are never posted");
  } finally {
    await deleteOrgs(orgB);
  }
});

test("turning calling off sends DISABLED and drops the sealed password", async () => {
  const res = await save(calling(false));
  assert.equal(res.statusCode, 200, res.payload);
  assert.deepEqual(graph.find((g) => g.method === "POST")?.body, { calling: { status: "DISABLED", sip: { status: "DISABLED" } } });
  const row = await prisma.employeeChannel.findUniqueOrThrow({ where: { employeeId_kind: { employeeId: ava, kind: "whatsapp" } } });
  assert.equal(row.secretsSealed, null);
});

test("Twilio and Telnyx WhatsApp channels cannot enable calling", async () => {
  for (const provider of ["twilio", "telnyx"])
    assert.equal((await save({ provider, number: "+15550001111", calling: { enabled: true, sipProvider: "twilio", phoneNumberId: numberId } })).statusCode, 400);
});

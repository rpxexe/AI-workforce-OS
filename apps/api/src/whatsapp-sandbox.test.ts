// Needs the database from .env to be running. The QR test: a phone binds to an employee through the platform's Twilio
// WhatsApp sandbox with "test <code>", then chats with it for 24 hours.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { after, before, beforeEach, test } from "node:test";
import type { AIProvider } from "@workforce/ai-provider";
import { twilioWhatsApp } from "@workforce/channels";
import { prisma } from "@workforce/database";
import { memoryService } from "@workforce/memory";
import { defaultEmployeeConfig, type EmployeeDetail, type Workspace } from "@workforce/shared";
import { twilioSignature } from "@workforce/telephony";
import { buildApp } from "./app.ts";
import { adminOf, deleteOrgs, memberOf, headerAuth, newOrg } from "./testing.ts";

const PUBLIC = "https://chat.example.test";
const TOKEN = "twilio-auth-token";
const SANDBOX = "+14155238886";
const UNBOUND = "Scan the code in your dashboard first to test an AI employee here.";
const orgA = newOrg();
const orgB = newOrg();
const run = Date.now();
const phone = (n: number) => `+1555${String(run).slice(-6)}${n}`;
let app: Awaited<ReturnType<typeof buildApp>>;
let wsA: string;
let wsB: string;
let ava: string;
let bob: string;
let modelCalls = 0;
let sent: URLSearchParams[] = [];

const model: AIProvider = {
  name: "fake",
  model: "fake-1",
  async *stream() {
    modelCalls++;
    yield { type: "text", text: "Hello from the model." };
    yield { type: "done", inputTokens: 1, outputTokens: 1 };
  },
};
const twilio = twilioWhatsApp({
  accountSid: "ACtest",
  authToken: TOKEN,
  webhookUrl: `${PUBLIC}/channels/whatsapp/twilio/webhook`,
  api: "https://twilio.test",
  retry: { attempts: 1, backoffMs: 1 },
  fetch: (async (_url: string, init?: RequestInit) => {
    sent.push(new URLSearchParams(String(init?.body)));
    return new Response(JSON.stringify({ sid: `SMout${sent.length}${Date.now()}`, status: "queued" }), { status: 201, headers: { "content-type": "application/json" } });
  }) as typeof fetch,
});

const api = (method: "GET" | "POST", url: string, headers: Record<string, string> = adminOf(orgA)) => app.inject({ method, url, headers });
const makeCode = async (employee = ava, org = orgA, ws = wsA) => {
  const res = await api("POST", `/workspaces/${ws}/employees/${employee}/whatsapp-sandbox`, memberOf(org));
  assert.equal(res.statusCode, 200, res.payload);
  return res.json<{ number: string; joinText: string; joinUrl: string; testText: string; testUrl: string; expiresAt: string }>();
};
let sid = 0;
const say = async (from: string, body: string) => {
  const path = "/channels/whatsapp/twilio/webhook";
  const params = { MessageSid: `SMin${run}${++sid}`, AccountSid: "ACtest", From: `whatsapp:${from}`, To: `whatsapp:${SANDBOX}`, WaId: from.slice(1), NumMedia: "0", Body: body };
  const res = await app.inject({
    method: "POST",
    url: path,
    headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": twilioSignature(TOKEN, PUBLIC + path, params) },
    payload: new URLSearchParams(params).toString(),
  });
  assert.equal(res.statusCode, 200, res.payload);
};
/** Waits for the next reply to `to` and returns its text. */
const reply = async (to: string) => {
  for (let i = 0; i < 100; i++) {
    const hit = sent.find((s) => s.get("To") === `whatsapp:${to}`);
    if (hit) {
      sent = sent.filter((s) => s !== hit);
      return hit.get("Body");
    }
    await sleep(50);
  }
  throw new Error(`no reply to ${to}`);
};

/** Waits until the inbound message is no longer being answered and returns it. */
const settled = async (organizationId: string, text: string) => {
  for (let i = 0; i < 100; i++) {
    const row = await prisma.channelMessage.findFirst({ where: { organizationId, direction: "INBOUND", text } });
    if (row && row.status !== "RECEIVED") return row;
    await sleep(50);
  }
  throw new Error(`message "${text}" was not settled`);
};

before(async () => {
  process.env.TWILIO_WHATSAPP_SANDBOX_NUMBER = SANDBOX;
  process.env.TWILIO_WHATSAPP_SANDBOX_JOIN = "join blue-tiger";
  app = await buildApp({ authenticate: headerAuth, provider: model, memory: () => memoryService(model, 5000), logger: false, publicUrl: PUBLIC, whatsapp: [twilio] });
  await app.ready();
  const ws = async (org: string) => (await api("GET", "/workspaces", adminOf(org))).json<Workspace[]>()[0]?.id ?? "";
  wsA = await ws(orgA);
  wsB = await ws(orgB);
  const create = async (name: string, org: string, w: string) => {
    const id = (await app.inject({ method: "POST", url: `/workspaces/${w}/employees`, headers: adminOf(org), payload: { ...defaultEmployeeConfig("UTC"), name, role: "Support" } })).json<EmployeeDetail>().id;
    assert.equal((await app.inject({ method: "POST", url: `/workspaces/${w}/employees/${id}/publish`, headers: adminOf(org), payload: { version: 1 } })).statusCode, 200);
    return id;
  };
  ava = await create("Ava", orgA, wsA);
  bob = await create("Bob", orgB, wsB);
});
beforeEach(() => {
  modelCalls = 0;
  sent = [];
});
after(async () => {
  delete process.env.TWILIO_WHATSAPP_SANDBOX_NUMBER;
  delete process.env.TWILIO_WHATSAPP_SANDBOX_JOIN;
  await app.close();
  await prisma.whatsAppSandboxSession.deleteMany({ where: { organizationId: { in: [orgA, orgB] } } });
  await deleteOrgs(orgA, orgB);
});

test("the endpoint gives the join and test links, and is hidden (404) without the env", async () => {
  const res = await makeCode();
  assert.equal(res.number, SANDBOX);
  assert.equal(res.joinText, "join blue-tiger");
  assert.equal(res.joinUrl, "https://wa.me/14155238886?text=join%20blue-tiger");
  assert.match(res.testText, /^test [A-Z2-9]{6}$/);
  assert.equal(res.testUrl, `https://wa.me/14155238886?text=${encodeURIComponent(res.testText)}`);
  assert.ok(new Date(res.expiresAt).getTime() > Date.now());
  assert.equal((await api("POST", `/workspaces/${wsA}/employees/${bob}/whatsapp-sandbox`, memberOf(orgA))).statusCode, 404);
  delete process.env.TWILIO_WHATSAPP_SANDBOX_NUMBER;
  assert.equal((await api("POST", `/workspaces/${wsA}/employees/${ava}/whatsapp-sandbox`, memberOf(orgA))).statusCode, 404);
  process.env.TWILIO_WHATSAPP_SANDBOX_NUMBER = SANDBOX;
});

test("test <code> binds the phone; its next message is answered by that employee", async () => {
  const p = phone(1);
  const { testText } = await makeCode();
  await say(p, testText);
  assert.equal(await reply(p), "Connected to Ava for 24 hours. Say hi!");
  assert.equal(modelCalls, 0);
  await say(p, "Hi, who is this?");
  assert.equal(await reply(p), "Hello from the model.");
  assert.ok(modelCalls > 0); // the answer, plus memory extraction
  const session = await prisma.whatsAppSandboxSession.findUniqueOrThrow({ where: { phone: p } });
  assert.equal(session.employeeId, ava);
  // The inbound row settles (status and conversation) only after the reply is handed to Twilio.
  const row = await settled(orgA, "Hi, who is this?");
  assert.equal(row.channelId, `sandbox:${session.id}`);
  assert.equal(row.workspaceId, wsA);
  const conversation = await prisma.conversation.findFirstOrThrow({ where: { id: row.conversationId ?? "" } });
  assert.equal(conversation.employeeId, ava);
  assert.equal(conversation.workspaceId, wsA);
  // A code works once.
  const again = phone(2);
  await say(again, testText);
  assert.equal(await reply(again), UNBOUND);
});

test("an unbound phone or an expired code gets the unbound line and no model call", async () => {
  const p = phone(3);
  await say(p, "hello?");
  assert.equal(await reply(p), UNBOUND);
  const { testText } = await makeCode();
  await prisma.whatsAppSandboxCode.update({ where: { code: testText.slice(5) }, data: { expiresAt: new Date(Date.now() - 1000) } });
  await say(p, testText);
  assert.equal(await reply(p), UNBOUND);
  await say(p, "still there?");
  assert.equal(await reply(p), UNBOUND);
  assert.equal(modelCalls, 0);
  assert.equal(await prisma.channelMessage.count({ where: { organizationId: orgA, from: p } }), 0);
});

test("after 24 hours the phone is unbound", async () => {
  const p = phone(4);
  await say(p, (await makeCode()).testText);
  await reply(p);
  await prisma.whatsAppSandboxSession.update({ where: { phone: p }, data: { expiresAt: new Date(Date.now() - 1000) } });
  await say(p, "hi again");
  assert.equal(await reply(p), UNBOUND);
  assert.equal(modelCalls, 0);
});

test("a code from another organization rebinds the phone", async () => {
  const p = phone(5);
  await say(p, (await makeCode()).testText);
  assert.equal(await reply(p), "Connected to Ava for 24 hours. Say hi!");
  await say(p, (await makeCode(bob, orgB, wsB)).testText);
  assert.equal(await reply(p), "Connected to Bob for 24 hours. Say hi!");
  const session = await prisma.whatsAppSandboxSession.findUniqueOrThrow({ where: { phone: p } });
  assert.equal(session.organizationId, orgB);
  assert.equal(await prisma.whatsAppSandboxSession.count({ where: { phone: p } }), 1);
  await say(p, "who am I talking to?");
  assert.equal(await reply(p), "Hello from the model.");
  assert.equal(await prisma.channelMessage.count({ where: { organizationId: orgB, direction: "INBOUND", text: "who am I talking to?" } }), 1);
});

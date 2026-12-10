// Browser voice calls: the web telephony provider, the test-call and widget call routes, and a browser's media stream.
// Needs the database from .env to be running (pnpm infra:up && pnpm db:migrate). Speech and the model are faked.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { after, before, test } from "node:test";
import type { AIProvider } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import { EXTRACTION_PROMPT } from "@workforce/memory";
import { defaultEmployeeConfig, type EmployeeChannelInfo, type EmployeeDetail, type Workspace } from "@workforce/shared";
import type { STTEvent, STTProvider } from "@workforce/stt";
import { webTelephony } from "@workforce/telephony";
import type { TTSProvider } from "@workforce/tts";
import type WebSocket from "ws";
import { buildApp } from "./app.ts";
import { meter } from "./billing/meter.ts";
import { streamToken } from "./voice/session.ts";
import { adminOf, deleteOrgs, headerAuth, memberOf, newOrg } from "./testing.ts";

const PUBLIC = "https://voice.example.test";
const SECRET = "web-call-test-secret";
const org = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let ava: string;
let key: string;

const model: AIProvider = {
  name: "fake",
  model: "fake-1",
  async *stream(req) {
    yield { type: "text", text: req.system.startsWith(EXTRACTION_PROMPT) ? '{"memories":[]}' : "Sure, I can help." };
    yield { type: "done", inputTokens: 1, outputTokens: 1 };
  },
};
let caller: ((e: STTEvent) => void) | undefined;
const stt: STTProvider = {
  name: "fake-stt",
  open({ onEvent }) {
    caller = onEvent;
    return { send: () => {}, close: () => {} };
  },
};
const tts: TTSProvider = {
  name: "fake-tts",
  synthesize(text) {
    return (async function* () {
      await sleep(2);
      yield Buffer.from(text);
    })();
  },
};

const api = (method: "GET" | "POST" | "PUT", url: string, payload?: object, headers = adminOf(org)) => app.inject({ method, url, headers, payload });
const until = async (ok: () => boolean | Promise<boolean>, what: string, ms = 4000) => {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(10);
  }
};

before(async () => {
  app = await buildApp({ authenticate: headerAuth, provider: model, logger: false, voice: { telephony: [], stt, tts, publicUrl: PUBLIC, secret: SECRET, limits: { idleMs: 60_000, maxCallMs: 600_000 }, webRingMs: 1500 } });
  await app.ready();
  ws = (await api("GET", "/workspaces")).json<Workspace[]>()[0]?.id ?? "";
  ava = (await api("POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig("Asia/Kolkata"), name: "Ava", role: "Sales assistant" })).json<EmployeeDetail>().id;
  assert.equal((await api("POST", `/workspaces/${ws}/employees/${ava}/publish`, { version: 1 })).statusCode, 200);
  key = (await api("PUT", `/workspaces/${ws}/employees/${ava}/channels/web_chat`, { config: {} })).json<EmployeeChannelInfo>().address;
});
after(async () => {
  await app.close();
  await sleep(200);
  await deleteOrgs(org);
});

test("web telephony: the browser's four messages parse, ours serialize, nothing dials", async () => {
  const web = webTelephony();
  assert.deepEqual(web.parseMedia(JSON.stringify({ event: "start", callId: "c1", token: "t" })), {
    type: "start",
    streamId: "c1",
    providerCallId: "web:c1",
    parameters: { callId: "c1", token: "t" },
  });
  assert.deepEqual(web.parseMedia(JSON.stringify({ event: "audio", audio: Buffer.from("hi").toString("base64") })), { type: "audio", audio: Buffer.from("hi") });
  assert.deepEqual(web.parseMedia('{"event":"mark","name":"m1"}'), { type: "mark", name: "m1" });
  assert.deepEqual(web.parseMedia('{"event":"stop"}'), { type: "stop" });
  assert.deepEqual(web.parseMedia("not json"), { type: "other" });
  assert.deepEqual(JSON.parse(String(web.audioMessage("c1", Buffer.from("hi")))), { event: "audio", audio: Buffer.from("hi").toString("base64") });
  assert.deepEqual(JSON.parse(String(web.markMessage("c1", "m1"))), { event: "mark", name: "m1" });
  assert.deepEqual(JSON.parse(String(web.clearMessage("c1"))), { event: "clear" });
  assert.equal(web.hangsUpByClosingStream, true);
  assert.equal(web.verifyWebhook({ url: "", params: {}, rawBody: "", headers: {} }), false);
  await assert.rejects(web.placeCall({ to: "", from: "", streamUrl: "", parameters: {}, statusCallbackUrl: "", timeLimitSec: 1 }), /Browser calls cannot/);
  await assert.rejects(web.transferCall("c", "+1", "u"), /Browser calls cannot/);
  await assert.rejects(web.configureNumber("+1", { voiceUrl: "", statusCallbackUrl: "" }), /Browser calls cannot/);
});

test("a test call: the browser's stream drives a turn, hears the reply, and the call is billed once", async () => {
  assert.equal((await api("POST", `/workspaces/${ws}/employees/${ava}/test-call`, { version: "draft" }, memberOf(newOrg())) ).statusCode >= 400, true, "another organization's member cannot");
  const res = await api("POST", `/workspaces/${ws}/employees/${ava}/test-call`, { version: "draft" }, memberOf(org));
  assert.equal(res.statusCode, 200, res.payload);
  const { callId, streamUrl, token } = res.json<{ callId: string; streamUrl: string; token: string }>();
  assert.equal(streamUrl, `wss://voice.example.test/voice/web/stream`);
  assert.equal(token, streamToken(SECRET, callId));
  const row = await prisma.call.findUniqueOrThrow({ where: { id: callId } });
  assert.deepEqual([row.provider, row.direction, row.status, row.to], ["web", "INBOUND", "RINGING", "web"]);

  const socket: WebSocket = await app.injectWS("/voice/web/stream");
  const got: { event: string; audio?: string; text?: string; speaker?: string }[] = [];
  socket.on("message", (d) => got.push(JSON.parse(d.toString())));
  const send = (m: object) => socket.send(JSON.stringify(m));
  send({ event: "start", callId, token });
  await until(() => got.some((m) => m.event === "audio"), "the greeting");
  send({ event: "audio", audio: Buffer.from("caller audio").toString("base64") });
  caller?.({ type: "turn", text: "Hello there" });
  await until(() => got.some((m) => m.event === "audio" && Buffer.from(m.audio ?? "", "base64").toString().includes("Sure, I can help.")), "the reply");
  assert.ok(got.some((m) => m.event === "line" && m.speaker === "CUSTOMER" && m.text === "Hello there"));

  // Stop, then the socket closing: the session finishes twice, billing once.
  send({ event: "stop" });
  socket.close();
  await until(async () => (await prisma.call.findUniqueOrThrow({ where: { id: callId } })).status === "COMPLETED", "the call to end");
  const ended = await prisma.call.findUniqueOrThrow({ where: { id: callId } });
  assert.notEqual(ended.durationSec, null);
  await sleep(300);
  const usage = await prisma.aiUsage.findMany({ where: { requestId: callId, providerType: "telephony" } });
  assert.deepEqual(usage.map((u) => [u.provider, u.seconds]), [["web", ended.durationSec]]);

  // The token is not a session: reconnecting to the ended call is refused and bills nothing more.
  const replay: WebSocket = await app.injectWS("/voice/web/stream");
  const replayClosed = new Promise((resolve) => replay.on("close", resolve));
  replay.send(JSON.stringify({ event: "start", callId, token }));
  await replayClosed;
  await sleep(200);
  assert.equal((await prisma.call.findUniqueOrThrow({ where: { id: callId } })).status, "COMPLETED");
  assert.equal(await prisma.aiUsage.count({ where: { requestId: callId, providerType: "telephony" } }), 1);
});

test("two starts at once run one session; a call never streamed ends unanswered", async () => {
  const { callId, token } = (await api("POST", `/workspaces/${ws}/employees/${ava}/test-call`, { version: "published" }, memberOf(org))).json<{ callId: string; token: string }>();
  const open = async () => {
    const socket: WebSocket = await app.injectWS("/voice/web/stream");
    const state = { heard: false, closed: false };
    socket.on("message", () => (state.heard = true));
    socket.on("close", () => (state.closed = true));
    return { socket, state };
  };
  const [a, b] = await Promise.all([open(), open()]);
  const start = JSON.stringify({ event: "start", callId, token });
  a.socket.send(start);
  b.socket.send(start);
  await until(() => a.state.closed || b.state.closed, "the second start to be refused");
  await sleep(300);
  assert.equal([a, b].filter((x) => x.state.heard).length, 1, "only one session talks");
  assert.equal([a, b].filter((x) => x.state.closed).length, 1);
  a.socket.close();
  b.socket.close();

  const idle = (await api("POST", `/workspaces/${ws}/employees/${ava}/test-call`, { version: "draft" }, memberOf(org))).json<{ callId: string }>();
  assert.equal((await prisma.call.findUniqueOrThrow({ where: { id: idle.callId } })).status, "RINGING");
  await until(async () => (await prisma.call.findUniqueOrThrow({ where: { id: idle.callId } })).status === "NO_ANSWER", "the unanswered call to end", 4000);
});

test("web calls are priced per minute on their own rate", async () => {
  const base = { organizationId: org, workspaceId: ws, employeeId: ava, employeeVersion: 1, direction: "INBOUND" as const, status: "COMPLETED" as const, greeting: "", to: "x", durationSec: 60, endedAt: new Date(Date.now() - 20 * 60_000) };
  const web = await prisma.call.create({ data: { ...base, from: "web:m", provider: "web" } });
  const phone = await prisma.call.create({ data: { ...base, from: "+1555000", provider: "twilio" } });
  await meter(org, new Date(Date.now() - 3_600_000), { markup: 0, prices: { sttPerMinute: null, ttsPer1kChars: null, callPerMinute: 0.02, webCallPerMinute: 0.01, emailPerSend: null, smsPerSend: null } });
  const amount = async (id: string) => (await prisma.usageEvent.findUniqueOrThrow({ where: { id: `call:${id}` } })).amountUsd;
  assert.equal(await amount(web.id), 0.01);
  assert.equal(await amount(phone.id), 0.02);
});

test("the widget's call: needs calls turned on and a session; a suspended organization is refused", async () => {
  const session = (await app.inject({ method: "POST", url: `/chat/${key}/session`, payload: {} })).json<{ token: string }>();
  const call = (path = "chat") => app.inject({ method: "POST", url: `/${path}/${key}/call`, headers: { authorization: `Bearer ${session.token}` } });
  assert.equal((await call()).statusCode, 403, "calls default to off");

  assert.equal((await api("PUT", `/workspaces/${ws}/employees/${ava}/channels/web_chat`, { config: { calls: true } })).statusCode, 200);
  assert.equal((await app.inject({ method: "POST", url: `/chat/${key}/call` })).statusCode, 401);
  const ok = await call();
  assert.equal(ok.statusCode, 200, ok.payload);
  const body = ok.json<{ callId: string; token: string }>();
  const row = await prisma.call.findUniqueOrThrow({ where: { id: body.callId } });
  assert.deepEqual([row.provider, row.status, row.customerId], ["web", "RINGING", null]);
  assert.match(row.from, /^web:[0-9a-f-]{36}$/);
  assert.equal((await call("widget")).statusCode, 200);

  await prisma.organization.update({ where: { id: org }, data: { status: "SUSPENDED" } });
  try {
    assert.equal((await call()).statusCode, 409);
  } finally {
    await prisma.organization.update({ where: { id: org }, data: { status: "ACTIVE" } });
  }
  // Calls write no channel messages: the limit counts this visitor's recent calls (3 a minute).
  assert.equal((await call()).statusCode, 200);
  assert.equal((await call()).statusCode, 429);
  assert.equal((await app.inject({ method: "GET", url: "/voice-client.js" })).statusCode, 200);
});

test("the widget's calls are capped per chat: new visitor ids cannot open more than 5 live calls at once", async () => {
  const cap = (await api("POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig("Asia/Kolkata"), name: "Cap", role: "Sales assistant" })).json<EmployeeDetail>().id;
  assert.equal((await api("POST", `/workspaces/${ws}/employees/${cap}/publish`, { version: 1 })).statusCode, 200);
  const capKey = (await api("PUT", `/workspaces/${ws}/employees/${cap}/channels/web_chat`, { config: { calls: true } })).json<EmployeeChannelInfo>().address;
  const live = { organizationId: org, workspaceId: ws, employeeId: cap, employeeVersion: 1, direction: "INBOUND" as const, greeting: "", to: "web", provider: "web" };
  await prisma.call.createMany({ data: [0, 1, 2, 3, 4].map((i) => ({ ...live, from: `web:v${i}`, status: i % 2 ? ("IN_PROGRESS" as const) : ("RINGING" as const) })) });
  // Each attempt is a fresh session, so the per-visitor limit never applies.
  const fresh = async () => {
    const { token } = (await app.inject({ method: "POST", url: `/chat/${capKey}/session`, payload: {} })).json<{ token: string }>();
    return app.inject({ method: "POST", url: `/chat/${capKey}/call`, headers: { authorization: `Bearer ${token}` } });
  };
  assert.equal((await fresh()).statusCode, 429);
  await prisma.call.updateMany({ where: { employeeId: cap, from: "web:v0" }, data: { status: "COMPLETED" } });
  assert.equal((await fresh()).statusCode, 200);

  // A burst sent at the same instant is counted one request at a time: never more than 5 live calls.
  await prisma.call.updateMany({ where: { employeeId: cap }, data: { status: "COMPLETED" } });
  const sessions = await Promise.all(Array.from({ length: 12 }, () => app.inject({ method: "POST", url: `/chat/${capKey}/session`, payload: {} })));
  const burst = await Promise.all(
    sessions.map((s) => app.inject({ method: "POST", url: `/chat/${capKey}/call`, headers: { authorization: `Bearer ${s.json<{ token: string }>().token}` } })),
  );
  assert.equal(burst.filter((r) => r.statusCode === 200).length, 5);
  assert.equal(burst.filter((r) => r.statusCode === 429).length, 7);
  assert.equal(await prisma.call.count({ where: { employeeId: cap, status: { in: ["RINGING", "IN_PROGRESS"] } } }), 5);
});

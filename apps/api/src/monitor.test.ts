// Live call monitoring and takeover: a member listens to a call in progress, takes it over in the browser or on a
// phone, and hands it back. Needs the database from .env to be running. Telephony, speech and the model are faked.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { after, before, mock, test } from "node:test";
import type { AIProvider } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import { EXTRACTION_PROMPT } from "@workforce/memory";
import { defaultEmployeeConfig, type EmployeeDetail, type Workspace } from "@workforce/shared";
import type { STTEvent, STTProvider } from "@workforce/stt";
import { webTelephony, type TelephonyProvider } from "@workforce/telephony";
import type { TTSProvider } from "@workforce/tts";
import type WebSocket from "ws";
import { buildApp } from "./app.ts";
import { localShared } from "./shared.ts";
import { callBus, type CallEvent } from "./voice/bus.ts";
import { monitorTicket } from "./voice/monitor.ts";
import { streamToken } from "./voice/session.ts";
import { adminOf, deleteOrgs, headerAuth, memberOf, newOrg } from "./testing.ts";

const PUBLIC = "https://voice.example.test";
const SECRET = "monitor-test-secret";
const org = newOrg();
const other = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let ava: string;

const model: AIProvider = {
  name: "fake",
  model: "fake-1",
  async *stream(req) {
    yield { type: "text", text: req.system.startsWith(EXTRACTION_PROMPT) ? '{"memories":[]}' : "Sure, I can help." };
    yield { type: "done", inputTokens: 1, outputTokens: 1 };
  },
};
/** Every speech stream opened, in order: a call's own, then a supervisor's. */
const streams: { onEvent: (e: STTEvent) => void; sent: Buffer[]; closed: boolean }[] = [];
const stt: STTProvider = {
  name: "fake-stt",
  open({ onEvent }) {
    const s = { onEvent, sent: [] as Buffer[], closed: false };
    streams.push(s);
    return { send: (audio) => void s.sent.push(audio), close: () => void (s.closed = true) };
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
// A phone provider speaking the browser's message format, so the test drives its stream like a browser call's.
const transfers: { sid: string; to: string }[] = [];
const phone: TelephonyProvider = {
  ...webTelephony(),
  name: "fakephone",
  async transferCall(sid, to) {
    transfers.push({ sid, to });
  },
};
const published: { callId: string; event: CallEvent }[] = [];
const bus = callBus(localShared().broadcast);
const publish = bus.publish;
bus.publish = (callId, event) => {
  published.push({ callId, event });
  publish(callId, event);
};

const api = (method: "GET" | "POST" | "PUT", url: string, payload?: object, headers: Record<string, string> = adminOf(org)) =>
  app.inject({ method, url, headers, payload });
const until = async (ok: () => boolean | Promise<boolean>, what: string, ms = 4000) => {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(10);
  }
};
const b64 = (s: string) => Buffer.from(s).toString("base64");
/** Whether a state event is about this monitor's own takeover. */
const mine = (m: object) => (m as { mine?: boolean }).mine;

/** A phone call in progress on the fake provider; `got` is what the caller's side received. */
async function phoneCall() {
  const call = await prisma.call.create({
    data: { organizationId: org, workspaceId: ws, employeeId: ava, employeeVersion: 1, direction: "INBOUND", status: "RINGING", provider: "fakephone", from: "+15550001111", to: "+15550002222", greeting: "Hello, this is Ava." },
  });
  const sttIndex = streams.length;
  const socket: WebSocket = await app.injectWS("/voice/fakephone/stream");
  const got: { event: string; audio?: string; name?: string }[] = [];
  socket.on("message", (d) => {
    const m = JSON.parse(d.toString());
    got.push(m);
    // Played at once, as a browser would answer once the audio before a mark has played.
    if (m.event === "mark") socket.send(JSON.stringify({ event: "mark", name: m.name }));
  });
  socket.send(JSON.stringify({ event: "start", callId: call.id, token: streamToken(SECRET, call.id) }));
  await until(() => got.some((m) => m.event === "audio"), "the greeting");
  const heard = (text: string) => got.some((m) => m.event === "audio" && Buffer.from(m.audio ?? "", "base64").toString().includes(text));
  return { id: call.id, socket, got, heard, caller: () => streams[sttIndex]!, supervisor: () => streams[sttIndex + 1] };
}

/** Opens the monitor socket a ticket's URL names; `got` is what the supervisor's side received. */
async function watch(url: string) {
  const { pathname, search } = new URL(url);
  const socket: WebSocket = await app.injectWS(pathname + search);
  const got: Record<string, string>[] = [];
  const closed = new Promise<number>((resolve) => socket.on("close", (code) => resolve(code)));
  socket.on("message", (d) => got.push(JSON.parse(d.toString())));
  return { socket, got, closed, send: (m: object) => socket.send(JSON.stringify(m)) };
}
const ticketUrl = async (callId: string, headers = memberOf(org)) => {
  const res = await api("POST", `/workspaces/${ws}/calls/${callId}/monitor`, undefined, headers);
  assert.equal(res.statusCode, 200, res.payload);
  return res.json<{ url: string }>().url;
};
const employeeLines = (callId: string) => prisma.callTranscript.count({ where: { callId, speaker: "EMPLOYEE" } });

before(async () => {
  app = await buildApp({
    authenticate: headerAuth,
    provider: model,
    logger: false,
    callBus: bus,
    voice: { telephony: [phone], stt, tts, publicUrl: PUBLIC, secret: SECRET, limits: { idleMs: 60_000, maxCallMs: 600_000 } },
  });
  await app.ready();
  ws = (await api("GET", "/workspaces")).json<Workspace[]>()[0]?.id ?? "";
  ava = (await api("POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig("Asia/Kolkata"), name: "Ava", role: "Sales assistant" })).json<EmployeeDetail>().id;
  assert.equal((await api("POST", `/workspaces/${ws}/employees/${ava}/publish`, { version: 1 })).statusCode, 200);
});
after(async () => {
  await app.close();
  await sleep(200);
  await deleteOrgs(org, other);
});

test("tickets: only for a call in progress in the member's workspace, only for that call, only for 60 s", async () => {
  const a = await phoneCall();
  const b = await phoneCall();
  const url = await ticketUrl(a.id);
  assert.match(url, new RegExp(`^wss://voice\\.example\\.test/voice/monitor/${a.id}\\?ticket=`));

  // Another organization's member, in their own workspace: the call is not there.
  const otherWs = (await api("GET", "/workspaces", undefined, adminOf(other))).json<Workspace[]>()[0]?.id ?? "";
  assert.equal((await api("POST", `/workspaces/${otherWs}/calls/${a.id}/monitor`, undefined, memberOf(other))).statusCode, 404);
  assert.equal((await api("POST", `/workspaces/${ws}/calls/${a.id}/monitor`, undefined, memberOf(other))).statusCode, 404);
  const ended = await prisma.call.create({
    data: { organizationId: org, workspaceId: ws, employeeId: ava, employeeVersion: 1, direction: "INBOUND", status: "COMPLETED", provider: "fakephone", from: "+1", to: "+2", greeting: "" },
  });
  assert.equal((await api("POST", `/workspaces/${ws}/calls/${ended.id}/monitor`, undefined, memberOf(org))).statusCode, 409);

  // A's ticket on B's socket.
  const ticket = new URL(url).searchParams.get("ticket") ?? "";
  const wrong = await watch(`${PUBLIC}/voice/monitor/${b.id}?ticket=${encodeURIComponent(ticket)}`);
  assert.equal(await wrong.closed, 4403);
  // Expired, though signed right.
  const stale = monitorTicket(SECRET, a.id, "user_member", Date.now() - 1000);
  const expired = await watch(`${PUBLIC}/voice/monitor/${a.id}?ticket=${encodeURIComponent(stale)}`);
  assert.equal(await expired.closed, 4403);
  assert.equal(await prisma.callMonitorSession.count({ where: { callId: { in: [a.id, b.id] } } }), 0);

  // The right one: transcript lines arrive as the caller speaks.
  const monitor = await watch(url);
  await until(async () => (await prisma.callMonitorSession.count({ where: { callId: a.id } })) === 1, "the monitor session");
  a.caller().onEvent({ type: "turn", text: "Hello there" });
  await until(() => monitor.got.some((m) => m.type === "line" && m.speaker === "CUSTOMER" && m.text === "Hello there"), "the caller's line");
  await until(() => monitor.got.some((m) => m.type === "line" && m.speaker === "EMPLOYEE" && m.text?.includes("Sure, I can help.")), "the reply's line");
  monitor.socket.terminate();
  await until(async () => (await prisma.callMonitorSession.findFirstOrThrow({ where: { callId: a.id } })).endedAt !== null, "the session to end");
  a.socket.close();
  b.socket.close();
});

test("nobody watching: no audio events; watching: both sides' audio", async () => {
  const c = await phoneCall();
  c.socket.send(JSON.stringify({ event: "audio", audio: b64("caller frame") }));
  await sleep(300);
  assert.equal(published.filter((p) => p.callId === c.id && p.event.type === "audio").length, 0);

  const monitor = await watch(await ticketUrl(c.id));
  await until(async () => (await prisma.callMonitorSession.count({ where: { callId: c.id } })) === 1, "the monitor session");
  await sleep(100);
  c.socket.send(JSON.stringify({ event: "audio", audio: b64("caller frame") }));
  await until(() => monitor.got.some((m) => m.type === "audio" && m.side === "caller" && Buffer.from(m.audio ?? "", "base64").toString() === "caller frame"), "the caller's audio");
  c.caller().onEvent({ type: "turn", text: "Hi" });
  await until(() => monitor.got.some((m) => m.type === "audio" && m.side === "employee"), "the employee's audio");
  monitor.socket.terminate();
  c.socket.close();
});

test("take over in the browser, talk, hand back", async () => {
  const c = await phoneCall();
  c.caller().onEvent({ type: "turn", text: "I need help" });
  await until(async () => (await employeeLines(c.id)) === 2, "the first reply");
  const { conversationId } = await prisma.call.findUniqueOrThrow({ where: { id: c.id } });
  assert.ok(conversationId);

  const monitor = await watch(await ticketUrl(c.id));
  await until(async () => (await prisma.callMonitorSession.count({ where: { callId: c.id } })) === 1, "the monitor session");
  // Audio before taking over is not the supervisor's to send.
  monitor.send({ type: "audio", audio: b64("too early") });
  monitor.send({ type: "take_over", mode: "browser" });
  await until(() => monitor.got.some((m) => m.type === "state" && m.state === "supervisor"), "the supervisor state");
  assert.equal(c.heard("too early"), false);
  await until(async () => {
    const conversation = await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } });
    return conversation.status === "HUMAN_ACTIVE" && conversation.assignedTo === "user_member";
  }, "the conversation taken over by the member");

  // The caller is heard and saved, but the employee does not answer.
  c.caller().onEvent({ type: "turn", text: "Is anyone there" });
  await until(async () => (await prisma.callTranscript.count({ where: { callId: c.id, speaker: "CUSTOMER", text: "Is anyone there" } })) === 1, "the caller's line");
  await sleep(300);
  assert.equal(await employeeLines(c.id), 2);

  // The supervisor's voice reaches the caller and its own speech stream; its turns are the agent's lines.
  monitor.send({ type: "audio", audio: b64("supervisor voice") });
  await until(() => c.heard("supervisor voice"), "the supervisor's audio on the call");
  await until(() => !!c.supervisor()?.sent.some((a) => a.toString() === "supervisor voice"), "the supervisor's speech stream");
  c.supervisor()!.onEvent({ type: "turn", text: "Hi, this is Sam" });
  await until(async () => (await prisma.callTranscript.count({ where: { callId: c.id, speaker: "AGENT", text: "Hi, this is Sam" } })) === 1, "the agent's line");
  await until(async () => (await prisma.channelMessage.count({ where: { conversationId, direction: "OUTBOUND", text: "Hi, this is Sam" } })) === 1, "the agent's message");

  monitor.send({ type: "hand_back" });
  await until(() => monitor.got.some((m) => m.type === "state" && m.state === "ai"), "the ai state");
  assert.equal(c.supervisor()!.closed, true);
  await until(async () => (await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } })).status === "AI_ACTIVE", "the conversation back with the AI");
  c.caller().onEvent({ type: "turn", text: "Thanks" });
  await until(async () => (await employeeLines(c.id)) === 3, "a reply after handing back");

  monitor.socket.terminate();
  await until(async () => (await prisma.callMonitorSession.findFirstOrThrow({ where: { callId: c.id } })).endedAt !== null, "the session to end");
  assert.equal((await prisma.callMonitorSession.findFirstOrThrow({ where: { callId: c.id } })).tookOver, true);
  c.socket.close();
});

test("take over on a phone: admins only, transferred to the given number; browser calls cannot", async () => {
  const c = await phoneCall();
  // A member may listen and take over in the browser, but not ring a number at the organization's cost.
  const member = await watch(await ticketUrl(c.id));
  await until(async () => (await prisma.callMonitorSession.count({ where: { callId: c.id } })) === 1, "the member's monitor session");
  member.send({ type: "take_over", mode: "phone", to: "+15550009999" });
  await sleep(300);
  assert.deepEqual(transfers, []);
  member.socket.terminate();

  const monitor = await watch(await ticketUrl(c.id, adminOf(org)));
  await until(async () => (await prisma.callMonitorSession.count({ where: { callId: c.id } })) === 2, "the admin's monitor session");
  monitor.send({ type: "take_over", mode: "phone", to: "not a number" });
  monitor.send({ type: "take_over", mode: "phone", to: "+15550009999" });
  await until(() => transfers.length > 0, "the transfer");
  assert.deepEqual(transfers, [{ sid: `web:${c.id}`, to: "+15550009999" }]);
  monitor.socket.terminate();
  const adminSession = { callId: c.id, userId: "user_admin" };
  await until(async () => (await prisma.callMonitorSession.findFirstOrThrow({ where: adminSession })).endedAt !== null, "the session to end");
  assert.equal((await prisma.callMonitorSession.findFirstOrThrow({ where: adminSession })).mode, "phone");
  c.socket.close();

  const { callId, token } = (await api("POST", `/workspaces/${ws}/employees/${ava}/test-call`, { version: "published" }, memberOf(org))).json<{ callId: string; token: string }>();
  const browser: WebSocket = await app.injectWS("/voice/web/stream");
  browser.send(JSON.stringify({ event: "start", callId, token }));
  await until(async () => (await prisma.call.findUniqueOrThrow({ where: { id: callId } })).status === "IN_PROGRESS", "the browser call");
  const web = await watch(await ticketUrl(callId, adminOf(org)));
  await until(async () => (await prisma.callMonitorSession.count({ where: { callId } })) === 1, "the monitor session");
  web.send({ type: "take_over", mode: "phone", to: "+15550009999" });
  await until(() => web.got.some((m) => m.type === "state" && m.state === "transfer_unavailable"), "the refusal");
  await sleep(100);
  assert.equal((await prisma.callMonitorSession.findFirstOrThrow({ where: { callId } })).tookOver, false, "a refused takeover is not recorded");
  assert.equal(transfers.length, 1);
  web.socket.terminate();
  browser.close();
});

test("a second monitor cannot take a held call, talk on it, or hand it back by leaving", async () => {
  const c = await phoneCall();
  c.caller().onEvent({ type: "turn", text: "Hello" });
  await until(async () => (await employeeLines(c.id)) === 2, "the first reply");
  const a = await watch(await ticketUrl(c.id));
  const b = await watch(await ticketUrl(c.id, adminOf(org)));
  await until(async () => (await prisma.callMonitorSession.count({ where: { callId: c.id } })) === 2, "both monitor sessions");
  a.send({ type: "take_over", mode: "browser" });
  await until(() => a.got.some((m) => m.type === "state" && m.state === "supervisor" && mine(m) === true), "A holds the call");
  assert.ok(b.got.some((m) => m.type === "state" && m.state === "supervisor" && mine(m) === false), "B sees that someone holds it");

  b.send({ type: "take_over", mode: "browser" });
  await until(() => b.got.some((m) => m.type === "state" && m.state === "taken"), "B refused");
  assert.equal(a.got.some((m) => m.state === "taken"), false, "the refusal is B's alone");
  b.send({ type: "audio", audio: b64("intruder") });
  a.send({ type: "audio", audio: b64("holder") });
  await until(() => c.heard("holder"), "A's audio");
  assert.equal(c.heard("intruder"), false);
  b.socket.terminate();
  await until(async () => (await prisma.callMonitorSession.findFirstOrThrow({ where: { callId: c.id, userId: "user_admin" } })).endedAt !== null, "B's session to end");
  assert.equal((await prisma.callMonitorSession.findFirstOrThrow({ where: { callId: c.id, userId: "user_admin" } })).tookOver, false);

  // A still holds the call: the caller is not answered by the employee.
  c.caller().onEvent({ type: "turn", text: "Still there?" });
  await until(async () => (await prisma.callTranscript.count({ where: { callId: c.id, speaker: "CUSTOMER", text: "Still there?" } })) === 1, "the caller's line");
  await sleep(300);
  assert.equal(await employeeLines(c.id), 2);
  assert.equal(a.got.some((m) => m.type === "state" && m.state === "ai"), false);
  a.socket.terminate();
  c.socket.close();
});

test("a supervisor who stops watching hands the call back once the watch lapses", async () => {
  const c = await phoneCall();
  c.caller().onEvent({ type: "turn", text: "Hello" });
  await until(async () => (await employeeLines(c.id)) === 2, "the first reply");
  const { conversationId } = await prisma.call.findUniqueOrThrow({ where: { id: c.id } });
  // A monitor that takes over and then vanishes (a crashed instance): no watch, no hand_back, ever.
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    bus.command(c.id, { type: "take_over", monitor: "vanished", by: "user_member", mode: "browser" });
    for (let i = 0; i < 500 && (await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId! } })).status !== "HUMAN_ACTIVE"; i++)
      await new Promise((resolve) => setImmediate(resolve));
    c.caller().onEvent({ type: "turn", text: "Anyone?" });
    mock.timers.tick(24_999);
    assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId! } })).status, "HUMAN_ACTIVE");
    mock.timers.tick(1);
  } finally {
    mock.timers.reset();
  }
  await until(async () => (await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId! } })).status === "AI_ACTIVE", "the call back with the AI");
  assert.equal(await employeeLines(c.id), 2, "nobody answered while it was held");
  c.caller().onEvent({ type: "turn", text: "Hello again" });
  await until(async () => (await employeeLines(c.id)) === 3, "the AI's reply");
  c.socket.close();
});

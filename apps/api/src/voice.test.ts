// Needs the database from .env to be running (pnpm infra:up && pnpm db:migrate).
// A simulated Twilio connects over a real WebSocket and speaks Twilio's message format; the
// Twilio REST calls, speech recognition, speech synthesis and the model are faked.
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { after, before, beforeEach, mock, test } from "node:test";
import { AIProviderError, type AIProvider, type CompletionRequest, type ToolCall } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import { EXTRACTION_PROMPT } from "@workforce/memory";
import {
  DEFAULT_INBOUND_GREETING,
  defaultCallSettings,
  defaultEmployeeConfig,
  type CallDetail,
  type CallPage,
  type CallSummary,
  type EmployeeDetail,
  type PhoneNumberInfo,
  type Workspace,
} from "@workforce/shared";
import type { STTEvent, STTProvider } from "@workforce/stt";
import { omnidimensionProvider, TelephonyError, telnyxProvider, twilioProvider, twilioSignature, vonageProvider, type TelephonyProvider } from "@workforce/telephony";
import { localTime } from "@workforce/tools";
import type { TTSProvider } from "@workforce/tts";
import type WebSocket from "ws";
import { buildApp } from "./app.ts";
import { adminOf, deleteOrgs, headerAuth, memberOf, newOrg } from "./testing.ts";
import { forSpeech, Speaker } from "./voice/speaker.ts";
import { CallRecorder, wavFromMuLaw } from "./voice/recording.ts";
import type { VoiceConfig } from "./voice/routes.ts";

const PUBLIC = "https://voice.example.test";
const TOKEN = "test-auth-token";
const NUMBER = "+15550001111";
const CALLER = "+15557654321";
const TELNYX_NUMBER = "+15550009999"; // owned by the Telnyx account only
const UNOWNED = "+15550008888"; // owned by neither account
const OMNI_NUMBER = "+15550007001"; // owned by the OmniDimension account only
const TZ = "Asia/Kolkata";
const LEAD = { customer_name: "Rishabh", location: "Mumbai", budget: "2 Cr" };
const orgA = newOrg();
const orgB = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let wsB: string;
let ava: string;
let draft: string; // never published

// ---- Fakes ----

type Step = (req: CompletionRequest) => { text?: string; calls?: ToolCall[]; hang?: boolean; fail?: boolean };
let script: Step[] = [];
let requests: CompletionRequest[] = [];
const model: AIProvider = {
  name: "fake",
  model: "fake-1",
  async *stream(req) {
    // Customer memory runs after each saved turn; answer it without touching the script.
    if (req.system.startsWith(EXTRACTION_PROMPT)) {
      yield { type: "text", text: '{"memories":[]}' };
      yield { type: "done", inputTokens: 1, outputTokens: 1 };
      return;
    }
    requests.push(req);
    const step: Step = script.shift() ?? (() => ({ text: "OK." }));
    const { text, calls, hang, fail } = step(req);
    if (fail) throw new AIProviderError("unavailable", "down");
    if (text) yield { type: "text", text };
    if (hang) await new Promise((_, reject) => req.signal.addEventListener("abort", () => reject(new Error("aborted"))));
    yield { type: "done", inputTokens: 1, outputTokens: 1, ...(calls && { toolCalls: calls }) };
  },
};

let caller: ((e: STTEvent) => void) | undefined;
let sttAudio: Buffer[] = [];
let sttClosed = false;
const stt: STTProvider = {
  name: "fake-stt",
  open({ onEvent }) {
    caller = onEvent;
    sttClosed = false;
    return { send: (audio) => void sttAudio.push(audio), close: () => void (sttClosed = true) };
  },
};

let synthesized: string[] = [];
// "Audio" is the sentence's text, so the test can read what the caller heard.
const tts: TTSProvider = {
  name: "fake-tts",
  synthesize(text, { signal }) {
    synthesized.push(text);
    return (async function* () {
      await sleep(2);
      if (!signal.aborted) yield Buffer.from(text);
    })();
  },
};

const real = twilioProvider({ accountSid: "ACtest", authToken: TOKEN });
let placed: Parameters<TelephonyProvider["placeCall"]>[0][] = [];
let ended: string[] = [];
let transfers: { sid: string; to: string; actionUrl: string }[] = [];
let transferFails = false;
let placeFails = false;
/** The call id the next placed call gets (default CA-out-<n>): tests that place calls on other numbers avoid clashing ids. */
let outSid: string | undefined;
const telephony: TelephonyProvider = {
  ...real,
  async placeCall(options) {
    if (placeFails) throw new (await import("@workforce/telephony")).TelephonyError("Twilio answered 400: unverified number");
    placed.push(options);
    return { providerCallId: outSid ?? `CA-out-${placed.length}` };
  },
  async endCall(sid) {
    ended.push(sid);
  },
  async transferCall(sid, to, actionUrl) {
    if (transferFails) throw new TelephonyError("Twilio answered 400: cannot dial that number");
    transfers.push({ sid, to, actionUrl });
  },
  async configureNumber(number) {
    if (number === TELNYX_NUMBER || number === UNOWNED || number === OMNI_NUMBER) throw new TelephonyError(`${number} is not a number in this Twilio account`);
    return { providerNumberId: "PN0123456789abcdef0123456789abcdef" };
  },
};
// Telnyx's real message formats and webhook check; its REST calls are faked.
const TELNYX_KEY = "telnyx-test-key";
const telnyxToken = createHmac("sha256", TELNYX_KEY).update("telnyx-webhook").digest("hex");
let telnyxPlaced: Parameters<TelephonyProvider["placeCall"]>[0][] = [];
const telnyx: TelephonyProvider = {
  ...telnyxProvider({ apiKey: TELNYX_KEY, accountSid: "acct", applicationId: "app1" }),
  async placeCall(options) {
    telnyxPlaced.push(options);
    return { providerCallId: null }; // as Telnyx's API reference describes: no id until the first callback
  },
  async endCall(sid) {
    ended.push(sid);
  },
  async configureNumber(number) {
    if (number !== TELNYX_NUMBER) throw new TelephonyError(`${number} is not a number in this Telnyx account`);
    return { providerNumberId: "tn-1" };
  },
};
// Vonage's real webhook check and NCCO answers; only the transfer route is exercised here.
const vonage: TelephonyProvider = {
  ...vonageProvider({ applicationId: "app-1", privateKey: "unused", signatureSecret: "vonage-secret" }),
  // Records any number without credentials; here it must not claim the numbers other tests expect to be unowned.
  configureNumber: async (number) => Promise.reject(new TelephonyError(`${number} is not a number in this Vonage account`)),
};
const vonageHook = (path: string, body: object, secret = "vonage-secret") => {
  const raw = JSON.stringify(body);
  const h = Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url");
  const p = Buffer.from(JSON.stringify({ iat: Math.floor(Date.now() / 1000), payload_hash: createHash("sha256").update(raw).digest("hex") })).toString("base64url");
  const sig = createHmac("sha256", secret).update(`${h}.${p}`).digest("base64url");
  return app.inject({ method: "POST", url: path, headers: { "content-type": "application/json", authorization: `Bearer ${h}.${p}.${sig}` }, payload: raw });
};
// OmniDimension's real requests, webhook check and report parsing; its REST API is faked.
type Dispatch = {
  agent_id: number;
  to_number: string;
  from_number_id: number;
  metadata: unknown;
  call_context: Record<string, string>;
  __post_call_actions: { webhook: { url: string } };
};
let omniRequests: { url: string; body: Dispatch | null; auth?: string }[] = [];
const OMNI_RECORDING = Buffer.from("ID3 fake mp3 audio");
const omnidimension = omnidimensionProvider({ apiKey: "omni-test-key", agentId: 42 }, "https://omni.test/api/v1", (async (url: string, init?: RequestInit) => {
  omniRequests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null, auth: (init?.headers as Record<string, string> | undefined)?.authorization });
  if (url === "https://backend.omnidim.io/recordings/7651752.mp3") return new Response(OMNI_RECORDING, { headers: { "content-type": "audio/mpeg" } });
  if (url.includes("/phone_number/list")) return Response.json({ success: true, phone_numbers: [{ id: 23, phone_number: OMNI_NUMBER }] });
  if (url.endsWith("/calls/dispatch")) return Response.json({ success: true, status: "dispatched", requestId: 3166940 });
  return Response.json({ error: "not_found" }, { status: 404 });
}) as unknown as typeof fetch);
const voice: Omit<VoiceConfig, "providers"> = { telephony: [telephony, telnyx, omnidimension, vonage], stt, tts, publicUrl: PUBLIC, secret: TOKEN, limits: { idleMs: 60_000, maxCallMs: 600_000, replyWaitMs: 500 } };

// ---- Helpers ----

type Headers = Record<string, string>;
const call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: object, headers: Headers = adminOf(orgA)) =>
  app.inject({ method, url, headers, payload });

/** A webhook from Twilio, signed like Twilio signs it. */
const webhook = (path: string, params: Record<string, string>, signature = twilioSignature(TOKEN, PUBLIC + path, params)) =>
  app.inject({
    method: "POST",
    url: path,
    headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature },
    payload: new URLSearchParams(params).toString(),
  });

const until = async (ok: () => boolean | Promise<boolean>, what: string, ms = 3000) => {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(10);
  }
};

/** Twilio's side of one call's media stream. */
async function phoneCall(callSid: string, twiml: string) {
  const callId = /name="callId" value="([^"]+)"/.exec(twiml)?.[1] ?? "";
  const token = /name="token" value="([^"]+)"/.exec(twiml)?.[1] ?? "";
  const socket: WebSocket = await app.injectWS("/voice/twilio/stream");
  const got: { event: string; media?: { payload: string }; mark?: { name: string } }[] = [];
  let closed = false;
  socket.on("message", (data) => got.push(JSON.parse(data.toString())));
  socket.on("close", () => (closed = true));
  const echoed = new Set<string>();
  const sendJson = (m: object) => socket.send(JSON.stringify(m));
  sendJson({ event: "connected", protocol: "Call", version: "1.0.0" });
  sendJson({
    event: "start",
    sequenceNumber: "1",
    streamSid: "MZ1",
    start: {
      accountSid: "ACtest",
      streamSid: "MZ1",
      callSid,
      tracks: ["inbound"],
      mediaFormat: { encoding: "audio/x-mulaw", sampleRate: 8000, channels: 1 },
      customParameters: { callId, token },
    },
  });
  return {
    callId,
    got,
    closed: () => closed,
    /** Everything the caller has been sent to hear, in order. */
    heard: () =>
      got
        .filter((m) => m.event === "media")
        .map((m) => Buffer.from(m.media?.payload ?? "", "base64").toString())
        .join(" "),
    /** Twilio reports that buffered audio finished playing. */
    playAll() {
      for (const m of got)
        if (m.event === "mark" && m.mark && !echoed.has(m.mark.name)) {
          echoed.add(m.mark.name);
          sendJson({ event: "mark", sequenceNumber: "9", streamSid: "MZ1", mark: { name: m.mark.name } });
        }
    },
    audio: (bytes: string) =>
      sendJson({ event: "media", streamSid: "MZ1", media: { track: "inbound", chunk: "1", timestamp: "5", payload: Buffer.from(bytes).toString("base64") } }),
    hangUp: () => sendJson({ event: "stop", sequenceNumber: "10", streamSid: "MZ1", stop: { accountSid: "ACtest", callSid } }),
    socket,
  };
}

const inbound = async (callSid: string, from = CALLER, to = NUMBER) => {
  const res = await webhook("/voice/twilio/inbound", { CallSid: callSid, From: from, To: to, CallStatus: "ringing", AccountSid: "ACtest" });
  assert.equal(res.statusCode, 200, res.payload);
  return res.payload;
};
const transcript = async (callId: string) =>
  (await call("GET", `/workspaces/${ws}/calls/${callId}`, undefined, memberOf(orgA))).json<CallDetail>().transcript;
/** The caller listens to the whole greeting (Twilio echoes its marks) before saying anything. */
const greeted = (phone: Awaited<ReturnType<typeof phoneCall>>) =>
  until(async () => (phone.playAll(), (await transcript(phone.callId)).length >= 1), "the greeting to finish");

before(async () => {
  // Numbers and call ids are unique across organizations: test organizations left by a run stopped before its cleanup
  // would block this one. Only test organizations holding this file's numbers are removed (with their calls).
  await prisma.organization.deleteMany({ where: { id: { startsWith: "org_test_" }, phoneNumbers: { some: { number: { in: [NUMBER, "+15550002222"] } } } } });
  app = await buildApp({ authenticate: headerAuth, provider: model, logger: false, voice });
  await app.ready();
  const workspaceOf = async (org: string) => (await call("GET", "/workspaces", undefined, adminOf(org))).json<Workspace[]>()[0]?.id ?? "";
  ws = await workspaceOf(orgA);
  wsB = await workspaceOf(orgB);
  const create = async (name: string) =>
    (await call("POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig(TZ), name, role: "Sales assistant" })).json<EmployeeDetail>().id;
  ava = await create("Ava");
  draft = await create("Draft");
  assert.equal((await call("POST", `/workspaces/${ws}/employees/${ava}/publish`, { version: 1 })).statusCode, 200);
  assert.equal((await call("PUT", `/workspaces/${ws}/employees/${ava}/tools`, { tools: [{ name: "calendar_book_meeting" }, { name: "end_call" }] })).statusCode, 200);
  const added = await call("POST", `/workspaces/${ws}/phone-numbers`, { number: NUMBER, employeeId: ava });
  assert.equal(added.statusCode, 201, added.payload);
  assert.equal((await call("POST", `/workspaces/${ws}/phone-numbers`, { number: "+15550002222", employeeId: draft })).statusCode, 201);
});
beforeEach(() => {
  script = [];
  requests = [];
  sttAudio = [];
  synthesized = [];
  placed = [];
  telnyxPlaced = [];
  ended = [];
  transfers = [];
  transferFails = false;
  placeFails = false;
  outSid = undefined;
});
after(async () => {
  // Closing ends any call still open; let those sessions record their end before cleaning up.
  await app.close();
  await sleep(200);
  await deleteOrgs(orgA, orgB);
});

test("a phone call: the customer speaks, STT, the employee runtime with its tools, TTS, the customer hears the answer", async () => {
  const twiml = await inbound("CA1");
  assert.match(twiml, /<Connect><Stream url="wss:\/\/voice\.example\.test\/voice\/twilio\/stream">/);
  const phone = await phoneCall("CA1", twiml);

  // The employee picks up and greets the caller.
  await greeted(phone);
  assert.match(phone.heard(), /Hi, this is Ava\. How can I help you today\?/);

  // The caller's audio goes to speech recognition untouched.
  phone.audio("caller audio bytes");
  await until(() => sttAudio.length === 1, "audio at STT");
  assert.equal(sttAudio[0]?.toString(), "caller audio bytes");

  const date = localTime(new Date(Date.now() + 24 * 3600_000), TZ).slice(0, 10);
  script = [
    (req) => {
      // Same runtime as chat: the employee's instructions, its tools, plus the phone-call style.
      assert.match(req.system, /You are Ava, an AI employee working as: Sales assistant/);
      assert.match(req.system, /phone call, and everything you write is read aloud/);
      assert.ok(req.tools?.some((t) => t.name === "calendar_book_meeting"));
      assert.deepEqual(req.messages, [{ role: "user", content: "Book me a meeting tomorrow at 3 PM." }]);
      return { text: "One moment while I book that.", calls: [{ id: "c1", name: "calendar_book_meeting", input: { title: "Call booking", date, time: "15:00" } }] };
    },
    () => ({ text: "Your meeting is booked for tomorrow at **3 PM**. Anything else?" }),
  ];
  caller?.({ type: "partial", text: "Book me" }); // nobody is talking yet: not a barge-in
  caller?.({ type: "turn", text: "Book me a meeting tomorrow at 3 PM." });
  await until(() => phone.heard().includes("Anything else?"), "the answer");
  assert.match(phone.heard(), /One moment while I book that\. Your meeting is booked for tomorrow at 3 PM\. Anything else\?/);
  assert.ok(!phone.got.some((m) => m.event === "clear"));
  phone.playAll();

  // A second turn continues the same conversation.
  script = [(req) => ({ text: req.messages.length === 3 ? "Goodbye!" : "wrong history" })];
  caller?.({ type: "turn", text: "Thanks, bye." });
  await until(() => phone.heard().includes("Goodbye!"), "the second answer");
  phone.playAll();
  await until(async () => (await transcript(phone.callId)).length === 5, "five transcript lines");

  phone.hangUp();
  await until(async () => (await prisma.call.findUnique({ where: { id: phone.callId } }))?.status === "COMPLETED", "the call to end");
  assert.ok(sttClosed);

  const stored = await prisma.call.findUniqueOrThrow({ where: { id: phone.callId }, include: { participants: true } });
  assert.deepEqual([stored.direction, stored.from, stored.to, stored.providerCallId, stored.streamId], ["INBOUND", CALLER, NUMBER, "CA1", "MZ1"]);
  assert.ok(stored.answeredAt && stored.endedAt);
  assert.deepEqual(stored.participants.map((p) => p.role).sort(), ["CUSTOMER", "EMPLOYEE"]);

  // The conversation is the runtime's, on the voice channel, linked to the caller as a customer.
  const conversation = await prisma.conversation.findUniqueOrThrow({
    where: { id: stored.conversationId ?? "" },
    include: { messages: { orderBy: { createdAt: "asc" } }, customer: { include: { customer: true } } },
  });
  assert.equal(conversation.channel, "voice");
  assert.equal(conversation.customer?.customer.externalId, CALLER);
  assert.deepEqual(
    conversation.messages.map((m) => m.content),
    [
      "Book me a meeting tomorrow at 3 PM.",
      "One moment while I book that.\n\nYour meeting is booked for tomorrow at **3 PM**. Anything else?",
      "Thanks, bye.",
      "Goodbye!",
    ],
  );
  // The tool really ran.
  const event = await prisma.calendarEvent.findFirstOrThrow({ where: { conversationId: conversation.id } });
  assert.equal(localTime(event.startsAt, TZ), `${date} 15:00`);

  assert.deepEqual(
    (await transcript(phone.callId)).map((t) => [t.speaker, t.text]),
    [
      ["EMPLOYEE", "Hi, this is Ava. How can I help you today?"],
      ["CUSTOMER", "Book me a meeting tomorrow at 3 PM."],
      ["EMPLOYEE", "One moment while I book that. Your meeting is booked for tomorrow at 3 PM. Anything else?"],
      ["CUSTOMER", "Thanks, bye."],
      ["EMPLOYEE", "Goodbye!"],
    ],
  );

  // Twilio's final status callback records the billed duration.
  assert.equal((await webhook("/voice/twilio/status", { CallSid: "CA1", CallStatus: "completed", CallDuration: "42" })).statusCode, 204);
  assert.equal((await prisma.call.findUniqueOrThrow({ where: { id: phone.callId } })).durationSec, 42);
});

test("barge-in: the caller talking over the employee stops it, and an unsaved turn is carried into the next", async () => {
  const phone = await phoneCall("CA2", await inbound("CA2"));
  await greeted(phone);

  script = [() => ({ text: "Let me tell you about all of our plans in detail. ", hang: true })];
  caller?.({ type: "turn", text: "Tell me about your plans" });
  await until(() => phone.heard().includes("Let me tell you"), "the employee to start talking");

  // Real words while the employee talks: stop the audio, abandon the reply.
  caller?.({ type: "partial", text: "wait" });
  await until(() => phone.got.some((m) => m.event === "clear"), "a clear message");

  script = [(req) => ({ text: req.messages.at(-1)?.role === "user" ? "Enterprise is 499 dollars a month." : "?" })];
  caller?.({ type: "turn", text: "actually just the enterprise price" });
  await until(() => phone.heard().includes("499 dollars"), "the new answer");
  // The cut-off turn was never saved, so what the caller said then is part of this turn.
  assert.deepEqual(requests.at(-1)?.messages.at(-1), {
    role: "user",
    content: "Tell me about your plans actually just the enterprise price",
  });
  phone.playAll();
  await until(async () => (await transcript(phone.callId)).some((t) => t.text.includes("499")), "the transcript");
  const lines = await transcript(phone.callId);
  assert.deepEqual(
    lines.filter((t) => t.speaker === "EMPLOYEE").map((t) => [t.text, t.interrupted]),
    [
      ["Hi, this is Ava. How can I help you today?", false],
      ["Let me tell you about all of our plans in detail.", true],
      ["Enterprise is 499 dollars a month.", false],
    ],
  );
  phone.hangUp();
  await until(() => sttClosed, "the call to end");
});

test("error recovery: a failed reply is apologised for, lost speech recognition ends the call politely, bad streams are refused", async () => {
  const phone = await phoneCall("CA3", await inbound("CA3"));
  await greeted(phone);

  script = [() => ({ fail: true })];
  caller?.({ type: "turn", text: "Hello?" });
  await until(() => phone.heard().includes("Sorry, I had trouble with that"), "the apology");
  phone.playAll();

  caller?.({ type: "error", error: new Error("lost") });
  await until(() => phone.heard().includes("trouble hearing you"), "the goodbye");
  // Twilio plays it, then the employee hangs up.
  await until(() => (phone.playAll(), ended.includes("CA3")), "the hang-up");
  phone.hangUp();

  // A stream without a valid token is closed at once (Twilio then plays the fallback and hangs up).
  const twiml = (await inbound("CA4")).replace(/name="token" value="[^"]+"/, 'name="token" value="forged"');
  const forged = await phoneCall("CA4", twiml);
  await until(() => forged.closed(), "the forged stream to be closed");
  assert.equal(forged.heard(), "");
});

test("a model that never answers: the turn is given up after the reply wait and the caller hears the apology", async () => {
  const phone = await phoneCall("CA-stall", await inbound("CA-stall"));
  await greeted(phone);

  script = [() => ({ hang: true })]; // no text, ever: an unreachable or queued model
  caller?.({ type: "turn", text: "Hello?" });
  await until(() => phone.heard().includes("Sorry, I had trouble with that"), "the apology");
  assert.ok(requests.at(-1)?.signal.aborted, "the stalled request is cancelled");

  // The call goes on: the next turn is answered.
  phone.playAll();
  script = [() => ({ text: "Yes, I can hear you now." })];
  caller?.({ type: "turn", text: "Can you hear me?" });
  await until(() => phone.heard().includes("I can hear you now"), "the next answer");
  phone.hangUp();
});

test("a number's greeting: admins change it, members and other organizations cannot, and the next call opens with it", async () => {
  const n = (await call("GET", `/workspaces/${ws}/phone-numbers`)).json<PhoneNumberInfo[]>().find((x) => x.number === NUMBER);
  assert.ok(n);
  const path = `/workspaces/${ws}/phone-numbers/${n.id}`;
  const custom = "Welcome to Acme, this is {name}.";
  assert.equal((await call("PATCH", path, { greeting: custom }, memberOf(orgA))).statusCode, 403);
  assert.equal((await call("PATCH", `/workspaces/${wsB}/phone-numbers/${n.id}`, { greeting: custom }, adminOf(orgB))).statusCode, 404);
  assert.equal((await call("PATCH", path, { greeting: "" })).statusCode, 400);

  const saved = await call("PATCH", path, { greeting: custom });
  assert.equal(saved.statusCode, 200, saved.payload);
  assert.equal(saved.json<PhoneNumberInfo>().greeting, custom);
  const phone = await phoneCall("CA-greet", await inbound("CA-greet"));
  await until(() => phone.heard().includes("Welcome to Acme, this is Ava."), "the custom greeting");
  phone.hangUp();

  // null: back to the default (said in the employee's language).
  const reset = await call("PATCH", path, { greeting: null });
  assert.equal(reset.json<PhoneNumberInfo>().greeting, DEFAULT_INBOUND_GREETING);
});

test("a stream starts only on its call's own provider", async () => {
  // A browser call's token opened on the Twilio stream route is refused: no session, no state change, nothing billed.
  const web = await prisma.call.create({
    data: { organizationId: orgA, workspaceId: ws, employeeId: ava, employeeVersion: 1, direction: "INBOUND", status: "RINGING", greeting: "", from: "web:visitor", to: "web", provider: "web" },
  });
  const token = createHmac("sha256", TOKEN).update(`stream:${web.id}`).digest("hex");
  const crossed = await phoneCall(`web:${web.id}`, `name="callId" value="${web.id}" name="token" value="${token}"`);
  await until(() => crossed.closed(), "the cross-provider stream to be closed");
  await sleep(200);
  assert.equal(crossed.heard(), "");
  assert.equal((await prisma.call.findUniqueOrThrow({ where: { id: web.id } })).status, "RINGING");
  assert.equal(await prisma.aiUsage.count({ where: { requestId: web.id, providerType: "telephony" } }), 0);
});

test("a phone call that has ended cannot be reopened by replaying its stream start", async () => {
  const twiml = await inbound("CA-replay");
  const phone = await phoneCall("CA-replay", twiml);
  await greeted(phone);
  phone.hangUp();
  await until(async () => (await prisma.call.findUniqueOrThrow({ where: { id: phone.callId } })).status === "COMPLETED", "the call to end");
  const replay = await phoneCall("CA-replay", twiml);
  await until(() => replay.closed(), "the replayed stream to be closed");
  await sleep(200);
  assert.equal(replay.heard(), "");
  assert.equal((await prisma.call.findUniqueOrThrow({ where: { id: phone.callId } })).status, "COMPLETED");
});

/** A published employee on its own number, with its call settings written straight to the version (below the API's minimums, to keep tests quick). */
async function employeeWithCalls(name: string, number: string, calls: object) {
  const id = (await call("POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig(TZ), name, role: "Sales assistant" })).json<EmployeeDetail>().id;
  assert.equal((await call("POST", `/workspaces/${ws}/employees/${id}/publish`, { version: 1 })).statusCode, 200);
  await prisma.aiEmployeeVersion.updateMany({ where: { employeeId: id }, data: { calls } });
  assert.equal((await call("POST", `/workspaces/${ws}/phone-numbers`, { number, employeeId: id })).statusCode, 201);
}

test("silence: the check-in comes after the prompt delay, the hang-up a hang-up delay after the check-in has played", async () => {
  await employeeWithCalls("Timer", "+15550005001", { ...defaultCallSettings(), silencePromptSec: 1, silenceHangUpSec: 2 });
  const phone = await phoneCall("CA5", await inbound("CA5", CALLER, "+15550005001"));
  await greeted(phone);
  await until(() => (phone.playAll(), phone.heard().includes("Are you still there?")), "the check-in");
  const played = Date.now();
  await sleep(1200);
  phone.playAll();
  assert.ok(!phone.heard().includes("end the call now") && !ended.includes("CA5"), "no hang-up before the hang-up delay");
  await until(() => (phone.playAll(), phone.heard().includes("end the call now")), "the goodbye");
  assert.ok(Date.now() - played >= 1900, "the goodbye waited the full hang-up delay");
  await until(() => (phone.playAll(), ended.includes("CA5")), "the hang-up");
  phone.hangUp();
});

test("max call length: the employee's own limit applies when it is below the platform ceiling", async () => {
  await employeeWithCalls("Short", "+15550005002", { ...defaultCallSettings(), maxCallMinutes: 1 });
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const phone = await phoneCall("CA5b", await inbound("CA5b", CALLER, "+15550005002"));
    await greeted(phone);
    mock.timers.tick(59_999);
    await sleep(50);
    phone.playAll();
    assert.ok(!phone.heard().includes("time limit"), "not yet at 59.999 s");
    mock.timers.tick(1);
    await until(() => (phone.playAll(), phone.heard().includes("time limit")), "the time-limit line");
    await until(() => (phone.playAll(), ended.includes("CA5b")), "the hang-up");
    phone.hangUp();
  } finally {
    mock.timers.reset();
  }
});

/** Places a call from the employee on `number` with Twilio call id `sid`. */
async function placeFrom(number: string, sid: string) {
  const { employeeId } = await prisma.phoneNumber.findUniqueOrThrow({ where: { number } });
  outSid = sid;
  const res = await call("POST", `/workspaces/${ws}/employees/${employeeId}/calls`, { to: "+15551230000" });
  assert.equal(res.statusCode, 201, res.payload);
  return { request: placed.at(-1)!, callId: res.json<CallSummary>().id, sid };
}
const rowOf = (callId: string) => prisma.call.findUniqueOrThrow({ where: { id: callId } });
/** The callee picks up: the stream starts and its session runs. */
async function answer(placedCall: Awaited<ReturnType<typeof placeFrom>>) {
  const phone = await phoneCall(placedCall.sid, real.connectToStream("wss://x", placedCall.request.parameters));
  await until(async () => (await rowOf(placedCall.callId)).status === "IN_PROGRESS", "the session to start");
  return phone;
}
/** Hangs up and waits for the session to record the end (before timers are mocked, its real timers must be cleared). */
async function finishCall(phone: Awaited<ReturnType<typeof phoneCall>>) {
  phone.hangUp();
  await until(async () => (await rowOf(phone.callId)).status === "COMPLETED", "the call to end");
}
/** Twilio's asynchronous answering machine result for a placed call. */
const amd = (callId: string, sid: string, answeredBy: string) =>
  webhook(`/voice/twilio/amd?callId=${callId}`, { CallSid: sid, AnsweredBy: answeredBy, AccountSid: "ACtest" });
const ending = (callId: string) => prisma.call.findUniqueOrThrow({ where: { id: callId }, select: { answeredBy: true, endReason: true } });
const OUTBOUND_GREETING = "Is now a good time to talk?";

test("voicemail hang_up: silent until the result; a machine ends the call with no reply, though its greeting was transcribed", async () => {
  await employeeWithCalls("VmHang", "+15550005101", { ...defaultCallSettings(), voicemail: { action: "hang_up", message: "" } });
  const placedCall = await placeFrom("+15550005101", "CA-VM1");
  assert.equal(placedCall.request.machineDetection?.callbackUrl, `${PUBLIC}/voice/twilio/amd?callId=${placedCall.callId}`);
  assert.equal((await rowOf(placedCall.callId)).machineDetection, true);
  const phone = await answer(placedCall);
  caller?.({ type: "turn", text: "Please leave a message after the tone." });
  await sleep(150);
  assert.equal(phone.heard(), "", "no greeting before the result");
  assert.equal((await amd(placedCall.callId, "CA-VM1", "machine_end_beep")).statusCode, 204);
  await until(() => ended.includes("CA-VM1"), "the hang-up");
  assert.deepEqual(await ending(placedCall.callId), { answeredBy: "machine", endReason: "voicemail" });
  assert.equal(requests.length, 0, "no reply is generated");
  assert.equal(phone.heard(), "");
  assert.deepEqual((await transcript(placedCall.callId)).map((t) => [t.speaker, t.text]), [["CUSTOMER", "Please leave a message after the tone."]]);
  await finishCall(phone);
});

test("voicemail leave_message: the filled message is spoken and kept in the transcript, then the call ends", async () => {
  await employeeWithCalls("VmMsg", "+15550005102", { ...defaultCallSettings(), voicemail: { action: "leave_message", message: "Hi {name}, call us back" } });
  const placedCall = await placeFrom("+15550005102", "CA-VM2");
  const phone = await answer(placedCall);
  // DetectMessageEnd: Twilio's single result already comes after the beep.
  await amd(placedCall.callId, "CA-VM2", "machine_end_beep");
  await until(() => phone.heard().includes("Hi VmMsg, call us back"), "the message");
  assert.ok(!phone.heard().includes(OUTBOUND_GREETING), "a machine is not greeted");
  assert.ok(!ended.includes("CA-VM2"), "not hung up before the message has played");
  await until(() => (phone.playAll(), ended.includes("CA-VM2")), "the hang-up");
  assert.deepEqual(await ending(placedCall.callId), { answeredBy: "machine", endReason: "message_left" });
  await until(async () => (await transcript(placedCall.callId)).some((t) => t.speaker === "EMPLOYEE" && t.text === "Hi VmMsg, call us back"), "the message in the transcript");
  assert.equal(requests.length, 0);
  await finishCall(phone);
});

test("voicemail leave_message: a result before the beep waits for a later end-of-message result, or 30 s at most", async () => {
  await employeeWithCalls("VmWait", "+15550005103", { ...defaultCallSettings(), voicemail: { action: "leave_message", message: "Hi {name}, call us back" } });
  const first = await placeFrom("+15550005103", "CA-VM3");
  const firstPhone = await answer(first);
  await amd(first.callId, "CA-VM3", "machine_start");
  await sleep(200);
  assert.ok(!firstPhone.heard().includes("call us back"), "waits for the beep");
  await amd(first.callId, "CA-VM3", "machine_end_silence");
  await until(() => firstPhone.heard().includes("Hi VmWait, call us back"), "the message after the beep");
  await finishCall(firstPhone);

  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const second = await placeFrom("+15550005103", "CA-VM4");
    const phone = await answer(second);
    await amd(second.callId, "CA-VM4", "machine_start");
    mock.timers.tick(29_999);
    await sleep(50);
    assert.ok(!phone.heard().includes("call us back"), "not yet at 29.999 s");
    mock.timers.tick(1);
    await until(() => phone.heard().includes("Hi VmWait, call us back"), "the message after 30 s");
    await until(() => (phone.playAll(), ended.includes("CA-VM4")), "the hang-up");
    assert.deepEqual(await ending(second.callId), { answeredBy: "machine", endReason: "message_left" });
    await finishCall(phone);
  } finally {
    mock.timers.reset();
  }
});

test("voicemail: a person answers: greeting, held speech joins the first turn; a later machine result is stored but ignored", async () => {
  await employeeWithCalls("VmLate", "+15550005104", { ...defaultCallSettings(), voicemail: { action: "hang_up", message: "" } });
  const placedCall = await placeFrom("+15550005104", "CA-VM5");
  const phone = await answer(placedCall);
  caller?.({ type: "turn", text: "Hello?" });
  await sleep(150);
  assert.equal(phone.heard(), "");
  assert.equal(requests.length, 0, "no reply during the hold");
  await amd(placedCall.callId, "CA-VM5", "human");
  await until(() => phone.heard().includes(OUTBOUND_GREETING), "the greeting");
  phone.playAll();
  caller?.({ type: "turn", text: "Who is this?" });
  await until(() => phone.heard().includes("OK."), "the reply");
  assert.deepEqual(requests.at(-1)?.messages.at(-1), { role: "user", content: "Hello? Who is this?" });
  phone.playAll();
  await until(async () => (await transcript(placedCall.callId)).length >= 4, "the saved turn");
  await amd(placedCall.callId, "CA-VM5", "machine_end_beep");
  await sleep(200);
  assert.ok(!ended.includes("CA-VM5"), "the call goes on");
  assert.deepEqual(await ending(placedCall.callId), { answeredBy: "machine", endReason: null });
  await finishCall(phone);
});

test("ambient: nothing during the voicemail hold; then 20 ms frames with the speech in them, ambient between, all recorded", async () => {
  await employeeWithCalls("Amb", "+15550005110", { ...defaultCallSettings(), ambient: "room", ambientVolume: 0, voicemail: { action: "hang_up", message: "" } });
  const { employeeId } = await prisma.phoneNumber.findUniqueOrThrow({ where: { number: "+15550005110" } });
  await prisma.aiEmployee.update({ where: { id: employeeId }, data: { recordCalls: true } });
  const placedCall = await placeFrom("+15550005110", "CA-AMB");
  const phone = await answer(placedCall);
  await sleep(150);
  assert.equal(phone.got.filter((m) => m.event === "media").length, 0, "a machine being detected hears nothing");
  await amd(placedCall.callId, "CA-AMB", "human");
  const media = () => phone.got.filter((m) => m.event === "media").map((m) => Buffer.from(m.media?.payload ?? "", "base64"));
  // Volume 0 keeps the speech bytes as they were, so the text can be read back.
  await until(() => Buffer.concat(media()).includes(OUTBOUND_GREETING), "the greeting");
  assert.ok(media().every((f) => f.length === 160), "paced 160-byte frames");
  // The whole greeting is heard (every mark echoed) before the hang-up. The fake phone sends no caller audio, so the
  // recorder's clock stays at 0 and a hang-up mid-greeting would cut all of the employee's audio as never heard.
  await greeted(phone);
  const after = media().length;
  await sleep(200);
  assert.ok(media().length >= after + 5, "frames keep coming while nobody speaks");
  await finishCall(phone);
  const sent = media().length;
  await sleep(100);
  assert.equal(media().length, sent, "the ambient stops when the call ends");
  await until(async () => (await prisma.callRecording.count({ where: { callId: placedCall.callId } })) === 1, "the recording to be saved");
  const recording = await prisma.callRecording.findUniqueOrThrow({ where: { callId: placedCall.callId } });
  assert.ok(Buffer.from(recording.content!).includes(OUTBOUND_GREETING), "the recording has what the caller heard");
  assert.ok(Buffer.from(recording.content!).includes("This call is recorded."), "and the notice that it is recorded");
  await prisma.aiEmployee.update({ where: { id: employeeId }, data: { recordCalls: false } });
});

test("voicemail: with no result in 35 s the call goes on as with a person", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const placedCall = await placeFrom("+15550005101", "CA-VM6");
    const phone = await answer(placedCall);
    mock.timers.tick(34_999);
    await sleep(50);
    assert.equal(phone.heard(), "", "silent at 34.999 s");
    mock.timers.tick(1);
    await until(() => phone.heard().includes(OUTBOUND_GREETING), "the greeting at 35 s");
    await finishCall(phone);
  } finally {
    mock.timers.reset();
  }
});

test("voicemail: a result stored before the stream started is acted on when it starts", async () => {
  const placedCall = await placeFrom("+15550005101", "CA-VM7");
  assert.equal((await amd(placedCall.callId, "CA-VM7", "machine_end_beep")).statusCode, 204);
  const phone = await phoneCall("CA-VM7", real.connectToStream("wss://x", placedCall.request.parameters));
  await until(() => ended.includes("CA-VM7"), "the hang-up");
  assert.deepEqual(await ending(placedCall.callId), { answeredBy: "machine", endReason: "voicemail" });
  assert.equal(phone.heard(), "");
  await finishCall(phone);
});

test("inbound webhooks: signatures are checked, unknown numbers and unpublished employees are turned away, retries make one call", async () => {
  const params = { CallSid: "CA6", From: CALLER, To: NUMBER, CallStatus: "ringing" };
  assert.equal((await webhook("/voice/twilio/inbound", params, "bad-signature")).statusCode, 403);
  // Signed for another URL.
  assert.equal((await webhook("/voice/twilio/inbound", params, twilioSignature(TOKEN, `${PUBLIC}/other`, params))).statusCode, 403);

  assert.match(await inbound("CA7", CALLER, "+15559999999"), /<Say>This number is not in service\.<\/Say><Hangup\/>/);
  assert.match(await inbound("CA8", CALLER, "+15550002222"), /no one is available/);

  await inbound("CA6");
  await inbound("CA6");
  assert.equal(await prisma.call.count({ where: { providerCallId: "CA6" } }), 1);
});

test("outbound calls: placed through the employee's number, status callbacks move the state", async () => {
  const res = await call("POST", `/workspaces/${ws}/employees/${ava}/calls`, { to: "+15551234567" });
  assert.equal(res.statusCode, 201, res.payload);
  const placedCall = res.json<CallSummary>();
  assert.deepEqual([placedCall.direction, placedCall.status, placedCall.from, placedCall.to], ["OUTBOUND", "QUEUED", NUMBER, "+15551234567"]);
  const [request] = placed;
  assert.equal(request?.streamUrl, "wss://voice.example.test/voice/twilio/stream");
  assert.equal(request?.statusCallbackUrl, `${PUBLIC}/voice/twilio/status?callId=${placedCall.id}`);
  assert.equal(request?.parameters.callId, placedCall.id);
  assert.equal(request?.machineDetection, undefined, "voicemail action continue: no detection");
  assert.equal((await prisma.call.findUniqueOrThrow({ where: { id: placedCall.id } })).machineDetection, false);

  await webhook("/voice/twilio/status", { CallSid: "CA-out-1", CallStatus: "ringing" });
  assert.equal((await prisma.call.findUniqueOrThrow({ where: { id: placedCall.id } })).status, "RINGING");

  // The callee answers: the stream starts and the employee opens with the outbound greeting.
  const phone = await phoneCall("CA-out-1", real.connectToStream("wss://x", request?.parameters ?? {}));
  await greeted(phone);
  assert.match(phone.heard(), /Is now a good time to talk\?/);
  phone.hangUp();
  await until(async () => (await prisma.call.findUniqueOrThrow({ where: { id: placedCall.id } })).status === "COMPLETED", "the end");

  assert.equal((await call("POST", `/workspaces/${ws}/employees/${ava}/calls`, { to: "+15551234567" }, memberOf(orgA))).statusCode, 403);
  assert.equal((await call("POST", `/workspaces/${ws}/employees/${draft}/calls`, { to: "+15551234567" })).statusCode, 409);
  assert.equal((await call("POST", `/workspaces/${ws}/employees/${ava}/calls`, { to: "555-1234" })).statusCode, 400);
  placeFails = true;
  const failed = await call("POST", `/workspaces/${ws}/employees/${ava}/calls`, { to: "+15551234567" });
  assert.equal(failed.statusCode, 502);
  assert.match(failed.payload, /unverified number/);
  assert.equal(await prisma.call.count({ where: { organizationId: orgA, status: "FAILED" } }), 1);
});

test("phone numbers and calls: admins configure, members read, other organizations see nothing", async () => {
  assert.equal((await call("POST", `/workspaces/${ws}/phone-numbers`, { number: NUMBER, employeeId: ava })).statusCode, 409);
  assert.equal((await call("POST", `/workspaces/${ws}/phone-numbers`, { number: "+15550003333", employeeId: ava }, memberOf(orgA))).statusCode, 403);
  assert.equal((await call("POST", `/workspaces/${wsB}/phone-numbers`, { number: "+15550004444", employeeId: ava }, adminOf(orgB))).statusCode, 404);
  assert.equal((await call("GET", `/workspaces/${ws}/phone-numbers`, undefined, memberOf(orgA))).json<unknown[]>().length, 9);

  const calls = (await call("GET", `/workspaces/${ws}/calls?employeeId=${ava}&limit=100`, undefined, memberOf(orgA))).json<CallPage>().data;
  assert.ok(calls.length >= 5);
  assert.equal((await call("GET", `/workspaces/${ws}/calls/${calls[0]?.id}`, undefined, memberOf(orgB))).statusCode, 404);
  assert.deepEqual((await call("GET", `/workspaces/${wsB}/calls`, undefined, memberOf(orgB))).json<CallPage>().data, []);

  // Without telephony configured, voice routes say what is missing.
  const bare = await buildApp({ authenticate: headerAuth, provider: model, logger: false, voice: { ...voice, telephony: [], publicUrl: null } });
  const res = await bare.inject({ method: "POST", url: `/workspaces/${ws}/employees/${ava}/calls`, headers: adminOf(orgA), payload: { to: "+15551234567" } });
  assert.equal(res.statusCode, 503);
  assert.match(res.payload, /TWILIO_ACCOUNT_SID.*PUBLIC_URL/);
  await bare.close();
});

test("Twilio signatures match Twilio's published example", () => {
  const params = { CallSid: "CA1234567890ABCDE", Caller: "+14158675309", Digits: "1234", From: "+14158675309", To: "+18005551212" };
  assert.equal(twilioSignature("12345", "https://mycompany.com/myapp.php?foo=1&bar=2", params), "RSOYDt4T1cUTdK1PDd93/VVr8B8=");
});

test("speech: text is cut into sentences as it streams, and formatting is not read out", async () => {
  const said: string[] = [];
  const speaker = new Speaker(tts, "en", { audio: (a) => said.push(a.toString()), mark: () => {}, clear: () => {} }, () => {});
  speaker.push("It costs 4.99 dollars. Want");
  speaker.push(" it? Great");
  speaker.end();
  await until(() => said.length === 3, "three sentences");
  assert.deepEqual(said, ["It costs 4.99 dollars.", "Want it?", "Great"]);
  assert.equal(forSpeech("**Book** it at [our site](https://x.y) #now"), "Book it at our site now");
});

test("speech: at most two synthesis requests at once (ElevenLabs' free plan refuses a third), still in order", async () => {
  let open = 0;
  let most = 0;
  const slow = {
    name: "slow",
    // Like ElevenLabs: the request opens when synthesize is called, not when its audio is read.
    synthesize(text: string) {
      most = Math.max(most, ++open);
      const ready = new Promise((resolve) => setTimeout(resolve, 5)).then(() => open--);
      return (async function* () {
        await ready;
        yield Buffer.from(text);
      })();
    },
  } as unknown as typeof tts;
  const said: string[] = [];
  const speaker = new Speaker(slow, "en", { audio: (a) => said.push(a.toString()), mark: () => {}, clear: () => {} }, () => {});
  speaker.push("One. Two. Three. Four. Five.");
  speaker.end();
  await until(() => said.length === 5, "five sentences");
  assert.deepEqual(said, ["One.", "Two.", "Three.", "Four.", "Five."]);
  assert.equal(most, 2);
  // The transcript places the line when the caller started hearing it.
  assert.ok(speaker.firstAudioAt !== null && speaker.firstAudioAt <= Date.now());
});

test("Telnyx: a number is matched to the account that owns it, webhooks need the token, calls stream in Telnyx's format", async () => {
  const added = await call("POST", `/workspaces/${ws}/phone-numbers`, { number: TELNYX_NUMBER, employeeId: ava });
  assert.equal(added.statusCode, 201, added.payload);
  assert.equal((await prisma.phoneNumber.findUniqueOrThrow({ where: { number: TELNYX_NUMBER } })).provider, "telnyx");
  // A number neither account owns names both refusals.
  const unowned = await call("POST", `/workspaces/${ws}/phone-numbers`, { number: UNOWNED, employeeId: ava });
  assert.equal(unowned.statusCode, 502);
  assert.match(unowned.payload, /Twilio account.*Telnyx account/);

  const telnyxHook = (path: string, params: Record<string, string>, token = telnyxToken) =>
    app.inject({
      method: "POST",
      url: `${path}${path.includes("?") ? "&" : "?"}token=${token}`,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams(params).toString(),
    });
  const params = { CallSid: "v3:in-1", AccountSid: "acct", From: CALLER, To: TELNYX_NUMBER, CallStatus: "ringing" };
  assert.equal((await telnyxHook("/voice/telnyx/inbound", params, "wrong")).statusCode, 403);
  // The number belongs to Telnyx, so a Twilio webhook for it is turned away.
  assert.match((await webhook("/voice/twilio/inbound", params)).payload, /not in service/);
  const answer = await telnyxHook("/voice/telnyx/inbound", params);
  assert.equal(answer.statusCode, 200, answer.payload);
  assert.match(answer.payload, /<Stream url="wss:\/\/voice\.example\.test\/voice\/telnyx\/stream" bidirectionalMode="rtp" bidirectionalCodec="PCMU">/);
  const callId = /name="callId" value="([^"]+)"/.exec(answer.payload)?.[1] ?? "";
  const token = /name="token" value="([^"]+)"/.exec(answer.payload)?.[1] ?? "";
  assert.equal((await prisma.call.findUniqueOrThrow({ where: { id: callId } })).provider, "telnyx");

  // Telnyx's side of the media stream.
  const socket: WebSocket = await app.injectWS("/voice/telnyx/stream");
  const got: { event: string; stream_id?: string; media?: { payload: string } }[] = [];
  socket.on("message", (data) => got.push(JSON.parse(data.toString())));
  const send = (m: object) => socket.send(JSON.stringify(m));
  send({ event: "connected", version: "1.0.0" });
  send({ event: "start", sequence_number: "1", stream_id: "st-1", start: { call_control_id: "v3:in-1", custom_parameters: { callId, token } } });
  const heard = () => got.map((m) => Buffer.from(m.media?.payload ?? "", "base64").toString()).join(" ");
  await until(() => /How can I help you today\?/.test(heard()), "the greeting");
  assert.ok(got.every((m) => m.stream_id === undefined));
  send({ event: "stop", sequence_number: "2", stream_id: "st-1", stop: { call_control_id: "v3:in-1" } });
  await until(async () => (await prisma.call.findUniqueOrThrow({ where: { id: callId } })).endedAt !== null, "the end");
  socket.terminate();

  // Outbound from the Telnyx number: Telnyx gives no call id, the first status callback supplies it.
  const number = await prisma.phoneNumber.findUniqueOrThrow({ where: { number: TELNYX_NUMBER } });
  const res = await call("POST", `/workspaces/${ws}/employees/${ava}/calls`, { to: "+15551234567", phoneNumberId: number.id });
  assert.equal(res.statusCode, 201, res.payload);
  const out = res.json<CallSummary>();
  assert.equal(telnyxPlaced.length, 1);
  assert.equal(placed.length, 0);
  assert.equal(telnyxPlaced[0]?.statusCallbackUrl, `${PUBLIC}/voice/telnyx/status?callId=${out.id}`);
  assert.equal((await telnyxHook(`/voice/telnyx/status?callId=${out.id}`, { CallSid: "v3:out-1", CallStatus: "ringing" }, "wrong")).statusCode, 403);
  assert.equal((await telnyxHook(`/voice/telnyx/status?callId=${out.id}`, { CallSid: "v3:out-1", CallStatus: "ringing" })).statusCode, 204);
  let row = await prisma.call.findUniqueOrThrow({ where: { id: out.id } });
  assert.deepEqual([row.provider, row.providerCallId, row.status], ["telnyx", "v3:out-1", "RINGING"]);
  await telnyxHook(`/voice/telnyx/status?callId=${out.id}`, { CallSid: "v3:out-1", CallStatus: "no-answer", CallDuration: "0" });
  row = await prisma.call.findUniqueOrThrow({ where: { id: out.id } });
  assert.deepEqual([row.status, row.durationSec], ["NO_ANSWER", 0]);
});

test("OmniDimension: its agent places the call; the signed post-call webhook brings status, transcript, summary and recording", async () => {
  await prisma.aiEmployee.update({ where: { id: ava }, data: { recordCalls: true } });
  const added = await call("POST", `/workspaces/${ws}/phone-numbers`, { number: OMNI_NUMBER, employeeId: ava });
  assert.equal(added.statusCode, 201, added.payload);
  const number = await prisma.phoneNumber.findUniqueOrThrow({ where: { number: OMNI_NUMBER } });
  assert.deepEqual([number.provider, number.providerNumberId], ["omnidimension", "23"]);

  omniRequests = [];
  const res = await call("POST", `/workspaces/${ws}/employees/${ava}/calls`, { to: CALLER, phoneNumberId: number.id, context: LEAD });
  assert.equal(res.statusCode, 201, res.payload);
  const out = res.json<CallSummary>();
  const dispatch = omniRequests.find((r) => r.url === "https://omni.test/api/v1/calls/dispatch")?.body;
  assert.ok(dispatch);
  assert.deepEqual([dispatch.agent_id, dispatch.to_number, dispatch.from_number_id, dispatch.metadata], [42, CALLER, 23, { callId: out.id }]);
  assert.equal(dispatch.call_context.employee_name, "Ava");
  assert.deepEqual([dispatch.call_context.customer_name, dispatch.call_context.location, dispatch.call_context.budget], ["Rishabh", "Mumbai", "2 Cr"]);
  const hook = new URL(dispatch.__post_call_actions.webhook.url);
  assert.equal(`${hook.origin}${hook.pathname}`, `${PUBLIC}/voice/omnidimension/status`);
  assert.equal(hook.searchParams.get("callId"), out.id);
  assert.equal((await prisma.call.findUniqueOrThrow({ where: { id: out.id } })).providerCallId, "omnidimension:3166940");
  assert.equal(placed.length + telnyxPlaced.length, 0);

  const report = {
    call_id: 7651752,
    call_request_id: 3166940,
    call_status: "completed",
    call_duration: 42,
    start_time: "2026-11-23 10:00:00",
    recording_url: "https://backend.omnidim.io/recordings/7651752.mp3",
    call_report: {
      summary: "Wants a demo on Friday.",
      interactions: [
        { sequence: 1, user_query: "", bot_response: "Hi, this is Ava.", time: "2026-11-23 10:00:01" },
        { sequence: 2, user_query: "I'd like a demo on Friday.", bot_response: "Booked for Friday.", time: "2026-11-23 10:00:10" },
      ],
    },
  };
  const post = (url: URL) =>
    app.inject({ method: "POST", url: url.pathname + url.search, headers: { "content-type": "application/json" }, payload: JSON.stringify(report) });
  const forged = new URL(hook);
  forged.searchParams.set("sig", "0".repeat(64));
  assert.equal((await post(forged)).statusCode, 403);
  assert.equal((await post(hook)).statusCode, 204);
  assert.equal((await post(hook)).statusCode, 204); // OmniDimension retries: nothing is saved twice

  const row = await prisma.call.findUniqueOrThrow({ where: { id: out.id }, include: { transcript: true } });
  assert.deepEqual([row.status, row.durationSec], ["COMPLETED", 42]);
  assert.equal(row.transcript.length, 3);
  assert.ok(row.conversationId);
  const messages = await prisma.conversationMessage.findMany({ where: { conversationId: row.conversationId }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(
    messages.map((m) => [m.role, m.content]),
    [
      ["ASSISTANT", "Hi, this is Ava."],
      ["USER", "I'd like a demo on Friday."],
      ["ASSISTANT", "Booked for Friday."],
    ],
  );
  const conversation = await prisma.customerConversation.findUniqueOrThrow({ where: { conversationId: row.conversationId } });
  assert.deepEqual([conversation.customerId, conversation.summary], [row.customerId, "Wants a demo on Friday."]);
  assert.equal((await call("GET", `/workspaces/${ws}/calls/${out.id}`, undefined, memberOf(orgA))).json<CallDetail>().summary, "Wants a demo on Friday.");

  // The recording is copied from OmniDimension in the background and served in its own format.
  await until(async () => (await prisma.callRecording.count({ where: { callId: out.id } })) === 1, "OmniDimension recording saved");
  const downloads = omniRequests.filter((r) => r.url.endsWith("/7651752.mp3"));
  assert.deepEqual(downloads.map((r) => r.auth), ["Bearer omni-test-key"]); // retried webhook: fetched once
  const audio = await call("GET", `/workspaces/${ws}/calls/${out.id}/recording`);
  assert.equal(audio.statusCode, 200);
  assert.equal(audio.headers["content-type"], "audio/mpeg");
  assert.deepEqual(audio.rawPayload, OMNI_RECORDING);
  await prisma.aiEmployee.update({ where: { id: ava }, data: { recordCalls: false } });
});

test("end_call hangs up after the goodbye is spoken", async () => {
  const phone = await phoneCall("CA-E1", await inbound("CA-E1"));
  await greeted(phone);
  script = [
    () => ({ text: "Goodbye, take care.", calls: [{ id: "e1", name: "end_call", input: {} }] }),
    () => ({ text: " Bye." }),
  ];
  caller?.({ type: "turn", text: "That is all, thanks." });
  await until(() => phone.heard().includes("Bye."), "the goodbye");
  assert.ok(!ended.includes("CA-E1"), "not hung up before the audio has played");
  phone.playAll();
  await until(() => ended.includes("CA-E1"), "the hang-up");
  assert.equal(ended.filter((id) => id === "CA-E1").length, 1);
  phone.hangUp();
});

test("end_call does not hang up on a caller who talks over the goodbye", async () => {
  const phone = await phoneCall("CA-E2", await inbound("CA-E2"));
  await greeted(phone);
  script = [() => ({ text: "Goodbye, take care.", calls: [{ id: "e2", name: "end_call", input: {} }] }), () => ({ text: " Bye." })];
  caller?.({ type: "turn", text: "That is all, thanks." });
  await until(() => phone.heard().includes("Bye."), "the goodbye");
  caller?.({ type: "partial", text: "wait" });
  await until(() => phone.got.some((m) => m.event === "clear"), "a clear message");
  phone.playAll();
  await sleep(500); // long enough for a hang-up to have happened
  assert.ok(!ended.includes("CA-E2"));
  phone.hangUp();
});

test("live transfer: a handoff on a call puts the caller through to a person, with status, fallback and an audit row", async () => {
  const LINE = "+15550006001";
  const TEAM = "+15550006002";
  const config = defaultEmployeeConfig(TZ);
  const created = await call("POST", `/workspaces/${ws}/employees`, {
    ...config,
    name: "Tia",
    role: "Support",
    escalation: { ...config.escalation, enabled: true, contactEmail: "team@example.test", transferNumber: TEAM },
  });
  assert.equal(created.statusCode, 201, created.payload);
  const tia = created.json<EmployeeDetail>().id;
  assert.equal((await call("POST", `/workspaces/${ws}/employees/${tia}/publish`, { version: 1 })).statusCode, 200);
  assert.equal((await call("POST", `/workspaces/${ws}/phone-numbers`, { number: LINE, employeeId: tia })).statusCode, 201);
  const dialed = (status: string, duration?: string) => {
    const action = new URL(transfers.at(-1)?.actionUrl ?? "");
    assert.equal(action.origin, PUBLIC);
    return webhook(action.pathname + action.search, { CallSid: transfers.at(-1)?.sid ?? "", DialCallStatus: status, ...(duration && { DialCallDuration: duration }) });
  };

  // 1. Initiation: one spoken handover line, then the provider is asked to dial. The call is not ended.
  const phone = await phoneCall("CA-T1", await inbound("CA-T1", CALLER, LINE));
  await greeted(phone);
  caller?.({ type: "turn", text: "Can I speak to a person please?" });
  await until(() => (phone.playAll(), transfers.length === 1), "the transfer");
  assert.deepEqual([transfers[0]?.sid, transfers[0]?.to], ["CA-T1", TEAM]);
  assert.match(phone.heard(), /let me pass you to my colleague/);
  assert.doesNotMatch(phone.heard(), /member of our team/, "the chat handoff line is not said on top");
  assert.equal(requests.length, 0);
  assert.ok(!ended.includes("CA-T1"));
  const attempt = await prisma.callTransfer.findFirstOrThrow({ where: { callId: phone.callId } });
  assert.deepEqual([attempt.status, attempt.to], ["INITIATED", TEAM]);
  assert.ok(attempt.conversationId && attempt.handoffId);

  // The provider ends our stream; the call goes on with the person, so it is not marked ended.
  phone.hangUp();
  await sleep(100);
  const during = await prisma.call.findUniqueOrThrow({ where: { id: phone.callId } });
  assert.notEqual(during.status, "COMPLETED");
  assert.equal(during.endedAt, null);

  // 2. Success: the person talked with the caller for 4 minutes. The conversation is with people; the call then ends.
  assert.equal((await dialed("completed", "240")).statusCode, 200);
  const answered = await dialed("completed", "240"); // a retried webhook changes nothing
  assert.match(answered.payload, /<Response><Hangup\/><\/Response>/);
  const success = await prisma.callTransfer.findUniqueOrThrow({ where: { id: attempt.id } });
  assert.deepEqual([success.status, success.talkSec], ["COMPLETED", 240]);
  const conversation = await prisma.conversation.findUniqueOrThrow({ where: { id: attempt.conversationId ?? "" }, include: { handoffs: true } });
  assert.equal(conversation.status, "HUMAN_ACTIVE");
  assert.ok(conversation.handoffs[0]?.acceptedAt && conversation.handoffs[0].firstResponseAt);
  assert.equal((await webhook("/voice/twilio/status", { CallSid: "CA-T1", CallStatus: "completed", CallDuration: "300" })).statusCode, 204);
  assert.deepEqual(
    (await call("GET", `/workspaces/${ws}/calls/${phone.callId}`, undefined, memberOf(orgA))).json<CallDetail>().transfers.map((t) => [t.status, t.to, t.talkSec]),
    [["COMPLETED", TEAM, 240]],
  );
  const inboxView = (await call("GET", `/workspaces/${ws}/conversations/${conversation.id}`, undefined, memberOf(orgA))).json<{ transfers: { status: string }[] }>();
  assert.deepEqual(inboxView.transfers.map((t) => t.status), ["COMPLETED"]);

  // 3. No one answers: the caller hears that someone will call back; the conversation waits in the queue.
  const second = await phoneCall("CA-T2", await inbound("CA-T2", CALLER, LINE));
  await greeted(second);
  caller?.({ type: "turn", text: "Put me through to a human" });
  await until(() => (second.playAll(), transfers.length === 2), "the second transfer");
  second.hangUp();
  const fallback = await dialed("no-answer");
  assert.match(fallback.payload, /<Say>Sorry, no one from our team could take your call right now\. Someone will call you back shortly\. Goodbye\.<\/Say><Hangup\/>/);
  const missed = await prisma.callTransfer.findFirstOrThrow({ where: { call: { providerCallId: "CA-T2" } } });
  assert.equal(missed.status, "NO_ANSWER");
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: missed.conversationId ?? "" } })).status, "WAITING_FOR_HUMAN");
  // Forged results are refused.
  const forged = new URL(transfers[1]?.actionUrl ?? "");
  assert.equal((await webhook(forged.pathname + forged.search, { DialCallStatus: "completed" }, "forged")).statusCode, 403);

  // 4. The provider refuses to dial: the attempt is recorded as failed, the caller hears a callback line, and the call ends.
  transferFails = true;
  const third = await phoneCall("CA-T3", await inbound("CA-T3", CALLER, LINE));
  await greeted(third);
  caller?.({ type: "turn", text: "I want to talk to an agent" });
  await until(() => (third.playAll(), ended.includes("CA-T3")), "the hang-up");
  assert.match(third.heard(), /my colleague is busy right now\. They'll call you back shortly/);
  const refused = await prisma.callTransfer.findFirstOrThrow({ where: { callId: third.callId } });
  assert.deepEqual([refused.status, refused.error], ["FAILED", "Twilio answered 400: cannot dial that number"]);
  third.hangUp();
});

test("Vonage transfer: only the leg's final status decides it; every answer is a JSON NCCO", async () => {
  const sid = "CA-V1";
  await inbound(sid);
  const row = await prisma.call.findFirstOrThrow({ where: { providerCallId: sid } });
  const attempt = await prisma.callTransfer.create({ data: { organizationId: row.organizationId, workspaceId: row.workspaceId, callId: row.id, to: "+15550006002" } });
  const path = `/voice/vonage/transfer?transferId=${attempt.id}`;
  const state = async () => (await prisma.callTransfer.findUniqueOrThrow({ where: { id: attempt.id } }));

  assert.equal((await vonageHook(path, { status: "started", uuid: "v1" }, "wrong")).statusCode, 403);
  for (const status of ["started", "ringing", "answered"]) {
    const res = await vonageHook(path, { status, uuid: "v1" });
    assert.equal(res.statusCode, 204, status);
    assert.equal((await state()).status, "INITIATED", `${status} leaves the attempt open`);
  }
  const done = await vonageHook(path, { status: "completed", uuid: "v1", duration: "75" });
  assert.equal(done.statusCode, 200);
  assert.match(String(done.headers["content-type"]), /application\/json/);
  assert.deepEqual(JSON.parse(done.payload), []);
  const final = await state();
  assert.deepEqual([final.status, final.talkSec], ["COMPLETED", 75]);

  // A retried event changes nothing and still answers an NCCO; an unanswered dial says the fallback line as a talk action.
  assert.deepEqual(JSON.parse((await vonageHook(path, { status: "completed", uuid: "v1", duration: "75" })).payload), []);
  const missed = await prisma.callTransfer.create({ data: { organizationId: row.organizationId, workspaceId: row.workspaceId, callId: row.id, to: "+15550006002" } });
  const fallback = await vonageHook(`/voice/vonage/transfer?transferId=${missed.id}`, { status: "timeout", uuid: "v1" });
  assert.equal(JSON.parse(fallback.payload)[0].action, "talk");
  assert.equal((await prisma.callTransfer.findUniqueOrThrow({ where: { id: missed.id } })).status, "NO_ANSWER");
});

test("recorder: both sides on one timeline; barge-in drops what was queued but not heard", () => {
  const SILENCE = 0xff; // mu-law for 0
  const LOUD = 0x00; // mu-law for the most negative sample
  const rec = new CallRecorder(600_000);
  rec.caller(Buffer.alloc(8000, SILENCE)); // 1 s of the caller
  rec.employeeAudio(Buffer.alloc(4000, LOUD)); // plays from 1 s
  rec.employeeAudio(Buffer.alloc(4000, LOUD)); // queued behind it, from 1.5 s
  rec.caller(Buffer.alloc(2000, SILENCE)); // now 1.25 s
  rec.cut(); // the caller talks over the employee
  assert.equal(rec.durationMs, 1250);
  const mixed = rec.mix();
  assert.equal(mixed.length, 10_000);
  assert.equal(mixed[100], SILENCE);
  assert.notEqual(mixed[8500], SILENCE, "the employee's heard audio is kept");
  // After the cut the employee speaks again from now, not from the dropped queue's end.
  rec.employeeAudio(Buffer.alloc(800, LOUD));
  assert.equal(rec.durationMs, 1350);

  const capped = new CallRecorder(100); // 800 samples
  capped.caller(Buffer.alloc(1000, SILENCE));
  capped.caller(Buffer.alloc(1000, SILENCE));
  assert.equal(capped.mix().length, 800);

  const wav = wavFromMuLaw(Buffer.alloc(10, SILENCE));
  assert.equal(wav.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(wav.length, 44 + 20);
});

test("call recording: admins switch it on, the caller is told, members listen, admins delete", async () => {
  const setting = `/workspaces/${ws}/employees/${ava}/call-recording`;
  assert.deepEqual((await call("GET", setting, undefined, memberOf(orgA))).json(), { enabled: false });
  assert.equal((await call("PUT", setting, { enabled: true }, memberOf(orgA))).statusCode, 403);
  assert.equal((await call("PUT", setting, { enabled: true }, adminOf(orgB))).statusCode, 404);
  assert.deepEqual((await call("PUT", setting, { enabled: true })).json(), { enabled: true });
  try {
    const phone = await phoneCall("CA-R1", await inbound("CA-R1"));
    await greeted(phone);
    assert.match(phone.heard(), /This call is recorded\./);
    phone.audio("hello there");
    phone.hangUp();
    await until(async () => (await prisma.callRecording.count({ where: { callId: phone.callId } })) === 1, "the recording to be saved");

    const listed = (await call("GET", `/workspaces/${ws}/calls?employeeId=${ava}`, undefined, memberOf(orgA))).json<CallPage>().data;
    assert.equal(listed.find((c) => c.id === phone.callId)?.recorded, true);
    const recording = `/workspaces/${ws}/calls/${phone.callId}/recording`;
    const played = await call("GET", recording, undefined, memberOf(orgA));
    assert.equal(played.statusCode, 200);
    assert.equal(played.headers["content-type"], "audio/wav");
    assert.equal(played.rawPayload.subarray(0, 4).toString("ascii"), "RIFF");
    assert.ok(played.rawPayload.length > 44, "the recording has audio");
    assert.equal((await call("GET", recording.replace(ws, wsB), undefined, memberOf(orgB))).statusCode, 404);

    assert.equal((await call("DELETE", recording, undefined, memberOf(orgA))).statusCode, 403);
    assert.equal((await call("DELETE", recording)).statusCode, 204);
    assert.equal((await call("GET", recording, undefined, memberOf(orgA))).statusCode, 404);
    assert.equal((await transcript(phone.callId)).length >= 1, true, "the transcript stays");
  } finally {
    await call("PUT", setting, { enabled: false });
  }
});

test("calls list pages with a cursor and filters by employee, direction, status and number", async () => {
  const at = (min: number) => new Date(Date.UTC(2026, 0, 1, 10, min));
  const base = { organizationId: (await prisma.aiEmployee.findUniqueOrThrow({ where: { id: ava } })).organizationId, workspaceId: ws, employeeId: ava, employeeVersion: 1, greeting: "Hi" };
  await prisma.call.createMany({
    data: [
      { ...base, direction: "OUTBOUND", status: "COMPLETED", from: NUMBER, to: "+15550770001", durationSec: 30, createdAt: at(1) },
      { ...base, direction: "OUTBOUND", status: "NO_ANSWER", from: NUMBER, to: "+15550770002", createdAt: at(2) },
      { ...base, direction: "INBOUND", status: "COMPLETED", from: "+15550770003", to: NUMBER, durationSec: 10, createdAt: at(3) },
    ],
  });
  const list = async (query: string) => (await call("GET", `/workspaces/${ws}/calls?q=555077&${query}`, undefined, memberOf(orgA))).json<CallPage>();
  const first = await list("limit=2");
  assert.deepEqual(first.data.map((c) => c.to), [NUMBER, "+15550770002"]);
  assert.ok(first.nextCursor);
  const second = await list(`limit=2&cursor=${encodeURIComponent(first.nextCursor)}`);
  assert.deepEqual(second.data.map((c) => c.to), ["+15550770001"]);
  assert.equal(second.nextCursor, null);
  assert.deepEqual((await list("direction=INBOUND")).data.map((c) => c.from), ["+15550770003"]);
  assert.deepEqual((await list("status=NO_ANSWER")).data.map((c) => c.to), ["+15550770002"]);
  assert.deepEqual((await list(`employeeId=${draft}`)).data, []);
  assert.equal(first.data[0]?.employeeName, "Ava");
  assert.equal((await call("GET", `/workspaces/${ws}/calls?status=NOPE`, undefined, memberOf(orgA))).statusCode, 400);
});

test("lead details reach our own runtime as customer memory", async () => {
  // On the Telnyx number: our runtime talks, and its fake gives no call id that could clash with earlier tests.
  const telnyxNumber = await prisma.phoneNumber.findUniqueOrThrow({ where: { number: TELNYX_NUMBER } });
  const res = await call("POST", `/workspaces/${ws}/employees/${ava}/calls`, { to: "+15550770009", phoneNumberId: telnyxNumber.id, context: LEAD });
  assert.equal(res.statusCode, 201, res.payload);
  const placedCall = await prisma.call.findUniqueOrThrow({ where: { id: res.json<CallSummary>().id } });
  assert.deepEqual(placedCall.context, LEAD);
  assert.ok(placedCall.customerId);
  const memories = await prisma.customerMemory.findMany({ where: { customerId: placedCall.customerId }, orderBy: { key: "asc" } });
  assert.deepEqual(
    memories.map((m) => [m.category, m.key, m.value]),
    [
      ["lead", "budget", "2 Cr"],
      ["lead", "location", "Mumbai"],
      ["identity", "name", "Rishabh"],
    ],
  );
  const listed = (await call("GET", `/workspaces/${ws}/calls?q=5550770009`, undefined, memberOf(orgA))).json<CallPage>().data;
  assert.equal(listed[0]?.customerName, "Rishabh");
});

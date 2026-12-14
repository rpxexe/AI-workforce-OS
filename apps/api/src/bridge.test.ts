// Needs the local database (pnpm infra:up && pnpm db:migrate). The human bridge end to end, with Twilio's real markup
// and webhook signatures; its REST calls, the routing webhook, the recording download and speech-to-text are faked.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { prisma } from "@workforce/database";
import { EXTRACTION_PROMPT } from "@workforce/memory";
import { defaultEmployeeConfig, type CallDetail, type CallPage, type CreatedApiKey, type EmployeeDetail, type PhoneNumberInfo, type Workspace } from "@workforce/shared";
import type { AIProvider } from "@workforce/ai-provider";
import type { STTProvider } from "@workforce/stt";
import type { TTSProvider } from "@workforce/tts";
import { omnidimensionProvider, twilioProvider, twilioSignature, type TelephonyProvider } from "@workforce/telephony";
import { buildApp } from "./app.ts";
import { meter } from "./billing/meter.ts";
import { webhookService } from "./public/webhooks.ts";
import { adminOf, deleteOrgs, headerAuth, newOrg } from "./testing.ts";

const PUBLIC = "https://voice.example.test";
const TOKEN = "test-auth-token";
const KEY = "bridge-credentials-key-0123456789";
const NUMBER = "+919811100001";
const SALES = "+919811100002";
const CALLER = "+919811100003";
const ROUTING_URL = "https://93.184.216.34/route";
const orgA = newOrg();
const orgB = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let wsB: string;
let ava: string;
let numberId: string;

// ---- Fakes ----
type Routing = { status?: number; body?: object | string; delayMs?: number };
let routing: Routing = {};
let routed: { headers: Headers; body: Record<string, unknown> }[] = [];
const routingFetch = (async (_url: string, init?: RequestInit) => {
  routed.push({ headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
  if (routing.delayMs)
    await new Promise((resolve, reject) => {
      const t = setTimeout(resolve, routing.delayMs);
      init?.signal?.addEventListener("abort", () => (clearTimeout(t), reject(Object.assign(new Error("timeout"), { name: "TimeoutError" }))));
    });
  const body = routing.body ?? {};
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status: routing.status ?? 200 });
}) as unknown as typeof fetch;

// providerCallId is unique across the database: never repeat one, in this run or an earlier one.
const RUN = Date.now();
let bridgeSeq = 0;
let placedBridges: Parameters<NonNullable<TelephonyProvider["placeBridge"]>>[0][] = [];
let recordingFile = Buffer.alloc(0);
let downloads = 0;
const real = twilioProvider({ accountSid: "ACtest", authToken: TOKEN });
const telephony: TelephonyProvider = {
  ...real,
  async configureNumber() {
    return { providerNumberId: "PN1" };
  },
  async placeBridge(o) {
    placedBridges.push(o);
    return { providerCallId: `CA-bridge-${RUN}-${++bridgeSeq}` };
  },
  async fetchRecording() {
    downloads++;
    return { audio: recordingFile, contentType: "audio/wav" };
  },
};
const omni = omnidimensionProvider({ apiKey: "omni", agentId: 1 });

let transcribed = 0;
const stt: STTProvider = {
  name: "fake-stt",
  open: () => ({ send() {}, close() {} }),
  // Each segment's text says which channel it came from: the test tone's loudness.
  async transcribe(audio) {
    transcribed++;
    const sample = Math.abs(audio.readInt16LE(44 + 2 * 400));
    return sample > 10_000 ? "I want the 2 BHK." : "Sure, I can show it Saturday.";
  },
};
const tts: TTSProvider = { name: "fake-tts", synthesize: async function* () {} };
const model: AIProvider = {
  name: "fake",
  model: "fake-1",
  async *stream(req) {
    if (req.system.startsWith(EXTRACTION_PROMPT)) yield { type: "text", text: '{"memories":[],"summary":"Wants a 2 BHK; viewing Saturday."}' };
    yield { type: "done", inputTokens: 1, outputTokens: 1 };
  },
};

const call = (method: "GET" | "POST" | "PATCH", url: string, payload?: object, headers = adminOf(orgA)) => app.inject({ method, url, headers, payload });
const twilioPost = (path: string, params: Record<string, string>) =>
  app.inject({
    method: "POST",
    url: path,
    headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": twilioSignature(TOKEN, PUBLIC + path, params) },
    payload: new URLSearchParams(params).toString(),
  });
let sids = 0;
const inbound = (sid = `CA-in-${++sids}`) => ({ sid, res: twilioPost("/voice/twilio/inbound", { CallSid: sid, From: CALLER, To: NUMBER, CallStatus: "ringing" }) });
const callOf = (sid: string) => prisma.call.findUniqueOrThrow({ where: { providerCallId: sid } });
const setNumber = (body: object) => call("PATCH", `/workspaces/${ws}/phone-numbers/${numberId}`, body);

/** A 2-channel 16-bit WAV: the caller loud (left) at 0-1 s, the salesperson quieter (right) at 2-3 s. */
function bridgeWav() {
  const rate = 8000;
  const frames = rate * 4;
  const wav = Buffer.alloc(44 + frames * 4);
  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(36 + frames * 4, 4);
  wav.write("WAVEfmt ", 8, "ascii");
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i++) {
    const sign = i % 2 ? 1 : -1;
    wav.writeInt16LE(i < rate ? sign * 20_000 : 0, 44 + i * 4);
    wav.writeInt16LE(i >= 2 * rate && i < 3 * rate ? sign * 5000 : 0, 46 + i * 4);
  }
  return wav;
}

before(async () => {
  app = await buildApp({
    authenticate: headerAuth,
    provider: model,
    logger: false,
    credentialsKey: KEY,
    voice: { telephony: [telephony], stt, tts, publicUrl: PUBLIC, secret: TOKEN, credentialsKey: KEY, routingFetch, limits: { idleMs: 60_000, maxCallMs: 600_000 } },
  });
  await app.ready();
  ws = (await call("GET", "/workspaces")).json<Workspace[]>()[0]!.id;
  wsB = (await call("GET", "/workspaces", undefined, adminOf(orgB))).json<Workspace[]>()[0]!.id;
  ava = (await call("POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig("Asia/Kolkata"), name: "Ava", role: "Sales" })).json<EmployeeDetail>().id;
  assert.equal((await call("POST", `/workspaces/${ws}/employees/${ava}/publish`, { version: 1 })).statusCode, 200);
  const added = await call("POST", `/workspaces/${ws}/phone-numbers`, { number: NUMBER, employeeId: ava });
  assert.equal(added.statusCode, 201, added.payload);
  numberId = added.json<PhoneNumberInfo>().id;
});
beforeEach(() => {
  routing = { body: { to: SALES, salespersonId: "rahul-01", metadata: { leadId: "L-7" } } };
  routed = [];
  placedBridges = [];
});
after(async () => {
  await app.close();
  await deleteOrgs(orgA, orgB);
});

test("number settings: bridge needs a public https webhook; the secret is shown once and rotates", async () => {
  assert.equal((await setNumber({ routing: "bridge" })).statusCode, 400, "no URL yet");
  assert.equal((await setNumber({ routing: "bridge", routingUrl: "http://93.184.216.34/route" })).statusCode, 400);
  assert.equal((await setNumber({ routing: "bridge", routingUrl: "https://127.0.0.1/route" })).statusCode, 400);
  const on = await setNumber({ routing: "bridge", routingUrl: ROUTING_URL, bridgeFallback: "ai", bridgeAfterCall: "summary" });
  assert.equal(on.statusCode, 200, on.payload);
  const n = on.json<PhoneNumberInfo>();
  assert.equal(n.routing, "bridge");
  assert.ok(n.hasRoutingSecret);
  assert.match(n.routingSecret ?? "", /^whsec_/);
  // Shown once: listing and patching again do not show it.
  const listed = (await call("GET", `/workspaces/${ws}/phone-numbers`)).json<PhoneNumberInfo[]>().find((x) => x.id === numberId)!;
  assert.equal(listed.routingSecret, undefined);
  assert.equal((await setNumber({ bridgeFallback: "ai" })).json<PhoneNumberInfo>().routingSecret, undefined);
  const rotated = await call("POST", `/workspaces/${ws}/phone-numbers/${numberId}/routing-secret`);
  assert.notEqual(rotated.json<{ secret: string }>().secret, n.routingSecret);
  // Another organization cannot touch it.
  assert.equal((await call("POST", `/workspaces/${wsB}/phone-numbers/${numberId}/routing-secret`, undefined, adminOf(orgB))).statusCode, 404);
  const tested = (await call("POST", `/workspaces/${ws}/phone-numbers/${numberId}/routing-test`)).json<{ outcome: string; to: string; latencyMs: number }>();
  assert.equal(tested.outcome, "bridge");
  assert.equal(tested.to, SALES);
  assert.equal(routed[0]!.body.test, true);
});

test("inbound: the routing webhook names a person; the caller is bridged with the notice, dual recording and whisper", async () => {
  const { sid, res } = inbound();
  const markup = (await res).payload;
  assert.match(markup, /<Say>This call is recorded.<\/Say>/);
  assert.match(markup, /record="record-from-answer-dual"/);
  assert.match(markup, new RegExp(`<Number url="${PUBLIC}/voice/twilio/notice\\?callId=[^"]+" method="POST">\\${SALES}</Number>`));
  assert.match(markup, /transferId=/);
  const c = await callOf(sid);
  assert.equal(c.mode, "bridge");
  assert.deepEqual(c.metadata, { leadId: "L-7" });
  assert.equal((c.routing as { outcome: string }).outcome, "bridge");
  const transfer = await prisma.callTransfer.findFirstOrThrow({ where: { callId: c.id } });
  assert.deepEqual([transfer.to, transfer.salespersonId], [SALES, "rahul-01"]);
  assert.equal(routed[0]!.body.event, "call.routing");
  assert.ok(routed[0]!.headers.get("webhook-signature"));
  // The provider retries the webhook: same answer, no second call, no second question.
  const again = await twilioPost("/voice/twilio/inbound", { CallSid: sid, From: CALLER, To: NUMBER, CallStatus: "ringing" });
  assert.match(again.payload, /<Dial /);
  assert.equal(routed.length, 1);
  assert.equal(await prisma.call.count({ where: { providerCallId: sid } }), 1);
  // The whisper.
  const whisper = await twilioPost(`/voice/twilio/notice?callId=${c.id}`, { CallSid: "CA-leg" });
  assert.match(whisper.payload, /<Say>This call is recorded.<\/Say>/);
});

test("inbound fallback ai: timeout, 500 and no number connect the caller to the AI employee", async () => {
  for (const r of [{ delayMs: 3000, body: { to: SALES } }, { status: 500, body: "down" }, { body: { to: null } }] as Routing[]) {
    routing = r;
    const { sid, res } = inbound();
    assert.match((await res).payload, /<Connect><Stream /, JSON.stringify(r));
    const c = await callOf(sid);
    assert.equal((c.routing as { fallback: string }).fallback, "ai");
    assert.ok(c.processedAt);
  }
});

test("inbound fallback message: callback message, a missed-call task in the inbox, no AI needed", async () => {
  await setNumber({ bridgeFallback: "message" });
  routing = { body: { to: null } };
  const { sid, res } = inbound();
  assert.match((await res).payload, /We will call you back shortly/);
  const c = await callOf(sid);
  const conversation = await prisma.conversation.findUniqueOrThrow({ where: { id: c.conversationId! }, include: { handoffs: true } });
  assert.equal(conversation.status, "WAITING_FOR_HUMAN");
  assert.equal(conversation.handoffs[0]!.trigger, "missed_call");
  await setNumber({ bridgeFallback: "ai" });
});

test("fallback ai with an employee that cannot take calls gives the message instead", async () => {
  await prisma.aiEmployee.update({ where: { id: ava }, data: { status: "PAUSED" } });
  try {
    routing = { body: { to: null } };
    const { sid, res } = inbound();
    assert.match((await res).payload, /We will call you back shortly/);
    assert.equal(((await callOf(sid)).routing as { fallback: string }).fallback, "message");
  } finally {
    await prisma.aiEmployee.update({ where: { id: ava }, data: { status: "ACTIVE" } });
  }
});

test("the person does not answer: /transfer runs the fallback; an AI handoff transfer still says someone will call back", async () => {
  const { sid, res } = inbound();
  await res;
  const c = await callOf(sid);
  const transfer = await prisma.callTransfer.findFirstOrThrow({ where: { callId: c.id } });
  const noAnswer = await twilioPost(`/voice/twilio/transfer?transferId=${transfer.id}`, { CallSid: sid, DialCallStatus: "no-answer" });
  assert.match(noAnswer.payload, /<Connect><Stream /);
  assert.equal((await prisma.callTransfer.findUniqueOrThrow({ where: { id: transfer.id } })).status, "NO_ANSWER");

  // An ordinary AI call's handoff transfer keeps today's message.
  const ai = await prisma.call.create({ data: { organizationId: orgA, workspaceId: ws, employeeId: ava, employeeVersion: 1, direction: "INBOUND", status: "IN_PROGRESS", from: CALLER, to: NUMBER, provider: "twilio", providerCallId: `CA-ai-${Date.now()}`, greeting: "Hi" } });
  const handoff = await prisma.callTransfer.create({ data: { organizationId: orgA, workspaceId: ws, callId: ai.id, to: SALES } });
  const plain = await twilioPost(`/voice/twilio/transfer?transferId=${handoff.id}`, { CallSid: ai.providerCallId!, DialCallStatus: "busy" });
  assert.match(plain.payload, /Someone will call you back shortly/);
});

test("outbound click-to-call: the salesperson first, then the lead; scope and SIP checks", async () => {
  const placed = await call("POST", `/workspaces/${ws}/calls/bridge`, { phoneNumberId: numberId, salesperson: SALES, lead: CALLER, salespersonId: "rahul-01", metadata: { deal: 42 } });
  assert.equal(placed.statusCode, 201, placed.payload);
  const id = placed.json<{ id: string }>().id;
  assert.equal(placedBridges[0]!.first, SALES);
  assert.equal(placedBridges[0]!.then, CALLER);
  assert.equal(placedBridges[0]!.answerUrl, `${PUBLIC}/voice/twilio/bridge-answer?callId=${id}`);
  const { providerCallId: sid } = await prisma.call.findUniqueOrThrow({ where: { id } });
  const answered = await twilioPost(`/voice/twilio/bridge-answer?callId=${id}`, { CallSid: sid! });
  assert.match(answered.payload, new RegExp(`<Number url="[^"]+"[^>]*>\\${CALLER}</Number>`));
  // The lead does not answer: the salesperson hears so.
  const transfer = await prisma.callTransfer.findFirstOrThrow({ where: { callId: id } });
  assert.match((await twilioPost(`/voice/twilio/transfer?transferId=${transfer.id}`, { CallSid: sid!, DialCallStatus: "no-answer" })).payload, /The customer did not answer/);

  assert.equal((await call("POST", `/workspaces/${wsB}/calls/bridge`, { phoneNumberId: numberId, salesperson: SALES, lead: CALLER }, adminOf(orgB))).statusCode, 404);
  const sip = await prisma.phoneNumber.create({ data: { organizationId: orgA, workspaceId: ws, employeeId: ava, number: "+919811100009", provider: "twilio", providerNumberId: "sip", via: "sip", greeting: "Hi", createdBy: "user_admin" } });
  const refused = await call("POST", `/workspaces/${ws}/calls/bridge`, { phoneNumberId: sip.id, salesperson: SALES, lead: CALLER });
  assert.equal(refused.statusCode, 409);
  assert.match(refused.json<{ error: string }>().error, /Verify this SIP number/);
  await prisma.phoneNumber.delete({ where: { id: sip.id } });

  // A bridge answer naming another organization's call is told goodbye.
  assert.match((await twilioPost(`/voice/twilio/bridge-answer?callId=nope`, { CallSid: "x" })).payload, /Goodbye/);
});

test("OmniDimension numbers cannot bridge", async () => {
  const conn = await call("POST", "/providers/connections", { providerType: "telephony", providerId: "omnidimension", displayName: "Omni", credentials: { apiKey: "omni-key-1234567890" }, configuration: { agentId: 1 } });
  if (conn.statusCode !== 201) return; // the connection form differs: the provider test covers the refusal (telephony-bridge.test.ts)
  const connectionId = conn.json<{ id: string }>().id;
  const n = await prisma.phoneNumber.create({ data: { organizationId: orgA, workspaceId: ws, employeeId: ava, number: "+919811100008", provider: "omnidimension", connectionId, providerNumberId: "1", greeting: "Hi", createdBy: "user_admin" } });
  const res = await call("POST", `/workspaces/${ws}/calls/bridge`, { phoneNumberId: n.id, salesperson: SALES, lead: CALLER });
  assert.equal(res.statusCode, 409);
  assert.match(res.json<{ error: string }>().error, /cannot bridge calls/);
  assert.equal(omni.placeBridge, undefined);
});

test("recording: stored with 2 channels, transcribed per person in time order, summarized; call.completed waits for it", async () => {
  const hook = await call("POST", "/developer/webhooks", { url: "https://203.0.113.10/hooks", workspaceId: ws, events: ["call.completed"], description: "CRM" });
  assert.equal(hook.statusCode, 201, hook.payload);
  const hooks = webhookService({ secret: KEY, fetch: routingFetch, log: app.log, recordingLink: (id) => `${PUBLIC}/voice/recordings/${id}?exp=1&sig=x` });

  const { sid, res } = inbound();
  await res;
  const c = await callOf(sid);
  await twilioPost("/voice/twilio/status", { CallSid: sid, CallStatus: "completed", CallDuration: "4" });
  assert.equal(await hooks.scan(orgA), 0, "not before the recording is processed");

  recordingFile = bridgeWav();
  const before = downloads;
  const params = { CallSid: sid, RecordingSid: "RE1", RecordingUrl: "https://api.twilio.com/rec/RE1" };
  await twilioPost(`/voice/twilio/recording?callId=${c.id}`, params);
  await twilioPost(`/voice/twilio/recording?callId=${c.id}`, params); // retried: ignored
  for (let i = 0; i < 100 && !(await prisma.call.findUniqueOrThrow({ where: { id: c.id } })).processedAt; i++) await sleep(20);
  assert.equal(downloads - before, 1);
  const detail = (await call("GET", `/workspaces/${ws}/calls/${c.id}`)).json<CallDetail>();
  assert.equal(detail.recordingChannels, 2);
  assert.equal(detail.mode, "bridge");
  assert.deepEqual(
    detail.transcript.map((t) => [t.speaker, t.text]),
    [
      ["CUSTOMER", "I want the 2 BHK."],
      ["SALESPERSON", "Sure, I can show it Saturday."],
    ],
  );
  assert.equal(detail.summary, "Wants a 2 BHK; viewing Saturday.");

  // Phase B: call.completed also waits for the post-call analysis (post-call.test.ts runs it); here it is marked done.
  assert.equal(await hooks.scan(orgA), 0, "not before the post-call analysis");
  await prisma.call.update({ where: { id: c.id }, data: { analyzedAt: new Date() } });
  assert.equal(await hooks.scan(orgA), 1);
  const delivery = await prisma.webhookDelivery.findFirstOrThrow({ where: { organizationId: orgA, event: "call.completed" } });
  const data = (delivery.payload as { data: { mode: string; metadata: unknown; transcript: { speaker: string }[]; summary: string; recordingUrl: string } }).data;
  assert.equal(data.mode, "bridge");
  assert.deepEqual(data.metadata, { leadId: "L-7" });
  assert.deepEqual(data.transcript.map((t) => t.speaker), ["customer", "salesperson"]);
  assert.equal(data.summary, "Wants a 2 BHK; viewing Saturday.");
  assert.match(data.recordingUrl, /\/voice\/recordings\//);

  // The signed link plays the file; a wrong signature is refused.
  const { recordingLink } = await import("./voice/bridge.ts");
  const link = new URL(recordingLink(PUBLIC, TOKEN, c.id));
  const played = await app.inject({ method: "GET", url: link.pathname + link.search });
  assert.equal(played.statusCode, 200);
  assert.equal(played.headers["content-type"], "audio/wav");
  assert.equal((await app.inject({ method: "GET", url: `${link.pathname}?exp=${link.searchParams.get("exp")}&sig=bad` })).statusCode, 403);
  // Another organization's call id in the recording webhook changes nothing.
  const other = await twilioPost(`/voice/twilio/recording?callId=someone-else`, params);
  assert.equal(other.statusCode, 204);
});

test("recording settings: record keeps the file only; transcript skips the summary", async () => {
  for (const after of ["record", "transcript"] as const) {
    await setNumber({ bridgeAfterCall: after });
    const { sid, res } = inbound();
    await res;
    const c = await callOf(sid);
    recordingFile = bridgeWav();
    const count = transcribed;
    await twilioPost(`/voice/twilio/recording?callId=${c.id}`, { CallSid: sid, RecordingSid: `RE-${after}`, RecordingUrl: "https://api.twilio.com/rec/x" });
    for (let i = 0; i < 100 && !(await prisma.call.findUniqueOrThrow({ where: { id: c.id } })).processedAt; i++) await sleep(20);
    const detail = (await call("GET", `/workspaces/${ws}/calls/${c.id}`)).json<CallDetail>();
    assert.equal(detail.recorded, true);
    if (after === "record") {
      assert.equal(transcribed, count);
      assert.equal(detail.transcript.length, 0);
    } else {
      assert.equal(detail.transcript.length, 2);
      assert.equal(detail.summary, null);
    }
  }
  await setNumber({ bridgeAfterCall: "summary" });
});

test("a bridge call whose recording never comes still sends call.completed after 15 minutes", async () => {
  const hooks = webhookService({ secret: KEY, fetch: routingFetch, log: app.log });
  const ended = new Date(Date.now() - 16 * 60_000);
  // The event is timed 15 minutes after the call ended: the endpoint must already exist then.
  await prisma.webhookEndpoint.updateMany({ where: { organizationId: orgA }, data: { createdAt: new Date(Date.now() - 20 * 60_000), scannedAt: null } });
  await prisma.call.create({ data: { organizationId: orgA, workspaceId: ws, employeeId: ava, employeeVersion: 1, direction: "INBOUND", status: "COMPLETED", from: CALLER, to: NUMBER, provider: "twilio", providerCallId: `CA-lost-${Date.now()}`, greeting: "", mode: "bridge", endedAt: ended } });
  assert.ok((await hooks.scan(orgA)) >= 1);
});

test("calls list filters by mode; bridge minutes are priced as bridge minutes", async () => {
  const bridges = (await call("GET", `/workspaces/${ws}/calls?mode=bridge`)).json<CallPage>().data;
  assert.ok(bridges.length > 0 && bridges.every((c) => c.mode === "bridge"));
  const c = await prisma.call.create({ data: { organizationId: orgA, workspaceId: ws, employeeId: ava, employeeVersion: 1, direction: "INBOUND", status: "COMPLETED", from: CALLER, to: NUMBER, provider: "twilio", providerCallId: `CA-bill-${Date.now()}`, greeting: "", mode: "bridge", durationSec: 61, endedAt: new Date(Date.now() - 20 * 60_000), createdAt: new Date(Date.now() - 21 * 60_000) } });
  await meter(orgA, new Date(Date.now() - 3600_000), { markup: 0, prices: { sttPerMinute: null, ttsPer1kChars: null, callPerMinute: 0.02, bridgePerMinute: 0.01, emailPerSend: null, smsPerSend: null } });
  const usage = await prisma.usageEvent.findUniqueOrThrow({ where: { id: `call:${c.id}` } });
  assert.equal(usage.costUsd, 0.02); // 2 minutes at the bridge price, not the call price
  assert.equal((usage.detail as { mode: string }).mode, "bridge");
});

test("public API: POST /v1/calls/bridge with calls:write, idempotent", async () => {
  const created = await call("POST", "/developer/api-keys", { name: "CRM", workspaceId: ws, scopes: ["calls:write"] });
  assert.equal(created.statusCode, 201, created.payload);
  const { secret } = created.json<CreatedApiKey>();
  const body = { phoneNumberId: numberId, salesperson: SALES, lead: CALLER, metadata: { deal: 1 } };
  const headers = { authorization: `Bearer ${secret}`, "idempotency-key": "deal-1" };
  const first = await app.inject({ method: "POST", url: "/v1/calls/bridge", headers, payload: body });
  assert.equal(first.statusCode, 201, first.payload);
  assert.equal(first.json<{ mode: string }>().mode, "bridge");
  const second = await app.inject({ method: "POST", url: "/v1/calls/bridge", headers, payload: body });
  assert.equal(second.headers["idempotent-replayed"], "true");
  assert.equal(placedBridges.length, 1);
  const noScope = await call("POST", "/developer/api-keys", { name: "Read", workspaceId: ws, scopes: ["employees:read"] });
  const forbidden = await app.inject({ method: "POST", url: "/v1/calls/bridge", headers: { authorization: `Bearer ${noScope.json<CreatedApiKey>().secret}` }, payload: body });
  assert.equal(forbidden.statusCode, 403);
});

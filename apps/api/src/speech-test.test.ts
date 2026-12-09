// Speech-to-text comparison: the word error rate, and the route (needs the database: pnpm infra:up).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "@workforce/database";
import { REGISTRY } from "@workforce/providers";
import { defaultEmployeeConfig, normalizeForWer, wordErrorRate, type SpeechTestResult, type Workspace } from "@workforce/shared";
import { buildApp } from "./app.ts";
import { adminOf, deleteOrgs, headerAuth, memberOf, newOrg } from "./testing.ts";

test("wordErrorRate", () => {
  assert.equal(wordErrorRate("main kal aaunga", "main kal aunga"), 1 / 3);
  assert.equal(wordErrorRate("", ""), 0);
  assert.equal(wordErrorRate("", "hello"), 1);
  assert.equal(wordErrorRate("Hello, World.", "hello world"), 0);
  assert.equal(wordErrorRate("मैं कल आऊँगा", "मैं कल आऊँगा"), 0);
  assert.deepEqual(normalizeForWer("मैं कल आऊँगा।"), ["मैं", "कल", "आऊँगा"]);
});

const SECRET = "test-credentials-secret-0123456789abcdef";
const orgA = newOrg();
const orgB = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let whisperId: string;
let customId: string;

const text = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
// The connection whose key says "bad" fails.
/** The file each Whisper request carried. */
const uploads: { type: string; head: string }[] = [];
const vendor: typeof fetch = async (url, init) => {
  const file = init?.body instanceof FormData ? init.body.get("file") : null;
  if (file instanceof Blob) uploads.push({ type: file.type, head: Buffer.from(await file.slice(0, 12).arrayBuffer()).toString("latin1") });
  if (String(url).includes("googleapis.com")) return text({ results: [{ alternatives: [{ transcript: "main kal aunga" }] }] });
  return new Headers(init?.headers).get("authorization")?.includes("bad") ? text({ error: "down" }, 500) : text({ text: "main kal aunga" });
};

/** A PCM WAV of silence: 8 kHz, 16 bit, mono. */
const wav = (seconds: number) => {
  const data = seconds * 16000;
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0, "latin1");
  b.writeUInt32LE(36 + data, 4);
  b.write("WAVEfmt ", 8, "latin1");
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36, "latin1");
  b.writeUInt32LE(data, 40);
  return b;
};
const run = (headers: Record<string, string>, payload: object, w = ws) =>
  app.inject({ method: "POST", url: `/workspaces/${w}/speech-test`, headers, payload });
const audio = (seconds = 60) => ({ audioBase64: wav(seconds).toString("base64"), mimeType: "audio/wav", language: "hi-en", reference: "main kal aaunga" });

before(async () => {
  app = await buildApp({ authenticate: headerAuth, credentialsKey: SECRET, providerFetch: { vendor }, logger: false });
  ws = (await app.inject({ method: "GET", url: "/workspaces", headers: adminOf(orgA) })).json<Workspace[]>()[0]!.id;
  const connect = async (body: object) => {
    const res = await app.inject({ method: "POST", url: "/providers/connections", headers: adminOf(orgA), payload: body });
    assert.equal(res.statusCode, 201, res.payload);
    return res.json<{ id: string }>().id;
  };
  whisperId = await connect({ providerType: "stt", providerId: "openai_whisper", displayName: "Whisper", credentials: { apiKey: "sk-whisper-12345678" }, configuration: {} });
  customId = await connect({ providerType: "stt", providerId: "openai_whisper", displayName: "Broken", credentials: { apiKey: "sk-bad-12345678" }, configuration: {} });
});
after(async () => {
  await deleteOrgs(orgA, orgB);
  await app.close();
});

test("speech test: members refused, bad input refused", async () => {
  const p = { ...audio(), providers: [whisperId] };
  assert.equal((await run(memberOf(orgA), p)).statusCode, 403);
  assert.equal((await run(adminOf(orgB), p)).statusCode, 404, "another organization's workspace");
  assert.equal((await run(adminOf(orgA), { ...p, callId: "x" })).statusCode, 400, "both sources");
  assert.equal((await run(adminOf(orgA), { ...p, providers: ["nope"] })).statusCode, 400);
  assert.equal((await run(adminOf(orgA), { ...audio(180), providers: [whisperId] })).statusCode, 400);
  const long = await run(adminOf(orgA), { ...audio(180), providers: [whisperId] });
  assert.match(long.json<{ error?: string; message?: string }>().message ?? long.payload, /2 minutes or less/);
});

test("speech test: results per provider, cost, usage, rate limit", async () => {
  const res = await run(adminOf(orgA), { ...audio(60), providers: [whisperId, customId] });
  assert.equal(res.statusCode, 200, res.payload);
  const [a, b] = res.json<SpeechTestResult[]>();
  assert.equal(a!.transcript, "main kal aunga");
  assert.equal(a!.wer, 1 / 3);
  assert.ok(Math.abs(a!.costUsd! - 0.006) < 1e-9, "one minute at $0.006");
  assert.equal(a!.error, null);
  assert.ok(b!.error);
  assert.equal(b!.wer, null);
  assert.equal(b!.costUsd, null);
  await new Promise((r) => setTimeout(r, 300)); // usage rows are written without waiting
  const usage = await prisma.aiUsage.findMany({ where: { organizationId: orgA, task: "speech_test" } });
  assert.equal(usage.length, 2);
  assert.ok(usage.every((u) => u.operation === "transcribe"));
  const noRef = (await run(adminOf(orgA), { ...audio(), reference: undefined, providers: [whisperId] })).json<SpeechTestResult[]>();
  assert.equal(noRef[0]!.wer, null);
  // 2 runs so far; 8 more make 10, the 11th is refused.
  for (let i = 0; i < 8; i++) assert.equal((await run(adminOf(orgA), { ...audio(), providers: [whisperId] })).statusCode, 200);
  assert.equal((await run(adminOf(orgA), { ...audio(), providers: [whisperId] })).statusCode, 429);
});

test("speech test: no session is 401", async () => {
  const res = await app.inject({ method: "POST", url: `/workspaces/${ws}/speech-test`, payload: { ...audio(), providers: [whisperId] } });
  assert.equal(res.statusCode, 401);
});

// A second workspace: the rate limit test above used up the first one's hour.
test("speech test: no price gives no cost; call recordings; platform; a platform provider that cannot transcribe", async () => {
  const ws2 = (await app.inject({ method: "POST", url: "/workspaces", headers: adminOf(orgA), payload: { name: "Second" } })).json<Workspace>().id;
  const google = (
    await app.inject({
      method: "POST",
      url: "/providers/connections",
      headers: adminOf(orgA),
      payload: { providerType: "stt", providerId: "google_stt", displayName: "Google", credentials: { apiKey: "g-key-12345678" }, configuration: {} },
    })
  ).json<{ id: string }>().id;
  const priceless = (await run(adminOf(orgA), { ...audio(), providers: [google] }, ws2)).json<SpeechTestResult[]>();
  assert.equal(priceless[0]!.error, null);
  assert.equal(priceless[0]!.transcript, "main kal aunga");
  assert.equal(priceless[0]!.costUsd, null);

  // Recordings: ours are 8 kHz mu-law, served to providers as WAV.
  const employee = (await app.inject({ method: "POST", url: `/workspaces/${ws2}/employees`, headers: adminOf(orgA), payload: { ...defaultEmployeeConfig(), name: "Ava", role: "Support" } })).json<{ id: string }>();
  const seed = (durationMs: number) =>
    prisma.call.create({
      data: {
        organizationId: orgA, workspaceId: ws2, employeeId: employee.id, employeeVersion: 1, greeting: "Hi", direction: "INBOUND", status: "COMPLETED", from: "+15550001", to: "+15550002",
        recording: { create: { organizationId: orgA, workspaceId: ws2, durationMs, sizeBytes: 8000, content: Buffer.alloc(8000, 0xff) } },
      },
    });
  const short = await seed(1000);
  const long = await seed(180_000);
  const fromCall = await run(adminOf(orgA), { callId: short.id, providers: [whisperId], language: "hi-en" }, ws2);
  assert.equal(fromCall.statusCode, 200, fromCall.payload);
  const [r] = fromCall.json<SpeechTestResult[]>();
  assert.equal(r!.transcript, "main kal aunga");
  const sent = uploads.at(-1)!;
  assert.equal(sent.type, "audio/wav");
  assert.equal(sent.head.slice(0, 4), "RIFF");
  assert.equal(sent.head.slice(8, 12), "WAVE");
  assert.ok(Math.abs(r!.costUsd! - 0.006 / 60) < 1e-9, "priced by the recording's duration");
  const tooLong = await run(adminOf(orgA), { callId: long.id, providers: [whisperId], language: "hi-en" }, ws2);
  assert.equal(tooLong.statusCode, 400);
  assert.match(tooLong.payload, /2 minutes or less/);
  assert.equal((await run(adminOf(orgA), { callId: short.id, providers: [whisperId], language: "hi-en" }, ws)).statusCode, 404, "a call of another workspace");

  // The platform's own speech recognition, and one that only listens live.
  const withPlatform = async (stt: object, providers: string[]) => {
    const other = await buildApp({ authenticate: headerAuth, credentialsKey: SECRET, providerFetch: { vendor }, voice: { stt: stt as never }, logger: false });
    try {
      return await other.inject({ method: "POST", url: `/workspaces/${ws2}/speech-test`, headers: adminOf(orgA), payload: { ...audio(), providers } });
    } finally {
      await other.close();
    }
  };
  const ok = await withPlatform({ name: "deepgram", transcribe: async () => "main kal aunga" }, ["platform"]);
  assert.equal(ok.statusCode, 200, ok.payload);
  const [p] = ok.json<SpeechTestResult[]>();
  assert.equal(p!.label, "Platform default");
  assert.equal(p!.wer, 1 / 3);
  assert.ok(Math.abs(p!.costUsd! - 0.0043) < 1e-9, "Deepgram's price for a minute");
  const liveOnly = await withPlatform({ name: "live", open: () => ({ send() {}, close() {} }) }, ["platform"]);
  assert.equal(liveOnly.statusCode, 400);
  assert.match(liveOnly.payload, /Platform default/);
});

test("speech test: a named connection that cannot transcribe files is refused by its label", async () => {
  const ws3 = (await app.inject({ method: "POST", url: "/workspaces", headers: adminOf(orgA), payload: { name: "Third" } })).json<Workspace>().id;
  const res = await app.inject({
    method: "POST",
    url: "/providers/connections",
    headers: adminOf(orgA),
    payload: { providerType: "stt", providerId: "deepgram", displayName: "Live only", credentials: { apiKey: "dg-key-12345678" }, configuration: {} },
  });
  assert.equal(res.statusCode, 201, res.payload);
  // Every catalog speech provider reads files, so the registry's adapter is swapped for one that only listens live.
  const entry = REGISTRY.stt.deepgram!;
  const build = entry.build;
  entry.build = () => ({ name: "deepgram", open: () => ({ send() {}, close() {} }) });
  try {
    const refused = await run(adminOf(orgA), { ...audio(), providers: [whisperId, res.json<{ id: string }>().id] }, ws3);
    assert.equal(refused.statusCode, 400);
    assert.match(refused.payload, /Live only/);
    assert.ok(!refused.payload.includes("Whisper"), "only the one that cannot is named");
  } finally {
    entry.build = build;
  }
});

// Speech-to-text comparison: the word error rate, and the route (needs the database: pnpm infra:up).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "@workforce/database";
import { normalizeForWer, wordErrorRate, type SpeechTestResult, type Workspace } from "@workforce/shared";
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
const vendor: typeof fetch = async (_url, init) =>
  new Headers(init?.headers).get("authorization")?.includes("bad") ? text({ error: "down" }, 500) : text({ text: "main kal aunga" });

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

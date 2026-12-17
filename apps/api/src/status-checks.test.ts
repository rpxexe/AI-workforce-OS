// Needs the database from .env to be running (pnpm infra:up && pnpm db:migrate).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { prisma } from "@workforce/database";
import type { ComponentId } from "@workforce/shared";
import { probesFromEnv, runChecks, type Probe, type SavedProvider } from "./status/checks.ts";

// Throwaway component names: status rows are global (no organization), so tests must never touch real ones.
const tag = randomUUID().slice(0, 8);
const id = (name: string) => `test_${tag}_${name}` as ComponentId;
const log = { warn: () => {} };

after(async () => {
  const mine = { component: { startsWith: `test_${tag}_` } };
  await prisma.statusCheck.deleteMany({ where: mine });
  await prisma.statusDay.deleteMany({ where: mine });
});

test("runChecks: one row per probe (ok or not) and one StatusDay per component per UTC day", async () => {
  const now = new Date();
  const probes: Probe[] = [
    { id: id("up"), run: async () => {} },
    { id: id("down"), run: async () => Promise.reject(new Error("boom")) },
  ];
  await runChecks(probes, now, { prisma, log });
  await runChecks(probes, now, { prisma, log });
  const rows = await prisma.statusCheck.findMany({ where: { component: { in: [id("up"), id("down")] } } });
  assert.equal(rows.length, 4);
  assert.deepEqual([...new Set(rows.filter((r) => r.ok).map((r) => r.component))], [id("up")]);
  const days = await prisma.statusDay.findMany({ where: { component: { in: [id("up"), id("down")] } }, orderBy: { component: "asc" } });
  assert.deepEqual(
    days.map((d) => [d.component, d.checks, d.failures]),
    [
      [id("down"), 2, 2],
      [id("up"), 2, 0],
    ],
  );
});

test("runChecks: a probe that never settles fails at the timeout", async () => {
  const started = Date.now();
  await runChecks([{ id: id("hang"), run: () => new Promise(() => {}) }], new Date(), { prisma, log, timeoutMs: 200 });
  assert.ok(Date.now() - started < 2000);
  const row = await prisma.statusCheck.findFirst({ where: { component: id("hang") } });
  assert.equal(row?.ok, false);
});

test("runChecks: an error's text (which may carry a secret) is stored nowhere", async () => {
  await runChecks([{ id: id("secret"), run: async () => Promise.reject(new Error("401 for key sk-secret-123")) }], new Date(), { prisma, log });
  const rows = await prisma.statusCheck.findMany({ where: { component: id("secret") } });
  assert.equal(rows.length, 1);
  assert.ok(!JSON.stringify(rows).includes("sk-secret"));
});

test("runChecks: raw checks older than 48 hours are pruned", async () => {
  const old = new Date(Date.now() - 49 * 3600_000);
  await prisma.statusCheck.create({ data: { component: id("old"), ok: true, latencyMs: 1, checkedAt: old } });
  await runChecks([], new Date(), { prisma, log });
  assert.equal(await prisma.statusCheck.count({ where: { component: id("old") } }), 0);
});

test("probesFromEnv: components whose provider is not configured are not monitored", () => {
  const deps = { prisma, ping: async () => "off" as const, redis: false, jobs: false };
  const bare = probesFromEnv({}, deps).map((p) => p.id);
  assert.deepEqual(bare, ["api", "database", "webchat"]);
  const full = probesFromEnv(
    { OPENROUTER_API_KEY: "x", TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", META_WHATSAPP_ACCESS_TOKEN: "m", RESEND_API_KEY: "r" },
    { ...deps, ping: async () => true, redis: true, jobs: true },
  ).map((p) => p.id);
  assert.deepEqual(full, ["api", "database", "redis", "jobs", "ai", "voice", "whatsapp", "webchat", "email"]);
});

test("probesFromEnv: the web chat probe reads PUBLIC_URL (empty falls back, trailing slash dropped) and needs a 2xx", async () => {
  const seen: string[] = [];
  const fakeFetch = (status: number) => (async (url: string | URL | Request) => (seen.push(String(url)), new Response("", { status }))) as typeof fetch;
  const deps = { prisma, ping: async () => "off" as const, redis: false, jobs: false };
  const webchat = (env: NodeJS.ProcessEnv, status = 200) => probesFromEnv(env, { ...deps, fetch: fakeFetch(status) }).find((p) => p.id === "webchat")!;
  await webchat({ PUBLIC_URL: "" }).run(AbortSignal.timeout(1000));
  await webchat({ PUBLIC_URL: "https://api.example.com/" }).run(AbortSignal.timeout(1000));
  await webchat({ API_PORT: "4123" }).run(AbortSignal.timeout(1000));
  assert.deepEqual(seen, ["http://localhost:4000/widget.js", "https://api.example.com/widget.js", "http://localhost:4123/widget.js"]);
  await assert.rejects(webchat({}, 404).run(AbortSignal.timeout(1000)));
});

test("probesFromEnv: a provider that answers 4xx is reachable (a narrow key's scope); 5xx is down", async () => {
  const fakeFetch = (status: number) => (async () => new Response("", { status })) as typeof fetch;
  const email = (status: number) =>
    probesFromEnv({ RESEND_API_KEY: "re_x" }, { prisma, ping: async () => "off" as const, redis: false, jobs: false, fetch: fakeFetch(status) }).find((p) => p.id === "email")!;
  await email(401).run(AbortSignal.timeout(1000));
  await email(200).run(AbortSignal.timeout(1000));
  await assert.rejects(email(503).run(AbortSignal.timeout(1000)));
});

test("probesFromEnv: providers saved in App settings are checked instead of .env's; paid checks are never run", async () => {
  const asked: string[] = [];
  let status = 200;
  const http = (async (url: string | URL | Request) => (asked.push(new URL(String(url)).host), new Response("{}", { status }))) as typeof fetch;
  const saved = (type: SavedProvider["type"], providerId: string): SavedProvider => ({ type, providerId, conn: { credentials: { apiKey: "k", accountSid: "AC2", authToken: "t" }, configuration: {}, fetch: http, userFetch: http } });
  const env = { OPENROUTER_API_KEY: "x", TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", TELNYX_API_KEY: "t", DEEPGRAM_API_KEY: "d", ELEVENLABS_API_KEY: "e", RESEND_API_KEY: "r" };
  const probes = probesFromEnv(env, {
    ...{ prisma, ping: async () => "off" as const, redis: false, jobs: false, fetch: http },
    saved: [saved("llm", "openai"), saved("telephony", "twilio"), saved("stt", "google_stt"), saved("tts", "cartesia"), saved("email", "smtp")],
  });
  const run = async (component: string) => {
    asked.length = 0;
    await probes.find((p) => p.id === component)!.run(AbortSignal.timeout(1000));
    return asked.toSorted();
  };
  assert.deepEqual(await run("ai"), ["api.openai.com"]);
  assert.deepEqual(await run("voice"), ["api.cartesia.ai", "api.telnyx.com", "api.twilio.com"]);
  assert.ok(!probes.some((p) => p.id === "email"), "an SMTP mailbox is not logged into every minute");
  status = 401;
  await run("ai");
  status = 503;
  await assert.rejects(run("ai"), /openai: unavailable/);
});

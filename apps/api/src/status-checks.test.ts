// Needs the database from .env to be running (pnpm infra:up && pnpm db:migrate).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { prisma } from "@workforce/database";
import type { ComponentId } from "@workforce/shared";
import { probesFromEnv, runChecks, type Probe } from "./status/checks.ts";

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
  const deps = { prisma, ping: async () => "off" as const, redis: false, apiUrl: "http://localhost:4000", jobs: false };
  const bare = probesFromEnv({}, deps).map((p) => p.id);
  assert.deepEqual(bare, ["api", "database", "webchat"]);
  const full = probesFromEnv(
    { OPENROUTER_API_KEY: "x", TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", META_WHATSAPP_ACCESS_TOKEN: "m", RESEND_API_KEY: "r" },
    { ...deps, ping: async () => true, redis: true, jobs: true },
  ).map((p) => p.id);
  assert.deepEqual(full, ["api", "database", "redis", "jobs", "ai", "voice", "whatsapp", "webchat", "email"]);
});

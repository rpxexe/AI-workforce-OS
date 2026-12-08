// Needs the database from .env to be running (pnpm infra:up && pnpm db:migrate).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "@workforce/database";
import type { DemoSlots } from "@workforce/shared";
import { demoSlots } from "./demo.ts";
import { testApp } from "./testing.ts";

let app: Awaited<ReturnType<typeof testApp>>;
const emails: string[] = [];

before(async () => {
  app = await testApp();
});
after(async () => {
  await prisma.demoRequest.deleteMany({ where: { email: { in: emails } } });
  await app.close();
});

test("demoSlots: weekdays only, team hours in the team's zone, two hours ahead, taken slots left out", () => {
  // Monday 2026-12-07 09:00 in Kolkata (03:30 UTC).
  const now = new Date("2026-12-07T03:30:00Z");
  const slots = demoSlots(now, "Asia/Kolkata");
  // The first slot is 11:00 Kolkata (10:00 is under two hours away), the last of the day 17:30.
  assert.equal(slots[0]!.toISOString(), "2026-12-07T05:30:00.000Z");
  assert.ok(slots.some((s) => s.toISOString() === "2026-12-07T12:00:00.000Z"));
  assert.ok(!slots.some((s) => s.toISOString() === "2026-12-07T12:30:00.000Z"));
  // No Saturday or Sunday (12, 13 December).
  assert.ok(!slots.some((s) => s.toISOString().startsWith("2026-12-12") || s.toISOString().startsWith("2026-12-13")));
  // 14 days from Monday: 10 weekdays of 16 slots, minus the two gone on the first morning.
  assert.equal(slots.length, 10 * 16 - 2);
  const taken = demoSlots(now, "Asia/Kolkata", new Set([slots[0]!.getTime()]));
  assert.equal(taken[0]!.toISOString(), slots[1]!.toISOString());
});

test("demoSlots: a zone with daylight saving keeps local hours across the change", () => {
  // New York leaves daylight saving on Sunday 2026-11-01: 10:00 is 14:00 UTC before, 15:00 UTC after.
  const slots = demoSlots(new Date("2026-10-29T00:00:00Z"), "America/New_York").map((s) => s.toISOString());
  assert.ok(slots.includes("2026-10-30T14:00:00.000Z"));
  assert.ok(slots.includes("2026-11-02T15:00:00.000Z"));
});

const form = (startsAt: string, email: string) => ({
  name: "Dana Test",
  email,
  company: "Example Ltd",
  phone: "",
  teamSize: "11-50",
  useCase: "Inbound support calls",
  startsAt,
  timezone: "Europe/London",
});

test("POST /demo/requests books a free slot once; the slot leaves the list; a taken or made-up time is refused", async () => {
  const { slots } = (await app.inject({ method: "GET", url: "/demo/slots" })).json<DemoSlots>();
  const slot = slots.at(-1)!; // the furthest one, least likely to clash with a real booking
  const email = `demo-${Date.now()}@example.com`;
  emails.push(email);

  const booked = await app.inject({ method: "POST", url: "/demo/requests", payload: form(slot, email) });
  assert.equal(booked.statusCode, 201, booked.body);
  const row = await prisma.demoRequest.findFirstOrThrow({ where: { email } });
  assert.equal(row.phone, null);
  assert.equal(row.startsAt.toISOString(), slot);

  const after = (await app.inject({ method: "GET", url: "/demo/slots" })).json<DemoSlots>();
  assert.ok(!after.slots.includes(slot));
  assert.equal((await app.inject({ method: "POST", url: "/demo/requests", payload: form(slot, email) })).statusCode, 409);
  assert.equal((await app.inject({ method: "POST", url: "/demo/requests", payload: form("2026-01-03T10:07:00.000Z", email) })).statusCode, 400);
  assert.equal((await app.inject({ method: "POST", url: "/demo/requests", payload: { ...form(slots[0]!, email), timezone: "Mars/Base" } })).statusCode, 400);
});

test("POST /demo/requests: a filled honeypot looks booked but saves nothing", async () => {
  const { slots } = (await app.inject({ method: "GET", url: "/demo/slots" })).json<DemoSlots>();
  const email = `demo-bot-${Date.now()}@example.com`;
  emails.push(email);
  const res = await app.inject({ method: "POST", url: "/demo/requests", payload: { ...form(slots[0]!, email), website: "http://spam.example" } });
  assert.equal(res.statusCode, 201);
  assert.equal(await prisma.demoRequest.count({ where: { email } }), 0);
});

test("GET /platform/demo-requests needs a platform admin", async () => {
  assert.equal((await app.inject({ method: "GET", url: "/platform/demo-requests" })).statusCode, 401);
});

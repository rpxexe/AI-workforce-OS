// Needs the database from .env to be running (pnpm infra:up && pnpm db:migrate).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "@workforce/database";
import { demoRequestSchemaFor, type DemoBooked, type DemoSlots } from "@workforce/shared";
import { buildApp } from "./app.ts";
import { demoSlots } from "./demo.ts";
import { googleCalendar, type DemoCalendar } from "./google-calendar.ts";
import { headerAuth } from "./testing.ts";

let app: Awaited<ReturnType<typeof buildApp>>;
const emails: string[] = [];
// A stand-in for the team's Google Calendar: records each event and answers with a Meet link.
const events: Parameters<DemoCalendar["createEvent"]>[0][] = [];
const calendar: DemoCalendar = {
  async createEvent(e) {
    events.push(e);
    return { eventId: `evt-${events.length}`, meetingUrl: "https://meet.google.com/abc-defg-hij", calendarUrl: "https://calendar.google.com/event?eid=x" };
  },
};

before(async () => {
  app = await buildApp({ authenticate: headerAuth, logger: false, demoCalendar: calendar });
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
  assert.deepEqual(booked.json<DemoBooked>(), { startsAt: slot, meetingUrl: "https://meet.google.com/abc-defg-hij" });
  const row = await prisma.demoRequest.findFirstOrThrow({ where: { email } });
  assert.equal(row.phone, null);
  assert.equal(row.startsAt.toISOString(), slot);
  // On the team calendar for the slot, the booking id as the Meet request id, and the links saved.
  const event = events.at(-1)!;
  assert.equal(event.requestId, row.id);
  assert.equal(event.startsAt.toISOString(), slot);
  assert.equal(event.endsAt.getTime() - event.startsAt.getTime(), 30 * 60_000);
  assert.equal(event.title, "Avoxbot demo: Example Ltd");
  assert.equal(row.calendarEventId, `evt-${events.length}`);
  assert.equal(row.meetingUrl, "https://meet.google.com/abc-defg-hij");

  const after = (await app.inject({ method: "GET", url: "/demo/slots" })).json<DemoSlots>();
  assert.ok(!after.slots.includes(slot));
  assert.equal((await app.inject({ method: "POST", url: "/demo/requests", payload: form(slot, email) })).statusCode, 409);
  assert.equal((await app.inject({ method: "POST", url: "/demo/requests", payload: form("2026-01-03T10:07:00.000Z", email) })).statusCode, 400);
  assert.equal((await app.inject({ method: "POST", url: "/demo/requests", payload: { ...form(slots[0]!, email), timezone: "Mars/Base" } })).statusCode, 400);
});

test("POST /demo/requests with capacity 2: a slot stays listed after one booking and fills at two, even in parallel", async () => {
  const app2 = await buildApp({ authenticate: headerAuth, logger: false, demoCalendar: calendar, demoSlotCapacity: 2 });
  try {
    const { slots } = (await app2.inject({ method: "GET", url: "/demo/slots" })).json<DemoSlots>();
    const slot = slots.at(-2)!; // not the one the test above fills
    const book = (n: number) => {
      const email = `demo-cap-${n}-${Date.now()}@example.com`;
      emails.push(email);
      // Each from its own address, clear of the per-network hourly limit the other tests use up.
      return app2.inject({ method: "POST", url: "/demo/requests", payload: form(slot, email), remoteAddress: `198.51.100.${n}` });
    };
    assert.equal((await book(1)).statusCode, 201);
    assert.ok((await app2.inject({ method: "GET", url: "/demo/slots" })).json<DemoSlots>().slots.includes(slot));
    // Two at once for the last place: exactly one gets it.
    const codes = (await Promise.all([book(2), book(3)])).map((r) => r.statusCode).sort();
    assert.deepEqual(codes, [201, 409]);
    assert.equal(await prisma.demoRequest.count({ where: { startsAt: new Date(slot) } }), 2);
    assert.ok(!(await app2.inject({ method: "GET", url: "/demo/slots" })).json<DemoSlots>().slots.includes(slot));
  } finally {
    await app2.close();
  }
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

test("googleCalendar: signs in with the refresh token once, creates a Meet event that emails nobody", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url.startsWith("https://oauth2.googleapis.com/token")) return Response.json({ access_token: "tok", expires_in: 3600 });
    return Response.json({ id: "evt1", htmlLink: "https://calendar.google.com/e/1", hangoutLink: "https://meet.google.com/xyz" });
  }) as typeof fetch;
  const cal = googleCalendar({ clientId: "id", clientSecret: "secret", refreshToken: "refresh", calendarId: "team@example.com" }, fake);
  const e = { requestId: "r1", title: "Demo", description: "d", startsAt: new Date("2026-12-10T05:00:00Z"), endsAt: new Date("2026-12-10T05:30:00Z") };
  assert.deepEqual(await cal.createEvent(e), { eventId: "evt1", meetingUrl: "https://meet.google.com/xyz", calendarUrl: "https://calendar.google.com/e/1" });
  await cal.createEvent({ ...e, requestId: "r2" });
  assert.equal(calls.filter((c) => c.url.includes("oauth2")).length, 1); // the token is reused
  const insert = calls[1]!;
  assert.equal(insert.url, "https://www.googleapis.com/calendar/v3/calendars/team%40example.com/events?conferenceDataVersion=1&sendUpdates=none");
  assert.equal((insert.init.headers as Record<string, string>).authorization, "Bearer tok");
  const body = JSON.parse(String(insert.init.body)) as { attendees?: unknown; conferenceData: { createRequest: { requestId: string; conferenceSolutionKey: { type: string } } } };
  assert.equal(body.attendees, undefined);
  assert.deepEqual(body.conferenceData.createRequest, { requestId: "r1", conferenceSolutionKey: { type: "hangoutsMeet" } });
});

test("googleCalendar: a refused event is an error", async () => {
  const fake = (async (url: string) =>
    url.includes("oauth2") ? Response.json({ access_token: "tok" }) : Response.json({ error: { message: "Not Found" } }, { status: 404 })) as typeof fetch;
  const cal = googleCalendar({ clientId: "id", clientSecret: "s", refreshToken: "r", calendarId: "primary" }, fake);
  await assert.rejects(cal.createEvent({ requestId: "r", title: "t", description: "", startsAt: new Date(), endsAt: new Date() }), /Not Found/);
});

test("demo form schema: names, phones and company; personal emails only when work emails are not required", () => {
  const valid = { name: "Anne-Marie O'Neil", email: " Priya@Gmail.com ", company: "Acme 2", phone: "+91 98765 43210", teamSize: "11-50", startsAt: "2026-12-10T05:00:00.000Z", timezone: "Asia/Kolkata" };
  const open = demoRequestSchemaFor({ workEmailOnly: false });
  const work = demoRequestSchemaFor({ workEmailOnly: true });
  const fieldErrors = (r: ReturnType<typeof open.safeParse>) => (r.success ? [] : r.error.issues.map((i) => String(i.path[0])));

  const ok = open.safeParse(valid);
  assert.ok(ok.success);
  assert.equal(ok.data.email, "priya@gmail.com"); // trimmed and lower-cased
  assert.deepEqual(fieldErrors(work.safeParse(valid)), ["email"]);
  assert.ok(work.safeParse({ ...valid, email: "priya@acme.in" }).success);

  assert.ok(open.safeParse({ ...valid, phone: "" }).success);
  assert.ok(open.safeParse({ ...valid, phone: undefined }).success);
  assert.ok(open.safeParse({ ...valid, name: "डॉ. शर्मा" }).success);
  for (const [field, value] of [
    ["name", "A"],
    ["name", "R2D2"],
    ["email", "priya@"],
    ["company", "--"],
    ["phone", "12345"],
    ["phone", "call me maybe"],
    ["phone", "+1234567890123456"],
    ["teamSize", "huge"],
    ["useCase", "x".repeat(1001)],
  ] as const)
    assert.deepEqual(fieldErrors(open.safeParse({ ...valid, [field]: value })), [field], `${field}: ${value}`);
});

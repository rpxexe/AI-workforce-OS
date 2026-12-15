// Needs the database from .env to be running (pnpm infra:up && pnpm db:migrate).
// Google is a fake fetch: the tests check what we send it and how its answers are used.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "@workforce/database";
import { defaultEmployeeConfig, type EmployeeDetail, type ExternalCalendarStatus, type GoogleCalendarStatus, type Workspace } from "@workforce/shared";
import { createToolExecutor, toolRegistry, zonedTime } from "@workforce/tools";
import { buildApp } from "./app.ts";
import { sealCredentials } from "@workforce/providers";
import { calendarSync, readState, signState } from "./calendar-sync.ts";
import { googleCalendar } from "./google-calendar.ts";
import { adminOf, deleteOrgs, headerAuth, memberOf, newOrg } from "./testing.ts";

const KEY = "k".repeat(40);
const IST = "Asia/Kolkata";
const org = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let employee: string;

type Call = { method: string; url: string; body: string };
const calls: Call[] = [];
const google = { revoked: false, busy: [] as unknown[] };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const idToken = `x.${Buffer.from(JSON.stringify({ email: "owner@example.com" })).toString("base64url")}.y`;
const fakeGoogle = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? "GET";
  calls.push({ method, url, body: String(init?.body ?? "") });
  if (url.startsWith("https://oauth2.googleapis.com/token")) {
    const form = new URLSearchParams(String(init?.body));
    if (form.get("grant_type") === "authorization_code")
      return form.get("code") === "good"
        ? json(200, { refresh_token: "rt-1", id_token: idToken, scope: "openid https://www.googleapis.com/auth/calendar.events email" })
        : json(400, { error: "invalid_grant", error_description: "Bad code" });
    return google.revoked ? json(400, { error: "invalid_grant" }) : json(200, { access_token: "at", expires_in: 3600 });
  }
  if (url.startsWith("https://oauth2.googleapis.com/revoke")) return json(200, {});
  if (method === "GET") return json(200, { timeZone: IST, items: google.busy });
  if (method === "POST") return json(200, { id: `g-${calls.length}`, hangoutLink: "https://meet.google.com/aaa-bbbb-ccc" });
  return json(200, {});
}) as typeof fetch;

before(async () => {
  app = await buildApp({ authenticate: headerAuth, logger: false, credentialsKey: KEY, googleCalendar: { oauth: { clientId: "cid", clientSecret: "cs" }, fetch: fakeGoogle } });
  ws = (await app.inject({ method: "GET", url: "/workspaces", headers: adminOf(org) })).json<Workspace[]>()[0]?.id ?? "";
  employee = (
    await app.inject({ method: "POST", url: `/workspaces/${ws}/employees`, headers: adminOf(org), payload: { ...defaultEmployeeConfig(IST), name: "Ava", role: "Sales" } })
  ).json<EmployeeDetail>().id;
  for (const [tool, p] of [["calendar_check_availability", "calendar:read"], ["calendar_reschedule", "calendar:write"], ["calendar_cancel", "calendar:write"], ["calendar_book_meeting", "calendar:write"]] as const)
    await prisma.toolPermission.create({ data: { employeeId: employee, tool, permissions: [p], config: tool === "calendar_book_meeting" ? { reminderMinutes: 0 } : {}, grantedBy: "test" } });
});
after(async () => {
  await deleteOrgs(org);
  await app.close();
});

test("the OAuth state is signed, expires, and refuses tampering", () => {
  const s = signState({ o: "o", w: "w", u: "u", e: Date.now() + 60_000 }, KEY);
  assert.deepEqual(readState(s, KEY)?.w, "w");
  assert.equal(readState(s, "z".repeat(40)), null);
  assert.equal(readState(`${Buffer.from(JSON.stringify({ o: "o", w: "other", u: "u", e: Date.now() + 60_000 })).toString("base64url")}.${s.split(".")[1]}`, KEY), null);
  assert.equal(readState(signState({ o: "o", w: "w", u: "u", e: Date.now() - 1 }, KEY), KEY), null);
  assert.equal(readState("garbage", KEY), null);
});

test("busy leaves out our own copies, free-marked, canceled and declined events; all-day events block the day", async () => {
  google.busy = [
    { start: { dateTime: "2026-12-10T10:00:00+05:30" }, end: { dateTime: "2026-12-10T11:00:00+05:30" } },
    { start: { dateTime: "2026-12-10T12:00:00+05:30" }, end: { dateTime: "2026-12-10T13:00:00+05:30" }, extendedProperties: { private: { workforceEventId: "x" } } },
    { start: { dateTime: "2026-12-10T13:00:00+05:30" }, end: { dateTime: "2026-12-10T14:00:00+05:30" }, transparency: "transparent" },
    { start: { dateTime: "2026-12-10T14:00:00+05:30" }, end: { dateTime: "2026-12-10T15:00:00+05:30" }, status: "cancelled" },
    { start: { dateTime: "2026-12-10T15:00:00+05:30" }, end: { dateTime: "2026-12-10T16:00:00+05:30" }, attendees: [{ self: true, responseStatus: "declined" }] },
    { start: { date: "2026-12-11" }, end: { date: "2026-12-12" } },
  ];
  const busy = await googleCalendar({ clientId: "c", clientSecret: "s", refreshToken: "r", calendarId: "primary" }, fakeGoogle).busy(new Date("2026-12-10T00:00:00Z"), new Date("2026-12-12T00:00:00Z"));
  assert.deepEqual(
    busy.map((b) => [b.startsAt.toISOString(), b.endsAt.toISOString()]),
    [
      ["2026-12-10T04:30:00.000Z", "2026-12-10T05:30:00.000Z"],
      ["2026-12-10T18:30:00.000Z", "2026-12-11T18:30:00.000Z"],
    ],
  );
});

test("connecting: only the admin who started it can finish, and the token is sealed", async () => {
  const off = await app.inject({ method: "GET", url: `/workspaces/${ws}/calendar/google`, headers: memberOf(org) });
  assert.deepEqual(off.json<GoogleCalendarStatus>(), { available: true, connection: null });
  assert.equal((await app.inject({ method: "POST", url: `/workspaces/${ws}/calendar/google/connect`, headers: memberOf(org) })).statusCode, 403);

  const { url } = (await app.inject({ method: "POST", url: `/workspaces/${ws}/calendar/google/connect`, headers: adminOf(org) })).json<{ url: string }>();
  const consent = new URL(url);
  assert.equal(consent.searchParams.get("redirect_uri"), "http://localhost:3000/calendar");
  assert.equal(consent.searchParams.get("access_type"), "offline");
  const state = consent.searchParams.get("state") ?? "";

  const otherAdmin = { ...adminOf(org), "x-test-user": "user_other" };
  const stolen = await app.inject({ method: "POST", url: "/calendar/google/finish", headers: otherAdmin, payload: { code: "good", state } });
  assert.equal(stolen.statusCode, 400);
  const badCode = await app.inject({ method: "POST", url: "/calendar/google/finish", headers: adminOf(org), payload: { code: "bad", state } });
  assert.equal(badCode.statusCode, 400);
  assert.match(badCode.json<{ error: string }>().error, /Bad code/);

  const done = await app.inject({ method: "POST", url: "/calendar/google/finish", headers: adminOf(org), payload: { code: "good", state } });
  assert.equal(done.statusCode, 200);
  assert.equal(done.json<GoogleCalendarStatus>().connection?.email, "owner@example.com");
  const row = await prisma.googleCalendarConnection.findUniqueOrThrow({ where: { workspaceId: ws } });
  assert.equal(row.organizationId, org);
  assert.ok(!row.encryptedToken.includes("rt-1"));
});

test("calendar tools read Google busy times and copy, move and cancel bookings there", async () => {
  const sync = calendarSync({ oauth: { clientId: "cid", clientSecret: "cs", redirectUri: "x" }, secret: KEY, fetch: fakeGoogle, log: app.log });
  const customer = await prisma.customer.create({ data: { organizationId: org, workspaceId: ws, externalId: "gc-1" } });
  const run = async (name: string, input: unknown, key: string) => {
    const out = await createToolExecutor(toolRegistry, { services: { startWorkflow: async () => ({ executionId: "x" }), sendSms: async () => ({ messageId: "x" }), sendWhatsApp: async () => {}, calendar: sync } }).execute(
      { id: key, name, input },
      { organizationId: org, workspaceId: ws, employeeId: employee, conversationId: `conv-${key}`, customerId: customer.id, channel: "web_chat", timezone: IST, workingHours: defaultEmployeeConfig(IST).workingHours },
      AbortSignal.timeout(10_000),
    );
    return JSON.parse(out.result.content) as Record<string, unknown>;
  };
  const d = new Date(Date.now() + 21 * 86_400_000);
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  const date = d.toISOString().slice(0, 10);
  google.busy = [{ start: { dateTime: `${date}T10:00:00+05:30` }, end: { dateTime: `${date}T11:00:00+05:30` } }];

  const av = await run("calendar_check_availability", { date, durationMinutes: 30 }, "gc-av");
  assert.deepEqual(av.busy, [{ start: "10:00", end: "11:00" }]);
  assert.equal((await run("calendar_book_meeting", { title: "Demo", date, time: "10:30" }, "gc-b1")).status, "conflict");

  calls.length = 0;
  const booked = await run("calendar_book_meeting", { title: "Demo", date, time: "14:00", attendeeName: "Rahul" }, "gc-b2");
  assert.equal(booked.status, "booked");
  assert.equal(booked.meetingUrl, "https://meet.google.com/aaa-bbbb-ccc");
  const insert = calls.find((c) => c.method === "POST" && c.url.includes("/events?"));
  assert.ok(insert);
  assert.ok(insert.url.includes("sendUpdates=none") && insert.url.includes("conferenceDataVersion=1"));
  const sent = JSON.parse(insert.body) as { attendees?: unknown; extendedProperties: { private: { workforceEventId: string } } };
  assert.equal(sent.attendees, undefined);
  assert.equal(sent.extendedProperties.private.workforceEventId, booked.eventId);
  const ev = await prisma.calendarEvent.findUniqueOrThrow({ where: { id: String(booked.eventId) } });
  assert.ok(ev.externalEventId);
  assert.equal(ev.externalProvider, "google");
  assert.equal(ev.meetingUrl, "https://meet.google.com/aaa-bbbb-ccc");

  // Our own copy on Google does not count against moving the booking 30 minutes later.
  google.busy = [{ start: { dateTime: `${date}T14:00:00+05:30` }, end: { dateTime: `${date}T14:30:00+05:30` }, extendedProperties: { private: { workforceEventId: ev.id } } }];
  assert.equal((await run("calendar_reschedule", { eventId: ev.id, newDate: date, newTime: "14:15" }, "gc-rs")).status, "rescheduled");
  const patch = calls.find((c) => c.method === "PATCH");
  assert.ok(patch);
  assert.ok(patch.url.includes(encodeURIComponent(ev.externalEventId!)));
  assert.equal(JSON.parse(patch.body).start.dateTime, zonedTime(date, "14:15", IST)!.toISOString());

  assert.equal((await run("calendar_cancel", { eventId: ev.id }, "gc-cn")).status, "canceled");
  assert.ok(calls.some((c) => c.method === "DELETE" && c.url.includes(encodeURIComponent(ev.externalEventId!))));

  // A ref of another provider is never sent to Google.
  calls.length = 0;
  await sync.move({ organizationId: org, workspaceId: ws }, { provider: "calcom", id: "x1" }, new Date(), new Date());
  await sync.cancel({ organizationId: org, workspaceId: ws }, { provider: "calcom", id: "x1" });
  assert.equal(calls.length, 0, "move of a calcom ref while only google is connected sends nothing");

  // Google access removed: the booking still stands, without a Meet link, and the dashboard is told.
  google.revoked = true;
  const sync2 = calendarSync({ oauth: { clientId: "cid", clientSecret: "cs", redirectUri: "x" }, secret: KEY, fetch: fakeGoogle, log: app.log });
  const out = await createToolExecutor(toolRegistry, { services: { startWorkflow: async () => ({ executionId: "x" }), sendSms: async () => ({ messageId: "x" }), sendWhatsApp: async () => {}, calendar: sync2 } }).execute(
    { id: "gc-b3", name: "calendar_book_meeting", input: { title: "Later", date, time: "16:00" } },
    { organizationId: org, workspaceId: ws, employeeId: employee, conversationId: "conv-gc-b3", customerId: customer.id, channel: "web_chat", timezone: IST },
    AbortSignal.timeout(10_000),
  );
  const later = JSON.parse(out.result.content) as Record<string, unknown>;
  assert.equal(later.status, "booked");
  assert.equal(later.meetingUrl, undefined);
  const status = (await app.inject({ method: "GET", url: `/workspaces/${ws}/calendar/google`, headers: memberOf(org) })).json<GoogleCalendarStatus>();
  assert.match(status.connection?.lastError ?? "", /connect Google Calendar again/);
  google.revoked = false;
});

test("disconnecting deletes the connection and revokes the grant", async () => {
  calls.length = 0;
  assert.equal((await app.inject({ method: "DELETE", url: `/workspaces/${ws}/calendar/google`, headers: memberOf(org) })).statusCode, 403);
  const res = await app.inject({ method: "DELETE", url: `/workspaces/${ws}/calendar/google`, headers: adminOf(org) });
  assert.equal(res.json<GoogleCalendarStatus>().connection, null);
  assert.equal(await prisma.googleCalendarConnection.count({ where: { workspaceId: ws } }), 0);
  assert.ok(calls.some((c) => c.url.includes("/revoke") && c.url.includes("rt-1")));
});

test("a test app without an OAuth client offers no Google Calendar", async () => {
  const plain = await buildApp({ authenticate: headerAuth, logger: false });
  try {
    const res = await plain.inject({ method: "GET", url: `/workspaces/${ws}/calendar/google`, headers: memberOf(org) });
    assert.equal(res.json<GoogleCalendarStatus>().available, false);
    assert.equal((await plain.inject({ method: "POST", url: `/workspaces/${ws}/calendar/google/connect`, headers: adminOf(org) })).statusCode, 503);
  } finally {
    await plain.close();
  }
});

const CAL_TOKEN = "cal_live_secret_token_123";
const cal = { revoked: false, calls: [] as Call[], rejected: [] as string[] };
const fakeCal = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? "GET";
  cal.calls.push({ method, url, body: String(init?.body ?? "") });
  if (cal.revoked) {
    cal.rejected.push(url);
    return json(401, { error: { message: "Invalid API key" } });
  }
  if (url.endsWith("/me")) return json(200, { data: { username: "ana-cal" } });
  if (url.endsWith("/event-types")) return json(200, { data: [{ id: 5, title: "30 min" }] });
  if (url.includes("/bookings?")) return json(200, { data: [] });
  if (method === "POST" && url.endsWith("/bookings")) return json(200, { data: { uid: "cal-uid-1", meetingUrl: "https://cal.com/video/x" } });
  return json(200, { data: {} });
}) as typeof fetch;

test("Cal.com: connect, pick an event type, book, and survive a revoked key", async () => {
  const other = newOrg();
  const ext = await buildApp({ authenticate: headerAuth, logger: false, credentialsKey: KEY, googleCalendar: { fetch: fakeCal } });
  const seen: string[] = [];
  const url = `/workspaces/${ws}/calendar/external`;
  const call = async (method: "GET" | "POST" | "PATCH" | "DELETE", path: string, headers: Record<string, string>, payload?: unknown) => {
    const res = await ext.inject({ method, url: `${url}${path}`, headers, payload: payload as object | undefined });
    seen.push(res.body);
    return res;
  };
  try {
    assert.equal((await call("GET", "", adminOf(other))).statusCode, 404);
    assert.deepEqual((await call("GET", "", memberOf(org))).json<ExternalCalendarStatus>(), { connection: null });
    assert.equal((await call("POST", "", memberOf(org), { provider: "calcom", token: CAL_TOKEN })).statusCode, 403);

    await prisma.googleCalendarConnection.create({ data: { organizationId: org, workspaceId: ws, email: "g@x.com", encryptedToken: "x", createdBy: "t" } });
    const blocked = await call("POST", "", adminOf(org), { provider: "calcom", token: CAL_TOKEN });
    assert.equal(blocked.statusCode, 409);
    assert.match(blocked.json<{ error: string }>().error, /Disconnect Google Calendar first/);
    await prisma.googleCalendarConnection.deleteMany({ where: { workspaceId: ws } });

    cal.revoked = true;
    const refused = await call("POST", "", adminOf(org), { provider: "calcom", token: CAL_TOKEN });
    assert.equal(refused.statusCode, 400);
    assert.match(refused.json<{ error: string }>().error, /Invalid API key/);
    cal.revoked = false;

    const done = await call("POST", "", adminOf(org), { provider: "calcom", token: CAL_TOKEN });
    assert.equal(done.statusCode, 200);
    const c = done.json<ExternalCalendarStatus>().connection;
    assert.equal(c?.label, "ana-cal");
    assert.equal(c?.eventType, null);
    assert.ok(!(await prisma.externalCalendarConnection.findUniqueOrThrow({ where: { workspaceId: ws } })).encryptedToken.includes(CAL_TOKEN));

    assert.deepEqual((await call("GET", "/event-types", memberOf(org))).json(), [{ id: "5", name: "30 min" }]);
    assert.equal((await call("PATCH", "", memberOf(org), { eventTypeId: "5" })).statusCode, 403);
    const picked = await call("PATCH", "", adminOf(org), { eventTypeId: "5" });
    assert.deepEqual(picked.json<ExternalCalendarStatus>().connection?.eventType, { id: "5", name: "30 min" });
    assert.equal((await call("PATCH", "", adminOf(org), { eventTypeId: "999" })).statusCode, 400);

    const sync = calendarSync({ oauth: null, secret: KEY, fetch: fakeCal, log: app.log });
    const customer = await prisma.customer.create({ data: { organizationId: org, workspaceId: ws, externalId: "ext-1" } });
    const run = async (name: string, input: unknown, key: string) => {
      const out = await createToolExecutor(toolRegistry, { services: { startWorkflow: async () => ({ executionId: "x" }), sendSms: async () => ({ messageId: "x" }), sendWhatsApp: async () => {}, calendar: sync } }).execute(
        { id: key, name, input },
        { organizationId: org, workspaceId: ws, employeeId: employee, conversationId: `conv-${key}`, customerId: customer.id, channel: "web_chat", timezone: IST, workingHours: defaultEmployeeConfig(IST).workingHours },
        AbortSignal.timeout(10_000),
      );
      return JSON.parse(out.result.content) as Record<string, unknown>;
    };
    const d = new Date(Date.now() + 28 * 86_400_000);
    while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
    const date = d.toISOString().slice(0, 10);

    cal.calls.length = 0;
    const booked = await run("calendar_book_meeting", { title: "Demo", date, time: "11:00", attendeeName: "Rahul", attendeeEmail: "rahul@example.com" }, "ex-b1");
    assert.equal(booked.status, "booked");
    assert.ok(cal.calls.some((x) => x.method === "POST" && x.url.endsWith("/bookings")));
    const ev = await prisma.calendarEvent.findUniqueOrThrow({ where: { id: String(booked.eventId) } });
    assert.equal(ev.externalProvider, "calcom");
    assert.equal(ev.externalEventId, "cal-uid-1");

    cal.revoked = true;
    const av = await run("calendar_check_availability", { date, durationMinutes: 30 }, "ex-av");
    assert.ok(Array.isArray(av.free) && av.free.length > 0);
    assert.ok(cal.rejected.some((u) => u.includes("/bookings")), "the revoked key was really refused on /bookings");
    const later = await run("calendar_book_meeting", { title: "Later", date, time: "15:00", attendeeEmail: "r@example.com" }, "ex-b2");
    assert.equal(later.status, "booked");
    const laterRow = await prisma.calendarEvent.findUniqueOrThrow({ where: { id: String(later.eventId) } });
    assert.equal(laterRow.externalProvider, null);
    assert.equal(laterRow.externalEventId, null);
    const failing = await call("GET", "", memberOf(org));
    assert.match(failing.json<ExternalCalendarStatus>().connection?.lastError ?? "", /Invalid API key/);
    cal.revoked = false;

    assert.equal((await call("DELETE", "", memberOf(org))).statusCode, 403);
    assert.equal((await call("DELETE", "", adminOf(org))).json<ExternalCalendarStatus>().connection, null);
    assert.ok(seen.every((b) => !b.includes(CAL_TOKEN)), "the token never appears in a response");
  } finally {
    await prisma.externalCalendarConnection.deleteMany({ where: { workspaceId: ws } });
    await ext.close();
  }
});

test("a busy-only Calendly account: our own copies are dropped by id, and the plan refusal is not an alert", async () => {
  const day = 86_400_000;
  const start = new Date(Date.now() + day).toISOString();
  const end = new Date(Date.now() + day + 3_600_000).toISOString();
  const uri = (id: string) => `https://api.calendly.com/scheduled_events/${id}`;
  const fakeCalendly = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/user_busy_times")) return json(200, { collection: [{ start_time: start, end_time: end, event: { uri: uri("own-1") } }, { start_time: start, end_time: end, event: { uri: uri("foreign-1") } }] });
    if (init?.method === "POST" && url.endsWith("/invitees")) return json(403, {});
    return json(200, {});
  }) as typeof fetch;
  const scope = { organizationId: org, workspaceId: ws };
  const customer = await prisma.customer.create({ data: { organizationId: org, workspaceId: ws, externalId: "busy-only" } });
  await prisma.calendarEvent.create({ data: { ...scope, employeeId: employee, customerId: customer.id, title: "Mine", startsAt: new Date(start), endsAt: new Date(end), timezone: IST, externalProvider: "calendly", externalEventId: "own-1" } });
  await prisma.externalCalendarConnection.create({
    data: { ...scope, provider: "calendly", label: "a@x.com", encryptedToken: sealCredentials({ token: "t" }, KEY), config: { userUri: "https://api.calendly.com/users/U", eventTypeId: "https://api.calendly.com/event_types/ET" }, createdBy: "t" },
  });
  try {
    const sync = calendarSync({ oauth: null, secret: KEY, fetch: fakeCalendly, log: app.log });
    const busy = await sync.busy(scope, new Date(Date.now() + day / 2), new Date(Date.now() + 2 * day));
    assert.equal(busy.length, 1, "own-1 dropped, foreign-1 kept");

    await prisma.externalCalendarConnection.update({ where: { workspaceId: ws }, data: { lastError: "Old failure", lastErrorAt: new Date() } });
    const pushed = await sync.push(scope, { id: "e1", title: "T", attendeeEmail: "a@b.co", timezone: IST, startsAt: new Date(start), endsAt: new Date(end) });
    assert.equal(pushed, null);
    const row = await prisma.externalCalendarConnection.findUniqueOrThrow({ where: { workspaceId: ws } });
    assert.equal(row.lastError, null, "an expected skip clears the old error");
    assert.equal(row.lastErrorAt, null);
  } finally {
    await prisma.externalCalendarConnection.deleteMany({ where: { workspaceId: ws } });
  }
});

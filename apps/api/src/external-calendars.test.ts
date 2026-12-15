import assert from "node:assert/strict";
import { test } from "node:test";
import { calComCalendar } from "./cal-com.ts";
import { calendlyCalendar } from "./calendly.ts";
import { CalendarError } from "./google-calendar.ts";

type Call = { method: string; url: string; headers: Record<string, string>; body: unknown };
const fake = (reply: (c: Call) => { status?: number; json: unknown }) => {
  const calls: Call[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const c = { method: init.method ?? "GET", url, headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(init.body as string) : undefined };
    calls.push(c);
    const r = reply(c);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
};
const e = { id: "ev1", title: "Demo", attendee: "Ana", attendeeEmail: "ana@x.com", timezone: "Europe/Paris", startsAt: new Date("2030-01-01T10:00:00Z"), endsAt: new Date("2030-01-01T10:30:00Z") };

test("cal.com: busy maps bookings", async () => {
  const f = fake(() => ({ json: { data: [{ uid: "u1", start: "2030-01-01T10:00:00Z", end: "2030-01-01T11:00:00Z" }] } }));
  const r = await calComCalendar({ apiKey: "k", eventTypeId: "5", fetch: f.fetch }).busy(new Date("2030-01-01T00:00:00Z"), new Date("2030-01-02T00:00:00Z"));
  assert.deepEqual(r, [{ startsAt: new Date("2030-01-01T10:00:00Z"), endsAt: new Date("2030-01-01T11:00:00Z"), id: "u1" }]);
  assert.match(f.calls[0]!.url, /\/bookings\?status=upcoming&afterStart=/);
  assert.equal(f.calls[0]!.headers.authorization, "Bearer k");
  assert.ok(f.calls[0]!.headers["cal-api-version"]);
});

test("cal.com: busy asks for a wider range and keeps only bookings overlapping the window", async () => {
  const f = fake(() => ({
    json: {
      data: [
        { uid: "before", start: "2029-12-31T20:00:00Z", end: "2029-12-31T23:00:00Z" },
        { uid: "straddle-start", start: "2029-12-31T23:30:00Z", end: "2030-01-01T00:30:00Z" },
        { uid: "inside", start: "2030-01-01T10:00:00Z", end: "2030-01-01T11:00:00Z" },
        { uid: "straddle-end", start: "2030-01-01T23:30:00Z", end: "2030-01-02T01:00:00Z" },
        { uid: "after", start: "2030-01-02T02:00:00Z", end: "2030-01-02T03:00:00Z" },
      ],
    },
  }));
  const r = await calComCalendar({ apiKey: "k", eventTypeId: "5", fetch: f.fetch }).busy(new Date("2030-01-01T00:00:00Z"), new Date("2030-01-02T00:00:00Z"));
  assert.deepEqual(r.map((b) => b.id), ["straddle-start", "inside", "straddle-end"]);
  const q = new URL(f.calls[0]!.url).searchParams;
  assert.equal(q.get("afterStart"), "2029-12-31T00:00:00.000Z");
  assert.equal(q.get("beforeEnd"), "2030-01-03T00:00:00.000Z");
});

test("cal.com: busy follows pagination, two pages, and stops at five", async () => {
  const win = [new Date("2030-01-01T00:00:00Z"), new Date("2030-01-02T00:00:00Z")] as const;
  const page = (c: Call, n: number, next: boolean) => ({ json: { data: [{ uid: `u${new URL(c.url).searchParams.get("skip")}`, start: "2030-01-01T10:00:00Z", end: "2030-01-01T11:00:00Z" }].slice(0, n), pagination: { hasNextPage: next } } });
  const two = fake((c) => page(c, 1, new URL(c.url).searchParams.get("skip") === "0"));
  const r = await calComCalendar({ apiKey: "k", eventTypeId: "5", fetch: two.fetch }).busy(...win);
  assert.deepEqual(r.map((b) => b.id), ["u0", "u100"]);
  const endless = fake((c) => page(c, 1, true));
  assert.equal((await calComCalendar({ apiKey: "k", eventTypeId: "5", fetch: endless.fetch }).busy(...win)).length, 5);
  assert.equal(endless.calls.length, 5);
});

test("cal.com: create sends body, no email makes no call", async () => {
  const f = fake(() => ({ json: { data: { uid: "u2", meetingUrl: "https://meet/x" } } }));
  const c = calComCalendar({ apiKey: "k", eventTypeId: "5", fetch: f.fetch });
  assert.deepEqual(await c.create(e), { id: "u2", meetingUrl: "https://meet/x" });
  assert.deepEqual(f.calls[0]!.body, { start: "2030-01-01T10:00:00.000Z", eventTypeId: 5, attendee: { name: "Ana", email: "ana@x.com", timeZone: "Europe/Paris" }, metadata: { workforceEventId: "ev1" } });
  assert.equal(await c.create({ ...e, attendeeEmail: null }), null);
  assert.equal(await calComCalendar({ apiKey: "k", eventTypeId: null, fetch: f.fetch }).create(e), null);
  assert.equal(f.calls.length, 1);
});

test("cal.com: move returns new uid, cancel posts, 401 throws vendor message", async () => {
  const f = fake((c) => (c.url.endsWith("/cancel") ? { status: 401, json: { error: { message: "Invalid API key" } } } : { json: { data: { uid: "new" } } }));
  const c = calComCalendar({ apiKey: "k", eventTypeId: "5", fetch: f.fetch });
  assert.equal(await c.move("old", e.startsAt, e.endsAt), "new");
  assert.match(f.calls[0]!.url, /\/bookings\/old\/reschedule$/);
  await assert.rejects(c.cancel("old"), (err: Error) => err instanceof CalendarError && /Invalid API key/.test(err.message));
});

const evType = "https://api.calendly.com/event_types/ET";
const user = "https://api.calendly.com/users/U";
test("calendly: busy maps, ids from event uri", async () => {
  const f = fake(() => ({ json: { collection: [{ start_time: "2030-01-01T10:00:00Z", end_time: "2030-01-01T11:00:00Z", event: { uri: "https://api.calendly.com/scheduled_events/abc" } }, { start_time: "2030-01-01T12:00:00Z", end_time: "2030-01-01T13:00:00Z" }] } }));
  const r = await calendlyCalendar({ token: "t", userUri: user, eventTypeUri: evType, fetch: f.fetch }).busy(new Date("2030-01-01T00:00:00Z"), new Date("2030-01-02T00:00:00Z"));
  assert.equal(r.length, 2);
  assert.equal(r[0]!.id, "abc");
  assert.equal(r[1]!.id, undefined);
});

test("calendly: busy over 10 days makes 2 requests", async () => {
  const f = fake(() => ({ json: { collection: [] } }));
  const from = new Date(Date.now() + 86_400_000);
  await calendlyCalendar({ token: "t", userUri: user, eventTypeUri: evType, fetch: f.fetch }).busy(from, new Date(from.getTime() + 10 * 86_400_000));
  assert.equal(f.calls.length, 2);
});

test("calendly: create, no-email, 403 plan message", async () => {
  const f = fake((c) => (c.url.includes("/scheduled_events/") ? { json: { resource: { location: { join_url: "https://zoom/1" } } } } : { json: { resource: { event: "https://api.calendly.com/scheduled_events/ev9" } } }));
  const c = calendlyCalendar({ token: "t", userUri: user, eventTypeUri: evType, fetch: f.fetch });
  assert.deepEqual(await c.create(e), { id: "ev9", meetingUrl: "https://zoom/1" });
  assert.deepEqual(f.calls[0]!.body, { event_type: evType, start_time: "2030-01-01T10:00:00.000Z", invitee: { name: "Ana", email: "ana@x.com", timezone: "Europe/Paris" } });
  assert.equal(await c.create({ ...e, attendeeEmail: null }), null);
  assert.equal(f.calls.length, 2);
  const denied = calendlyCalendar({ token: "t", userUri: user, eventTypeUri: evType, fetch: fake(() => ({ status: 403, json: { message: "no" } })).fetch });
  await assert.rejects(denied.create(e), { message: "Your Calendly plan cannot book through the API: busy times only" });
});

test("calendly: move cancels then books, returns new id; 401 message", async () => {
  const f = fake((c) => {
    if (c.url.includes("/invitees?")) return { json: { collection: [{ name: "Ana", email: "ana@x.com", timezone: "Europe/Paris" }] } };
    if (c.url.endsWith("/invitees")) return { json: { resource: { event: "https://api.calendly.com/scheduled_events/new1" } } };
    return { json: {} };
  });
  const c = calendlyCalendar({ token: "t", userUri: user, eventTypeUri: evType, fetch: f.fetch });
  assert.equal(await c.move("old1", e.startsAt, e.endsAt), "new1");
  assert.match(f.calls.find((x) => x.method === "POST")!.url, /\/scheduled_events\/old1\/cancellation$/);
  const bad = calendlyCalendar({ token: "t", userUri: user, eventTypeUri: evType, fetch: fake(() => ({ status: 401, json: { title: "Unauthenticated", message: "The access token is invalid" } })).fetch });
  await assert.rejects(bad.cancel("x"), /The access token is invalid/);
});

test("calendly: when the new booking fails after the cancel, move says the old one is gone", async () => {
  const f = fake((c) => {
    if (c.url.includes("/invitees?")) return { json: { collection: [{ name: "Ana", email: "ana@x.com" }] } };
    if (c.url.endsWith("/invitees")) return { status: 409, json: { message: "That time is no longer available" } };
    return { json: {} };
  });
  const c = calendlyCalendar({ token: "t", userUri: user, eventTypeUri: evType, fetch: f.fetch });
  await assert.rejects(
    c.move("old1", e.startsAt, e.endsAt),
    (err: Error & { kind?: string }) => err.kind === "lost" && err.message === "Calendly cancelled the old booking but could not book the new time: Calendly refused: That time is no longer available",
  );
  assert.ok(f.calls.some((x) => x.url.endsWith("/scheduled_events/old1/cancellation")));
});

test("calendly: the plan 403 is an expected error", async () => {
  const denied = calendlyCalendar({ token: "t", userUri: user, eventTypeUri: evType, fetch: fake(() => ({ status: 403, json: {} })).fetch });
  await assert.rejects(denied.create(e), (err: Error & { kind?: string }) => err.kind === "expected");
});

test("calendly: busy windows are requested in parallel", async () => {
  let open = 0;
  let peak = 0;
  const fetch = (async () => {
    peak = Math.max(peak, ++open);
    await new Promise((r) => setTimeout(r, 20));
    open--;
    return new Response(JSON.stringify({ collection: [] }));
  }) as unknown as typeof globalThis.fetch;
  const from = new Date(Date.now() + 86_400_000);
  await calendlyCalendar({ token: "t", userUri: user, eventTypeUri: evType, fetch }).busy(from, new Date(from.getTime() + 20 * 86_400_000));
  assert.equal(peak, 3);
});

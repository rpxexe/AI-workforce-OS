// Needs the database from .env to be running (pnpm infra:up && pnpm db:migrate).
// Call lists: creating one (what gets skipped and why), the preview, status changes, tenant isolation.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "@workforce/database";
import { defaultEmployeeConfig, type CallListDetail, type CallListPreview, type CallListSummary, type EmployeeDetail, type Workspace } from "@workforce/shared";
import { runCallLists } from "./call-list-sweep.ts";
import { adminOf, deleteOrgs, memberOf, newOrg, testApp } from "./testing.ts";

const orgA = newOrg();
const orgB = newOrg();
let app: Awaited<ReturnType<typeof testApp>>;
let ws: string;
let wsB: string;
let ava: string;
let draft: string;
// Phone numbers are unique across organizations: random ones keep a crashed earlier run from blocking this one.
const OUR_NUMBER = `+1555${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`;

type Headers = Record<string, string>;
const call = (method: "GET" | "POST" | "DELETE", url: string, payload?: object, headers: Headers = adminOf(orgA)) =>
  app.inject({ method, url, headers, ...(payload && { payload }) });
const create = (body: object, headers?: Headers) => call("POST", `/workspaces/${ws}/call-lists`, { name: "Leads", employeeId: ava, ...body }, headers);
const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000);

before(async () => {
  app = await testApp();
  await app.ready();
  const workspaceOf = async (org: string) => (await call("GET", "/workspaces", undefined, adminOf(org))).json<Workspace[]>()[0]?.id ?? "";
  ws = await workspaceOf(orgA);
  wsB = await workspaceOf(orgB);
  const employee = async (name: string) =>
    (await call("POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig("Asia/Kolkata"), name, role: "Sales" })).json<EmployeeDetail>().id;
  ava = await employee("Ava");
  draft = await employee("Draft");
  assert.equal((await call("POST", `/workspaces/${ws}/employees/${ava}/publish`, { version: 1 })).statusCode, 200);
  await prisma.phoneNumber.create({ data: { organizationId: orgA, workspaceId: ws, employeeId: ava, number: OUR_NUMBER, provider: "twilio", providerNumberId: "PN1", greeting: "Hi", createdBy: "user_admin" } });
  // Earlier calls: answered outbound, unanswered outbound, answered inbound, answered but 0 s.
  const base = { organizationId: orgA, workspaceId: ws, employeeId: ava, employeeVersion: 1, greeting: "Hi" };
  await prisma.call.createMany({
    data: [
      { ...base, direction: "OUTBOUND", status: "COMPLETED", durationSec: 60, from: OUR_NUMBER, to: "+919876543210", createdAt: daysAgo(3) },
      { ...base, direction: "OUTBOUND", status: "NO_ANSWER", from: OUR_NUMBER, to: "+919876543211", createdAt: daysAgo(1) },
      { ...base, direction: "INBOUND", status: "COMPLETED", durationSec: 20, from: "+919876543212", to: OUR_NUMBER, createdAt: daysAgo(2) },
      { ...base, direction: "OUTBOUND", status: "COMPLETED", durationSec: 30, from: OUR_NUMBER, to: "+919876543214", createdAt: daysAgo(45) },
    ],
  });
});
after(async () => {
  await app.close();
  await deleteOrgs(orgA, orgB);
});

test("creating a list skips invalid numbers, duplicates and numbers answered in the last 30 days", async () => {
  const rows = [
    { row: 2, phone: "98765 43210", name: "Rishabh", location: "Mumbai", budget: "2 Cr" },
    { row: 3, phone: "9876543211" },
    { row: 4, phone: "+91 98765 43212" },
    { row: 5, phone: "+919876543210" },
    { row: 6, phone: "abc" },
    { row: 7, phone: "9876543213" },
    { row: 8, phone: "9876543214" },
  ];
  const res = await create({ rows });
  assert.equal(res.statusCode, 201, res.payload);
  const list = res.json<CallListDetail>();
  assert.equal(list.status, "DRAFT");
  assert.equal(list.employeeName, "Ava");
  assert.deepEqual(
    list.entries.map((e) => [e.row, e.phone, e.status, e.skipReason]),
    [
      [2, "+919876543210", "SKIPPED", "called_before"],
      [3, "+919876543211", "PENDING", null],
      [4, "+919876543212", "SKIPPED", "called_before"],
      [5, "+919876543210", "SKIPPED", "duplicate"],
      [6, "abc", "SKIPPED", "invalid_number"],
      [7, "+919876543213", "PENDING", null],
      [8, "+919876543214", "PENDING", null],
    ],
  );
  assert.ok(list.entries[0]?.previousCall?.id);
  assert.deepEqual([list.entries[0]?.name, list.entries[0]?.location, list.entries[0]?.budget], ["Rishabh", "Mumbai", "2 Cr"]);
  assert.equal(list.total, 7);
  assert.deepEqual([list.counts.PENDING, list.counts.SKIPPED], [3, 4]);

  // Not skipping: answered numbers are called again; duplicates and bad numbers are still skipped.
  const all = (await create({ rows, skipCalledWithinDays: null })).json<CallListDetail>();
  assert.deepEqual(all.entries.map((e) => e.status), ["PENDING", "PENDING", "PENDING", "SKIPPED", "SKIPPED", "PENDING", "PENDING"]);
});

test("preview reports the last answered call per number", async () => {
  const res = await call("POST", `/workspaces/${ws}/call-lists/preview`, { phones: ["+919876543210", "+919876543211", "+919876543212"] });
  assert.equal(res.statusCode, 200, res.payload);
  const preview = res.json<CallListPreview>();
  assert.equal(preview[0]?.lastCall?.status, "COMPLETED");
  assert.equal(preview[1]?.lastCall, null);
  assert.ok(preview[2]?.lastCall);
});

test("lists are tenant-scoped and only admins change them", async () => {
  const list = (await create({ rows: [{ row: 2, phone: "+919800000001" }] })).json<CallListDetail>();
  assert.equal((await call("GET", `/workspaces/${wsB}/call-lists/${list.id}`, undefined, adminOf(orgB))).statusCode, 404);
  assert.equal((await call("GET", `/workspaces/${ws}/call-lists/${list.id}`, undefined, adminOf(orgB))).statusCode, 404);
  assert.equal((await call("DELETE", `/workspaces/${wsB}/call-lists/${list.id}`, undefined, adminOf(orgB))).statusCode, 404);
  assert.equal((await create({ rows: [{ row: 2, phone: "+919800000001" }] }, memberOf(orgA))).statusCode, 403);
  assert.equal((await call("POST", `/workspaces/${wsB}/call-lists`, { name: "X", employeeId: ava, rows: [{ row: 2, phone: "+919800000001" }] }, adminOf(orgB))).statusCode, 404);
  assert.equal((await call("GET", `/workspaces/${ws}/call-lists/${list.id}`, undefined, memberOf(orgA))).statusCode, 200);
  const index = (await call("GET", `/workspaces/${ws}/call-lists`, undefined, memberOf(orgA))).json<CallListSummary[]>();
  assert.ok(index.some((l) => l.id === list.id));
  assert.deepEqual((await call("GET", `/workspaces/${wsB}/call-lists`, undefined, memberOf(orgB))).json(), []);
});

test("start refuses an unpublished employee; pause, retry, cancel and delete follow the status rules", async () => {
  const unpublished = (await create({ employeeId: draft, rows: [{ row: 2, phone: "+919800000002" }] })).json<CallListDetail>();
  const refused = await call("POST", `/workspaces/${ws}/call-lists/${unpublished.id}/start`);
  assert.equal(refused.statusCode, 409);
  assert.match(refused.json<{ error: string }>().error, /Publish this employee/);

  const list = (await create({ rows: [{ row: 2, phone: "+919800000003" }, { row: 3, phone: "+919800000004" }] })).json<CallListDetail>();
  const started = (await call("POST", `/workspaces/${ws}/call-lists/${list.id}/start`)).json<CallListDetail>();
  assert.equal(started.status, "RUNNING");
  assert.ok(started.startedAt);
  assert.deepEqual(started.phoneNumberIds, [(await prisma.phoneNumber.findUniqueOrThrow({ where: { number: OUR_NUMBER } })).id]);
  assert.equal((await call("DELETE", `/workspaces/${ws}/call-lists/${list.id}`)).statusCode, 409);
  assert.equal((await call("POST", `/workspaces/${ws}/call-lists/${list.id}/pause`)).json<CallListDetail>().status, "PAUSED");
  assert.equal((await call("POST", `/workspaces/${ws}/call-lists/${list.id}/pause`)).statusCode, 409);

  // Retry puts not-reached and failed rows back in the queue and runs the list again.
  await prisma.callListEntry.updateMany({ where: { callListId: list.id, row: 2 }, data: { status: "NOT_REACHED" } });
  await prisma.callListEntry.updateMany({ where: { callListId: list.id, row: 3 }, data: { status: "FAILED", error: "Busy line" } });
  await prisma.callList.update({ where: { id: list.id }, data: { status: "COMPLETED" } });
  const retried = (await call("POST", `/workspaces/${ws}/call-lists/${list.id}/retry`)).json<CallListDetail>();
  assert.equal(retried.status, "RUNNING");
  assert.deepEqual(retried.entries.map((e) => [e.status, e.error]), [["PENDING", null], ["PENDING", null]]);

  assert.equal((await call("POST", `/workspaces/${ws}/call-lists/${list.id}/cancel`)).json<CallListDetail>().status, "CANCELED");
  assert.equal((await call("POST", `/workspaces/${ws}/call-lists/${list.id}/start`)).statusCode, 409);
  assert.equal((await call("DELETE", `/workspaces/${ws}/call-lists/${list.id}`)).statusCode, 204);
  assert.equal((await call("GET", `/workspaces/${ws}/call-lists/${list.id}`)).statusCode, 404);
});

// ---- The sweep ----

// Monday 10:30 in Kolkata: inside the default working hours (Mon-Fri 09:00-17:00).
const OPEN = new Date("2026-12-07T05:00:00Z");
const quiet = { error: () => {}, warn: () => {} };
type Placed = { key: string; to: string; context: Record<string, string>; phoneNumberId?: string };
/** Places calls as Call rows (status QUEUED), like voice's placeCall, and records what it was asked. */
function fakePlace(fail?: (to: string) => Error | undefined) {
  const placed: Placed[] = [];
  const place = async (scope: { organizationId: string; workspaceId: string; idempotencyKey: string }, employeeId: string, body: { to: string; phoneNumberId?: string; context: Record<string, string> }) => {
    const error = fail?.(body.to);
    if (error) throw error;
    placed.push({ key: scope.idempotencyKey, to: body.to, context: body.context, phoneNumberId: body.phoneNumberId });
    const from = body.phoneNumberId ? (await prisma.phoneNumber.findUniqueOrThrow({ where: { id: body.phoneNumberId } })).number : OUR_NUMBER;
    return prisma.call.create({
      data: { organizationId: scope.organizationId, workspaceId: scope.workspaceId, employeeId, employeeVersion: 1, greeting: "Hi", direction: "OUTBOUND", status: "QUEUED", from, to: body.to, idempotencyKey: scope.idempotencyKey },
    });
  };
  return { placed, place };
}
/** A started list of `phones` (rows 2..), with only its own rows running. */
async function runningList(phones: string[], body: object = {}) {
  const list = (await create({ rows: phones.map((phone, i) => ({ row: i + 2, phone, name: `Lead ${i}`, location: "Pune", budget: "1 Cr" })), skipCalledWithinDays: null, ...body })).json<CallListDetail>();
  assert.equal((await call("POST", `/workspaces/${ws}/call-lists/${list.id}/start`)).statusCode, 200);
  return list.id;
}
const entriesOf = (id: string) => prisma.callListEntry.findMany({ where: { callListId: id }, orderBy: { row: "asc" } });
/** Stops every running list of the workspace, so one test's lists do not use the next one's slots. */
const stopAll = () => prisma.callList.updateMany({ where: { workspaceId: ws, status: "RUNNING" }, data: { status: "CANCELED" } });
const endCall = (callId: string | null, data: object) => prisma.call.update({ where: { id: callId! }, data });

test("sweep dials up to maxConcurrent per calling number across lists, and context reaches the call", async () => {
  await stopAll();
  const one = await runningList(["+919811000001", "+919811000002"], { maxConcurrent: 1 });
  const two = await runningList(["+919811000003", "+919811000004", "+919811000005"], { maxConcurrent: 2 });
  const { placed, place } = fakePlace();
  await runCallLists(place, quiet, { now: OPEN });
  // One number: a list dials only while the calls in flight on it, from every list, are under its own cap.
  // List one (cap 1) takes one; list two (cap 2) sees one in flight and takes one more.
  assert.deepEqual(placed.map((p) => p.to), ["+919811000001", "+919811000003"]);
  assert.deepEqual(placed[0]?.context, { customer_name: "Lead 0", location: "Pune", budget: "1 Cr" });
  const first = (await entriesOf(one))[0]!;
  assert.deepEqual([first.status, placed[0]?.key], ["CALLING", `calllist:${first.id}:1`]);
  await runCallLists(place, quiet, { now: OPEN });
  assert.equal(placed.length, 2, "two in flight: neither list may add one");
  assert.equal((await entriesOf(two)).filter((e) => e.status === "CALLING").length, 1);
  await stopAll();
});

test("two sweeps at once dial each row once", async () => {
  await stopAll();
  const id = await runningList(["+919812000001", "+919812000002", "+919812000003"], { maxConcurrent: 3 });
  const { placed, place } = fakePlace();
  await Promise.all([runCallLists(place, quiet, { now: OPEN }), runCallLists(place, quiet, { now: OPEN })]);
  assert.deepEqual(placed.map((p) => p.to).sort(), ["+919812000001", "+919812000002", "+919812000003"]);
  assert.equal((await entriesOf(id)).filter((e) => e.status === "CALLING").length, 3);
  await stopAll();
});

test("outcomes: answered is REACHED; no answer, busy and zero talk are NOT_REACHED; failed is FAILED; silence for 45 min is NOT_REACHED", async () => {
  await stopAll();
  const id = await runningList(["+919813000001", "+919813000002", "+919813000003", "+919813000004", "+919813000005"], { maxConcurrent: 5 });
  const { place } = fakePlace();
  await runCallLists(place, quiet, { now: OPEN });
  const [a, b, c, d, e] = await entriesOf(id);
  await endCall(a!.callId, { status: "COMPLETED", durationSec: 40 });
  await endCall(b!.callId, { status: "NO_ANSWER" });
  await endCall(c!.callId, { status: "COMPLETED", durationSec: 0 });
  await endCall(d!.callId, { status: "FAILED", error: "Twilio answered 400" });
  await prisma.callListEntry.update({ where: { id: e!.id }, data: { placedAt: new Date(OPEN.getTime() - 46 * 60_000) } });
  await runCallLists(place, quiet, { now: OPEN });
  const settled = await entriesOf(id);
  assert.deepEqual(
    settled.map((x) => [x.status, x.error]),
    [
      ["REACHED", null],
      ["NOT_REACHED", null],
      ["NOT_REACHED", null],
      ["FAILED", "Twilio answered 400"],
      ["NOT_REACHED", "No result from the provider"],
    ],
  );
  // Nothing left to dial or in flight: the list is done.
  const list = await prisma.callList.findUniqueOrThrow({ where: { id } });
  assert.equal(list.status, "COMPLETED");
  assert.ok(list.completedAt);
});

test("retry re-dials NOT_REACHED and FAILED rows without skipping them as called before", async () => {
  await stopAll();
  const id = await runningList(["+919814000001"], { skipCalledWithinDays: 30 });
  const { placed, place } = fakePlace();
  await runCallLists(place, quiet, { now: OPEN });
  const [entry] = await entriesOf(id);
  // Its own call was answered briefly, yet the lead asked to be called back: the row is retried.
  await endCall(entry!.callId, { status: "COMPLETED", durationSec: 5 });
  await prisma.callListEntry.update({ where: { id: entry!.id }, data: { status: "NOT_REACHED" } });
  await prisma.callList.update({ where: { id }, data: { status: "COMPLETED" } });
  assert.equal((await call("POST", `/workspaces/${ws}/call-lists/${id}/retry`)).statusCode, 200);
  await runCallLists(place, quiet, { now: OPEN });
  assert.deepEqual(placed.map((p) => p.key), [`calllist:${entry!.id}:1`, `calllist:${entry!.id}:2`]);
  await stopAll();
});

test("outside working hours nothing is dialed and the detail says so", async () => {
  await stopAll();
  const id = await runningList(["+919815000001"]);
  const { placed, place } = fakePlace();
  const sunday = new Date("2026-12-06T05:00:00Z");
  await runCallLists(place, quiet, { now: sunday });
  assert.equal(placed.length, 0);
  assert.equal((await entriesOf(id))[0]?.status, "PENDING");
  await stopAll();
});

test("a plan limit or an unpublished employee pauses the list with the reason; rows stay PENDING", async () => {
  await stopAll();
  const id = await runningList(["+919816000001", "+919816000002"], { maxConcurrent: 2 });
  const limit = Object.assign(new Error("Your plan's voice minutes are used up"), { statusCode: 402 });
  await runCallLists(fakePlace(() => limit).place, quiet, { now: OPEN });
  const list = await prisma.callList.findUniqueOrThrow({ where: { id } });
  assert.deepEqual([list.status, list.pauseReason], ["PAUSED", "Your plan's voice minutes are used up"]);
  assert.deepEqual((await entriesOf(id)).map((e) => [e.status, e.attempts]), [["PENDING", 0], ["PENDING", 0]]);

  // A number the provider refuses fails that row only.
  await prisma.callList.update({ where: { id }, data: { status: "RUNNING", pauseReason: null } });
  const refused = Object.assign(new Error("Twilio answered 400: unverified number"), { statusCode: 502 });
  await runCallLists(fakePlace((to) => (to.endsWith("1") ? refused : undefined)).place, quiet, { now: OPEN });
  assert.deepEqual((await entriesOf(id)).map((e) => e.status), ["FAILED", "CALLING"]);
  await stopAll();
});

test("the detail says when a running list waits for working hours", async () => {
  await stopAll();
  const id = await runningList(["+919817000001"]);
  await prisma.aiEmployeeVersion.updateMany({
    where: { employeeId: ava },
    data: { workingHours: { timezone: "Asia/Kolkata", days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => ({ day, enabled: false, start: "09:00", end: "17:00" })) } },
  });
  assert.equal((await call("GET", `/workspaces/${ws}/call-lists/${id}`)).json<CallListDetail>().waitingForHours, true);
  await prisma.aiEmployeeVersion.updateMany({ where: { employeeId: ava }, data: { workingHours: defaultEmployeeConfig("Asia/Kolkata").workingHours } });
  await stopAll();
});

// ---- Review fixes ----

test("a resumed list whose number was removed calls from the employee's current number", async () => {
  await stopAll();
  const id = await runningList(["+919818000001"]);
  const old = await prisma.phoneNumber.findUniqueOrThrow({ where: { number: OUR_NUMBER } });
  await prisma.callList.update({ where: { id }, data: { status: "PAUSED", phoneNumberIds: ["deleted-number-id"], pauseReason: "Give this employee a phone number before it makes calls" } });
  const resumed = await call("POST", `/workspaces/${ws}/call-lists/${id}/start`);
  assert.equal(resumed.statusCode, 200, resumed.payload);
  assert.deepEqual(resumed.json<CallListDetail>().phoneNumberIds, [old.id]);
  await stopAll();
});

test("calls in flight on a paused list still get their outcome", async () => {
  await stopAll();
  const id = await runningList(["+919819000001"]);
  const { place } = fakePlace();
  await runCallLists(place, quiet, { now: OPEN });
  assert.equal((await call("POST", `/workspaces/${ws}/call-lists/${id}/pause`)).statusCode, 200);
  const [entry] = await entriesOf(id);
  await endCall(entry!.callId, { status: "COMPLETED", durationSec: 25 });
  await runCallLists(place, quiet, { now: OPEN });
  assert.equal((await entriesOf(id))[0]?.status, "REACHED");
  assert.equal((await prisma.callList.findUniqueOrThrow({ where: { id } })).status, "PAUSED");
});

test("long cells are clipped, not refused, and a big sheet fits the request", async () => {
  const long = "Flat 12, Sunrise Towers, ".repeat(20); // 500 characters
  const rows = Array.from({ length: 5000 }, (_, i) => ({ row: i + 2, phone: `+9198200${String(i).padStart(5, "0")}`, name: "A lead with a long name", location: long, budget: "1 Cr" }));
  const res = await create({ rows, skipCalledWithinDays: null });
  assert.equal(res.statusCode, 201, res.payload.slice(0, 300));
  const list = res.json<CallListDetail>();
  assert.equal(list.total, 5000);
  assert.equal(list.entries[0]?.location?.length, 200);
});

// ---- Retries and number rotation ----

const MINUTE = 60_000;
const at = (minutes: number) => new Date(OPEN.getTime() + minutes * MINUTE);
/** A published employee with its own numbers (created one after the other), so other tests' numbers stay untouched. */
async function employeeWithNumbers(count: number) {
  const id = (await call("POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig("Asia/Kolkata"), name: "Rota", role: "Sales" })).json<EmployeeDetail>().id;
  assert.equal((await call("POST", `/workspaces/${ws}/employees/${id}/publish`, { version: 1 })).statusCode, 200);
  const numbers = [];
  for (let i = 0; i < count; i++) {
    const number = `+1556${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`;
    numbers.push(await prisma.phoneNumber.create({ data: { organizationId: orgA, workspaceId: ws, employeeId: id, number, provider: "twilio", providerNumberId: `PN${i}`, greeting: "Hi", createdBy: "user_admin" } }));
  }
  return { id, numbers };
}

test("a not-reached lead is tried again after the wait, up to maxAttempts", async () => {
  await stopAll();
  const id = await runningList(["+919821000001"], { maxAttempts: 3, retryAfterMinutes: 60 });
  const { placed, place } = fakePlace();
  await runCallLists(place, quiet, { now: at(0) });
  await endCall((await entriesOf(id))[0]!.callId, { status: "NO_ANSWER" });
  await runCallLists(place, quiet, { now: at(0) });
  const [waiting] = await entriesOf(id);
  assert.deepEqual([waiting!.status, waiting!.attempts, waiting!.reason, waiting!.retryAt?.toISOString()], ["PENDING", 1, "no_answer", at(60).toISOString()]);
  await runCallLists(place, quiet, { now: at(59) });
  assert.equal(placed.length, 1, "not before the wait is over");
  await runCallLists(place, quiet, { now: at(60) });
  assert.equal(placed.length, 2);
  assert.equal((await entriesOf(id))[0]?.attempts, 2);
  await endCall((await entriesOf(id))[0]!.callId, { status: "BUSY" });
  await runCallLists(place, quiet, { now: at(60) });
  assert.equal((await entriesOf(id))[0]?.reason, "busy");
  await runCallLists(place, quiet, { now: at(120) });
  await endCall((await entriesOf(id))[0]!.callId, { status: "NO_ANSWER" });
  await runCallLists(place, quiet, { now: at(120) });
  const [last] = await entriesOf(id);
  assert.deepEqual([last!.status, last!.attempts, last!.reason], ["NOT_REACHED", 3, "no_answer"]);
  assert.equal(placed.length, 3);
});

test("a voicemail is retried with its reason; a left message is final; a failed call is not retried", async () => {
  await stopAll();
  const id = await runningList(["+919822000001", "+919822000002", "+919822000003"], { maxAttempts: 3, maxConcurrent: 3 });
  const { place } = fakePlace();
  await runCallLists(place, quiet, { now: at(0) });
  const [a, b, c] = await entriesOf(id);
  await endCall(a!.callId, { status: "COMPLETED", durationSec: 12, endReason: "voicemail" });
  await endCall(b!.callId, { status: "COMPLETED", durationSec: 30, endReason: "message_left" });
  await endCall(c!.callId, { status: "FAILED", error: "Twilio answered 400" });
  await runCallLists(place, quiet, { now: at(0) });
  assert.deepEqual(
    (await entriesOf(id)).map((e) => [e.status, e.reason, e.retryAt !== null]),
    [["PENDING", "voicemail", true], ["MESSAGE_LEFT", null, false], ["FAILED", null, false]],
  );
});

test("calls rotate over the list's numbers: one per number, then the least recently used first", async () => {
  await stopAll();
  const { id: employeeId, numbers: [x, y] } = await employeeWithNumbers(2);
  const id = await runningList(["+919823000001", "+919823000002", "+919823000003"], { employeeId, maxConcurrent: 1 });
  assert.deepEqual((await prisma.callList.findUniqueOrThrow({ where: { id } })).phoneNumberIds, [x!.id, y!.id]);
  const { placed, place } = fakePlace();
  await runCallLists(place, quiet, { now: at(0) });
  assert.deepEqual(placed.map((p) => p.phoneNumberId), [x!.id, y!.id]);
  const [first, second] = await entriesOf(id);
  await endCall(first!.callId, { status: "COMPLETED", durationSec: 30 });
  await endCall(second!.callId, { status: "COMPLETED", durationSec: 30 });
  // Y was used longer ago than X.
  await prisma.callListEntry.update({ where: { id: first!.id }, data: { placedAt: at(-5) } });
  await prisma.callListEntry.update({ where: { id: second!.id }, data: { placedAt: at(-10) } });
  await runCallLists(place, quiet, { now: at(1) });
  assert.deepEqual(placed.map((p) => p.phoneNumberId), [x!.id, y!.id, y!.id]);
  await stopAll();
});

test("numbers that left the employee are not dialed; with none left the list pauses", async () => {
  await stopAll();
  const { id: employeeId, numbers: [a, b] } = await employeeWithNumbers(2);
  const id = await runningList(["+919824000001", "+919824000002", "+919824000003"], { employeeId, maxConcurrent: 1 });
  await prisma.phoneNumber.delete({ where: { id: a!.id } });
  const { placed, place } = fakePlace();
  await runCallLists(place, quiet, { now: at(0) });
  assert.deepEqual(placed.map((p) => p.phoneNumberId), [b!.id]);
  await prisma.phoneNumber.delete({ where: { id: b!.id } });
  await runCallLists(place, quiet, { now: at(1) });
  const list = await prisma.callList.findUniqueOrThrow({ where: { id } });
  assert.deepEqual([list.status, list.pauseReason], ["PAUSED", "None of this list's numbers belong to the employee any more"]);
  assert.equal(placed.length, 1);
});

test("a list refuses numbers that are not the employee's", async () => {
  const other = await employeeWithNumbers(1);
  const res = await create({ phoneNumberIds: [other.numbers[0]!.id], rows: [{ row: 2, phone: "+919825000001" }] });
  assert.equal(res.statusCode, 400, res.payload);
});

test("a list with no saved numbers (as migrated) starts with the employee's numbers and is swept", async () => {
  await stopAll();
  const row = await prisma.callList.create({ data: { organizationId: orgA, workspaceId: ws, employeeId: ava, name: "Old", status: "DRAFT" } });
  assert.deepEqual(row.phoneNumberIds, []);
  await prisma.callListEntry.create({ data: { callListId: row.id, organizationId: orgA, workspaceId: ws, row: 2, phone: "+919826000001" } });
  const started = (await call("POST", `/workspaces/${ws}/call-lists/${row.id}/start`)).json<CallListDetail>();
  assert.deepEqual(started.phoneNumberIds, [(await prisma.phoneNumber.findUniqueOrThrow({ where: { number: OUR_NUMBER } })).id]);
  const { placed, place } = fakePlace();
  await runCallLists(place, quiet, { now: OPEN });
  assert.equal(placed.length, 1);
  await stopAll();
});

// ---- Calling window ----

test("a list's own calling window replaces the employee's working hours", async () => {
  await stopAll();
  const days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => ({ day, enabled: day === "sat", start: "10:00", end: "12:00" }));
  const window = { timezone: "Asia/Kolkata", days };
  const res = await create({ window, skipCalledWithinDays: null, rows: [{ row: 2, phone: "+919827000001" }] });
  assert.equal(res.statusCode, 201, res.payload);
  const id = res.json<CallListDetail>().id;
  assert.deepEqual(res.json<CallListDetail>().window, window);
  assert.equal((await call("POST", `/workspaces/${ws}/call-lists/${id}/start`)).statusCode, 200);
  const { placed, place } = fakePlace();
  await runCallLists(place, quiet, { now: OPEN }); // Monday 10:30 IST: the employee works, the list does not
  assert.equal(placed.length, 0);
  await runCallLists(place, quiet, { now: new Date("2026-12-12T05:00:00Z") }); // Saturday 10:30 IST
  assert.equal(placed.length, 1);
  await stopAll();
});

test("unverified SIP numbers are not used: start answers why when none of the list's numbers can call", async () => {
  await stopAll();
  const { id: employeeId, numbers: [sip, plain] } = await employeeWithNumbers(2);
  await prisma.phoneNumber.update({ where: { id: sip!.id }, data: { via: "sip", verifiedAt: null } });
  const only = await create({ employeeId, phoneNumberIds: [sip!.id], rows: [{ row: 2, phone: "+919828000001" }] });
  assert.equal(only.statusCode, 201, only.payload);
  const refused = await call("POST", `/workspaces/${ws}/call-lists/${only.json<CallListDetail>().id}/start`);
  assert.equal(refused.statusCode, 409);
  assert.equal(refused.json<{ error: string }>().error, "Verify this list's SIP numbers before starting");

  const both = await create({ employeeId, phoneNumberIds: [sip!.id, plain!.id], rows: [{ row: 2, phone: "+919828000002" }] });
  const started = await call("POST", `/workspaces/${ws}/call-lists/${both.json<CallListDetail>().id}/start`);
  assert.equal(started.statusCode, 200, started.payload);
  assert.deepEqual(started.json<CallListDetail>().phoneNumberIds, [plain!.id]);
  await stopAll();
});

// ---- Campaigns (Phase E) ----

test("retries follow the list's ladder of waits", async () => {
  await stopAll();
  const id = await runningList(["+919831000001"], { maxAttempts: 3, retryMinutes: [10, 30] });
  const { place } = fakePlace();
  await runCallLists(place, quiet, { now: at(0) });
  await endCall((await entriesOf(id))[0]!.callId, { status: "NO_ANSWER" });
  await runCallLists(place, quiet, { now: at(0) });
  assert.equal((await entriesOf(id))[0]!.retryAt?.toISOString(), at(10).toISOString());
  await runCallLists(place, quiet, { now: at(10) });
  await endCall((await entriesOf(id))[0]!.callId, { status: "NO_ANSWER" });
  await runCallLists(place, quiet, { now: at(10) });
  assert.equal((await entriesOf(id))[0]!.retryAt?.toISOString(), at(40).toISOString());
  await stopAll();
});

test("the lead status follows up a reached row: no conversation is retried, a callback is put back, a wrong number is skipped everywhere", async () => {
  await stopAll();
  const id = await runningList(["+919832000001", "+919832000002", "+919832000003", "+919832000004"], { maxAttempts: 2, maxConcurrent: 4, retryNoConversation: true });
  const { place } = fakePlace();
  await runCallLists(place, quiet, { now: at(0) });
  const [a, b, c, d] = await entriesOf(id);
  const analyzed = (leadStatus: string | null) => ({ status: "COMPLETED", durationSec: 40, leadStatus, analyzedAt: at(1) });
  await endCall(a!.callId, analyzed("no_conversation"));
  await endCall(b!.callId, analyzed("callback"));
  await endCall(c!.callId, analyzed("wrong_number"));
  await endCall(d!.callId, analyzed("callback"));
  // The employee booked a callback for d during its call: the callback sweep places that one, the list does not.
  await prisma.calendarEvent.create({ data: { organizationId: orgA, workspaceId: ws, employeeId: ava, title: "Callback", timezone: "Asia/Kolkata", startsAt: at(60 * 24), endsAt: at(60 * 24 + 15), callbackPhone: d!.phone } });
  await runCallLists(place, quiet, { now: at(2) });
  const rows = await entriesOf(id);
  assert.deepEqual(rows.map((e) => [e.status, e.reason, e.rescheduled]), [["PENDING", "no_conversation", 0], ["PENDING", "callback", 1], ["REACHED", null, 0], ["REACHED", null, 0]]);
  assert.ok(rows[1]!.retryAt!.getTime() >= at(2 + 18 * 60).getTime(), "a callback waits until the next day");
  assert.equal((await prisma.invalidNumber.findUnique({ where: { organizationId_phone: { organizationId: orgA, phone: c!.phone } } }))?.reason, "wrong_number");

  const again = (await create({ rows: [{ row: 2, phone: c!.phone }, { row: 3, phone: "+919832000009" }], skipCalledWithinDays: null })).json<CallListDetail>();
  assert.deepEqual(again.entries.map((e) => [e.status, e.skipReason]), [["SKIPPED", "invalid_number"], ["PENDING", null]]);
  await stopAll();
});

test("a number places at most dailyCapPerNumber calls a day, and maxInFlight caps the whole list", async () => {
  await stopAll();
  const capped = await employeeWithNumbers(1);
  const daily = await runningList(["+919833000001", "+919833000002", "+919833000003"], { employeeId: capped.id, maxConcurrent: 3, dailyCapPerNumber: 2 });
  const { placed, place } = fakePlace();
  await runCallLists(place, quiet, { now: OPEN });
  assert.equal(placed.length, 2);
  for (const e of await entriesOf(daily)) if (e.callId) await endCall(e.callId, { status: "NO_ANSWER" });
  await runCallLists(place, quiet, { now: OPEN });
  assert.equal(placed.length, 2, "the number already placed its 2 calls today");
  await stopAll();

  const pool = await employeeWithNumbers(2);
  await runningList(["+919833000011", "+919833000012", "+919833000013"], { employeeId: pool.id, maxConcurrent: 2, maxInFlight: 1 });
  const second = fakePlace();
  await runCallLists(second.place, quiet, { now: OPEN });
  assert.equal(second.placed.length, 1);
  await stopAll();
});

test("a list pauses when its calls reach its budget", async () => {
  await stopAll();
  const id = await runningList(["+919834000001", "+919834000002"]);
  await prisma.callList.update({ where: { id }, data: { budgetUsd: 1.5 } });
  const { placed, place } = fakePlace();
  await runCallLists(place, quiet, { now: OPEN, minutePriceUsd: 1 });
  // 61 seconds bill as 2 minutes: $2 of $1.50.
  await endCall((await entriesOf(id))[0]!.callId, { status: "COMPLETED", durationSec: 61 });
  await runCallLists(place, quiet, { now: OPEN, minutePriceUsd: 1 });
  const list = await prisma.callList.findUniqueOrThrow({ where: { id } });
  assert.deepEqual([list.status, list.pauseReason], ["PAUSED", "This list reached its budget: raise it to keep calling"]);
  assert.equal(placed.length, 1);
});

test("contacts added to a list continue its rows, are checked, carry their columns, and reopen a finished list", async () => {
  await stopAll();
  // maxConcurrent 2: with the default 1, the first row's call still holds the only slot on the second sweep.
  const id = await runningList(["+919835000001"], { maxConcurrent: 2 });
  const add = (rows: object[]) => call("POST", `/workspaces/${ws}/call-lists/${id}/entries`, { rows });
  const res = await add([{ phone: "9835000002", name: "Mira", data: { car_model: "Nexon" } }, { phone: "+919835000001" }, { phone: "nope" }]);
  assert.equal(res.statusCode, 201, res.payload);
  assert.deepEqual(res.json(), {
    added: 1,
    skipped: 2,
    entries: [
      { id: res.json().entries[0].id, row: 3, phone: "+919835000002", status: "PENDING", skipReason: null },
      { id: res.json().entries[1].id, row: 4, phone: "+919835000001", status: "SKIPPED", skipReason: "duplicate" },
      { id: res.json().entries[2].id, row: 5, phone: "nope", status: "SKIPPED", skipReason: "invalid_number" },
    ],
  });
  const { placed, place } = fakePlace();
  await runCallLists(place, quiet, { now: OPEN });
  await runCallLists(place, quiet, { now: OPEN });
  assert.deepEqual(placed.find((p) => p.to === "+919835000002")?.context, { customer_name: "Mira", car_model: "Nexon" });

  await prisma.callList.update({ where: { id }, data: { status: "COMPLETED", completedAt: new Date() } });
  await add([{ phone: "+919835000003" }]);
  assert.equal((await prisma.callList.findUniqueOrThrow({ where: { id } })).status, "RUNNING");
  await call("POST", `/workspaces/${ws}/call-lists/${id}/cancel`);
  assert.equal((await add([{ phone: "+919835000004" }])).statusCode, 409);
  // Another organization cannot add to it.
  assert.equal((await call("POST", `/workspaces/${wsB}/call-lists/${id}/entries`, { rows: [{ phone: "+919835000005" }] }, adminOf(orgB))).statusCode, 404);
});

test("the estimate multiplies leads by the average talk time and the minute price", async () => {
  const res = await call("POST", `/workspaces/${ws}/call-lists/estimate`, { calls: 100, maxAttempts: 1 });
  assert.equal(res.statusCode, 200, res.payload);
  const estimate = res.json<{ usdPerMinute: number | null; minutesPerCall: number; usd: number | null }>();
  assert.ok(estimate.minutesPerCall > 0);
  assert.equal(estimate.usd === null, estimate.usdPerMinute === null);
});

// Needs the database from .env to be running (pnpm infra:up && pnpm db:migrate).
// Call lists: creating one (what gets skipped and why), the preview, status changes, tenant isolation.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "@workforce/database";
import { defaultEmployeeConfig, type CallListDetail, type CallListPreview, type CallListSummary, type EmployeeDetail, type Workspace } from "@workforce/shared";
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
  assert.equal(started.phoneNumberId, (await prisma.phoneNumber.findUniqueOrThrow({ where: { number: OUR_NUMBER } })).id);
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

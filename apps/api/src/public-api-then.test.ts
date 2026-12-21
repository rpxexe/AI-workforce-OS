// Needs the dev database. /v1, the plan's "Then" list: pause, resume, duplicate and generate employees; call list retry,
// edit, delete and estimate; call analytics and recording deletes; destination edits, tests and deliveries; customer
// export and clearing memories; workflow create, save, publish and run retries; the calendar; checking call consent.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AIProvider } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import { createClient, WorkforceError } from "@workforce/sdk";
import { API_SCOPES, blankWorkflow, defaultEmployeeConfig, type CreatedApiKey, type EmployeeDetail, type Workspace } from "@workforce/shared";
import { buildApp } from "./app.ts";
import { adminOf, deleteOrgs, headerAuth, newOrg } from "./testing.ts";

const KEY = "public-api-then-credentials-key-0123456789";
const orgA = newOrg();
const orgB = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let wsB: string;
let ava: string;
let full: ReturnType<typeof createClient>;
let other: ReturnType<typeof createClient>;

/** What the fake model answers; the generator test sets a draft. */
let modelText = "Happy to help.";
const model: AIProvider = {
  name: "fake",
  model: "fake-1",
  async *stream() {
    yield { type: "text", text: modelText };
    yield { type: "done", inputTokens: 1, outputTokens: 1 };
  },
};
let received = 0;
const receiver: typeof fetch = async () => {
  received++;
  return new Response("ok", { status: 200 });
};

const call = (method: string, url: string, payload?: unknown, headers: Record<string, string> = adminOf(orgA)) =>
  app.inject({ method: method as "GET", url, payload: payload as object, headers });
const viaApp: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const res = await app.inject({ method: (init?.method ?? "GET") as "GET", url: url.pathname + url.search, headers: init?.headers as Record<string, string>, payload: init?.body as string | undefined });
  return new Response(res.payload, { status: res.statusCode });
};
const sdkWith = async (scopes: readonly string[], org = orgA, workspaceId = ws) => {
  const res = await call("POST", "/developer/api-keys", { name: "Then", workspaceId, scopes }, adminOf(org));
  assert.equal(res.statusCode, 201, res.payload);
  return createClient({ apiKey: res.json<CreatedApiKey>().secret, baseUrl: "http://api.test", fetch: viaApp, maxRetries: 0 });
};
const refused = (status: number) => (err: unknown) => err instanceof WorkforceError && err.status === status;
const tenant = () => ({ organizationId: orgA, workspaceId: ws });

before(async () => {
  app = await buildApp({ authenticate: headerAuth, provider: model, logger: false, credentialsKey: KEY, webhooks: { fetch: receiver } });
  await app.ready();
  ws = (await call("GET", "/workspaces")).json<Workspace[]>()[0]!.id;
  wsB = (await call("GET", "/workspaces", undefined, adminOf(orgB))).json<Workspace[]>()[0]!.id;
  ava = (await call("POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig("UTC"), name: "Ava", role: "Support" })).json<EmployeeDetail>().id;
  assert.equal((await call("POST", `/workspaces/${ws}/employees/${ava}/publish`, { version: 1 })).statusCode, 200);
  full = await sdkWith(API_SCOPES);
  other = await sdkWith(API_SCOPES, orgB, wsB);
});
after(async () => {
  await app.close();
  await deleteOrgs(orgA, orgB);
});

test("employees: pause, resume (402 while a marketplace fee is unpaid), duplicate", async () => {
  assert.equal((await full.employees.pause(ava)).status, "paused");
  assert.equal((await full.employees.resume(ava)).status, "active");
  await assert.rejects(other.employees.pause(ava), refused(404));
  await assert.rejects((await sdkWith(["employees:read"])).employees.pause(ava), refused(403));

  const copy = await full.employees.duplicate(ava);
  assert.equal(copy.name, "Ava (copy)");
  assert.deepEqual([copy.status, copy.latestVersion, copy.publishedVersion], ["draft", 1, null]);
  await assert.rejects(full.employees.resume(copy.id), refused(409), "nothing published yet");
  await assert.rejects(other.employees.duplicate(ava), refused(404));

  await full.employees.pause(ava);
  const install = await prisma.marketplaceInstall.create({
    data: { ...tenant(), employeeId: ava, listingName: "Paid", version: "1.0.0", config: {}, permissions: [], installedBy: "user_admin", lapsedAt: new Date() },
  });
  await assert.rejects(full.employees.resume(ava), refused(402));
  await prisma.marketplaceInstall.delete({ where: { id: install.id } });
  assert.equal((await full.employees.resume(ava)).status, "active");
});

test("employees: generate a draft through the model; creates nothing", async () => {
  const before = await prisma.aiEmployee.count({ where: tenant() });
  modelText = JSON.stringify({ name: "Riya", role: "Receptionist", instructions: "Greet callers.", channels: ["web_chat"] });
  try {
    const draft = await full.employees.generate({ description: "A receptionist for a dental clinic", timezone: "Asia/Kolkata" });
    assert.equal(draft.employee.name, "Riya");
    assert.equal(draft.employee.timeZone, "Asia/Kolkata");
    assert.equal(Object.hasOwn(draft.employee, "employeeId"), false);
    assert.ok(Array.isArray(draft.missing));
    assert.equal(await prisma.aiEmployee.count({ where: tenant() }), before);
  } finally {
    modelText = "Happy to help.";
  }
  await assert.rejects(full.employees.generate({ description: "short" }), refused(400));
  await assert.rejects((await sdkWith(["employees:read"])).employees.generate({ description: "A receptionist for a clinic" }), refused(403));
});

test("call lists: retry, edit, estimate, delete (calls:delete)", async () => {
  const list = await full.callLists.create({ name: "Then list", employeeId: ava, rows: [{ phone: "+919811155521" }] });
  assert.equal(list.budgetUsd, null);
  const entry = await prisma.callListEntry.findFirstOrThrow({ where: { callListId: list.id } });
  await prisma.callListEntry.update({ where: { id: entry.id }, data: { status: "FAILED", error: "busy" } });
  const retried = await full.callLists.retry(list.id);
  assert.equal(retried.counts.PENDING, 1);
  assert.equal(retried.counts.FAILED, 0);
  assert.equal((await full.callLists.update(list.id, { budgetUsd: null })).budgetUsd, null);
  const estimate = await full.callLists.estimate({ calls: 10 });
  assert.equal(typeof estimate.minutesPerCall, "number");

  await assert.rejects(other.callLists.retry(list.id), refused(404));
  await assert.rejects(other.callLists.update(list.id, { budgetUsd: null }), refused(404));
  await assert.rejects(other.callLists.delete(list.id), refused(404));
  const writer = await sdkWith(["calls:write", "calls:read"]);
  await assert.rejects(writer.callLists.delete(list.id), refused(403), "calls:write does not delete");
  await assert.rejects((await sdkWith(["calls:read"])).callLists.retry(list.id), refused(403));

  assert.deepEqual(await full.callLists.delete(list.id), { deleted: true });
  await assert.rejects(full.callLists.get(list.id), refused(404));
});

test("calls: analytics, delete a recording (calls:delete)", async () => {
  const placed = await prisma.call.create({
    data: {
      ...tenant(),
      employeeId: ava,
      employeeVersion: 1,
      direction: "OUTBOUND",
      status: "COMPLETED",
      from: "+14155550100",
      to: "+14155550101",
      greeting: "",
      leadStatus: "interested",
      recording: { create: { ...tenant(), content: new Uint8Array([1]), contentType: "audio/basic", sizeBytes: 1, durationMs: 1000 } },
    },
  });
  const analytics = await full.calls.analytics({ days: 7 });
  assert.equal(analytics.days, 7);
  assert.equal(analytics.now.calls, 1);
  assert.deepEqual(analytics.leadStatuses, [{ status: "interested", count: 1 }]);
  assert.equal((await other.calls.analytics()).now.calls, 0);
  await assert.rejects((await sdkWith(["calls:read"])).calls.analytics(), refused(403));
  await assert.rejects(full.calls.analytics({ tz: "Mars/Base" }), refused(400));

  await assert.rejects(other.calls.deleteRecording(placed.id), refused(404));
  await assert.rejects((await sdkWith(["calls:write", "calls:read"])).calls.deleteRecording(placed.id), refused(403));
  assert.deepEqual(await full.calls.deleteRecording(placed.id), { deleted: true });
  assert.equal(await prisma.callRecording.count({ where: { callId: placed.id } }), 0);
  assert.equal((await full.calls.get(placed.id)).recorded, false);
  await assert.rejects(full.calls.deleteRecording(placed.id), refused(404));
});

test("destinations: edit, test, deliveries", async () => {
  const { destination } = await full.destinations.create(ava, { name: "Hook", config: { type: "webhook", url: "https://203.0.113.10/calls" } });
  const secret = await prisma.callDestination.findUniqueOrThrow({ where: { id: destination.id }, select: { encryptedSecret: true } });
  const updated = await full.destinations.update(ava, destination.id, { name: "CRM hook", enabled: false, config: { type: "webhook", url: "https://203.0.113.11/calls" } });
  assert.deepEqual([updated.name, updated.enabled], ["CRM hook", false]);
  const kept = await prisma.callDestination.findUniqueOrThrow({ where: { id: destination.id }, select: { encryptedSecret: true } });
  assert.equal(kept.encryptedSecret, secret.encryptedSecret, "a webhook keeps its signing secret");

  const sent = received;
  const delivery = await full.destinations.test(ava, destination.id);
  assert.equal(delivery.status, "succeeded");
  assert.equal(received, sent + 1);
  assert.deepEqual((await full.destinations.listDeliveries(ava, destination.id)).data.map((d) => d.id), [delivery.id]);

  await assert.rejects(other.destinations.update(ava, destination.id, { enabled: true }), refused(404));
  await assert.rejects(other.destinations.test(ava, destination.id), refused(404));
  await assert.rejects(other.destinations.listDeliveries(ava, destination.id), refused(404));
  const reader = await sdkWith(["employees:read"]);
  assert.equal((await reader.destinations.listDeliveries(ava, destination.id)).data.length, 1);
  await assert.rejects(reader.destinations.test(ava, destination.id), refused(403));
});

test("customers: export and clear memories, audited", async () => {
  await full.employees.sendMessage(ava, { message: "Hello", customer: "then@example.test" });
  const customer = await prisma.customer.findFirstOrThrow({ where: { ...tenant(), externalId: "then@example.test" } });
  await full.customers.setMemory(customer.id, "favourite_colour", { value: "blue" });

  const exported = await full.customers.export(customer.id);
  assert.equal(exported.customer.id, customer.id);
  assert.deepEqual(exported.memories.map((m) => [m.key, m.value]), [["favourite_colour", "blue"]]);
  assert.equal(exported.conversations.length, 1);
  await assert.rejects(other.customers.export(customer.id), refused(404));
  await assert.rejects(other.customers.clearMemories(customer.id), refused(404));
  await assert.rejects((await sdkWith(["customers:read"])).customers.clearMemories(customer.id), refused(403));

  const cleared = await full.customers.clearMemories(customer.id);
  assert.equal(cleared.memories, 1);
  assert.equal((await full.customers.get(customer.id)).memories.length, 0);
  const actions = await prisma.customerAuditLog.findMany({ where: { customerId: customer.id, actorId: { startsWith: "api:" } }, select: { action: true } });
  assert.deepEqual(actions.map((a) => a.action).sort(), ["export", "memory_clear", "memory_edit"]);
});

test("workflows: create, save a version, publish (400 with the problems), retry a failed run", async () => {
  const created = await full.workflows.create({ name: "Then flow" });
  assert.deepEqual([created.version, created.status, created.publishedVersion], [1, "draft", null]);
  assert.equal(Object.hasOwn(created, "hookUrl"), false);
  const definition = blankWorkflow();
  const saved = await full.workflows.saveVersion(created.id, { name: "Then flow", description: "v2", definition });
  assert.deepEqual([saved.version, saved.latestVersion, saved.publishedVersion], [2, 2, null]);

  const broken = { ...definition, nodes: [...definition.nodes, { id: "ghost", type: "ai_employee" as const, name: "Ghost", config: { employeeId: "missing" }, position: { x: 0, y: 100 } }] };
  await full.workflows.saveVersion(created.id, { name: "Then flow", definition: broken });
  await assert.rejects(full.workflows.publish(created.id), (err: unknown) => err instanceof WorkforceError && err.status === 400 && err.issues.length > 0);
  const published = await full.workflows.publish(created.id, { version: 2 });
  assert.deepEqual([published.publishedVersion, published.status, published.version], [2, "active", 2]);

  await assert.rejects(other.workflows.saveVersion(created.id, { name: "x", definition }), refused(404));
  await assert.rejects(other.workflows.publish(created.id), refused(404));
  await assert.rejects((await sdkWith(["workflows:read"])).workflows.create({ name: "Nope" }), refused(403));

  const workflow = await prisma.workflow.findUniqueOrThrow({ where: { id: created.id }, select: { publishedVersionId: true } });
  const failed = await prisma.workflowExecution.create({
    data: { ...tenant(), workflowId: created.id, versionId: workflow.publishedVersionId!, status: "FAILED", input: {}, error: "boom", startedBy: "webhook", runAt: null, finishedAt: new Date() },
  });
  await assert.rejects(other.executions.retry(failed.id), refused(404));
  const retried = await full.executions.retry(failed.id);
  assert.equal(retried.id, failed.id);
  assert.equal(retried.error, null);
  const done = await prisma.workflowExecution.create({
    data: { ...tenant(), workflowId: created.id, versionId: workflow.publishedVersionId!, status: "COMPLETED", input: {}, startedBy: "webhook", runAt: null, finishedAt: new Date() },
  });
  await assert.rejects(full.executions.retry(done.id), refused(409));
});

test("calendar (calendar:read) and checking call consent", async () => {
  const startsAt = new Date(Date.now() + 86_400_000);
  const event = await prisma.calendarEvent.create({
    data: { ...tenant(), employeeId: ava, title: "Demo", startsAt, endsAt: new Date(startsAt.getTime() + 1_800_000), timezone: "UTC", attendeeEmail: "lead@example.test" },
  });
  const range = { from: new Date().toISOString(), to: new Date(Date.now() + 7 * 86_400_000).toISOString() };
  const events = await full.calendar.listEvents(range);
  assert.deepEqual(events.data.map((e) => [e.id, e.title, e.employeeId, e.timeZone]), [[event.id, "Demo", ava, "UTC"]]);
  assert.equal((await other.calendar.listEvents(range)).data.length, 0);
  await assert.rejects((await sdkWith(["employees:read", "calls:read", "analytics:read"])).calendar.listEvents(range), refused(403), "no older scope reads the calendar");
  await assert.rejects(full.calendar.listEvents({ from: range.to, to: range.from }), refused(400));

  const phone = "+919811155599";
  assert.deepEqual(await full.callConsents.check(phone), { phone, consented: false, source: null, createdAt: null, revokedAt: null });
  await full.callConsents.add({ phones: [phone], source: "web form" });
  const given = await full.callConsents.check(phone);
  assert.deepEqual([given.consented, given.source], [true, "web form"]);
  assert.equal((await other.callConsents.check(phone)).consented, false);
  await full.callConsents.withdraw(phone);
  assert.equal((await full.callConsents.check(phone)).consented, false);
  await assert.rejects((await sdkWith(["calls:write"])).callConsents.check(phone), refused(403));
});

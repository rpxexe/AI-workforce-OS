// Needs the dev database. /v1 for outside apps: inbox take over, assign and return to the AI; broadcast pause, resume and
// cancel; calendar availability, booking, moving and canceling through the employee's tools; the wallet and its webhooks.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { AIProvider } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import { createClient, WorkforceError } from "@workforce/sdk";
import { API_SCOPES, defaultEmployeeConfig, type CreatedApiKey, type EmployeeDetail, type Workspace } from "@workforce/shared";
import { buildApp } from "./app.ts";
import { webhookService } from "./public/webhooks.ts";
import { adminOf, deleteOrgs, headerAuth, newOrg } from "./testing.ts";

const KEY = "public-api-gaps-credentials-key-0123456789";
const orgA = newOrg();
const orgB = newOrg();
const agentId = randomUUID();
const agentEmail = `${agentId}@example.com`;
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let wsB: string;
let ava: string;
let full: ReturnType<typeof createClient>;
let other: ReturnType<typeof createClient>;

const model: AIProvider = {
  name: "fake",
  model: "fake-1",
  async *stream() {
    yield { type: "text", text: "Happy to help." };
    yield { type: "done", inputTokens: 1, outputTokens: 1 };
  },
};

const call = (method: string, url: string, payload?: unknown, headers: Record<string, string> = adminOf(orgA)) =>
  app.inject({ method: method as "GET", url, payload: payload as object, headers });
const viaApp: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const res = await app.inject({ method: (init?.method ?? "GET") as "GET", url: url.pathname + url.search, headers: init?.headers as Record<string, string>, payload: init?.body as string | undefined });
  return new Response(res.payload, { status: res.statusCode });
};
const sdkWith = async (scopes: readonly string[], org = orgA, workspaceId = ws) => {
  const res = await call("POST", "/developer/api-keys", { name: "Gaps", workspaceId, scopes }, adminOf(org));
  assert.equal(res.statusCode, 201, res.payload);
  return createClient({ apiKey: res.json<CreatedApiKey>().secret, baseUrl: "http://api.test", fetch: viaApp, maxRetries: 0 });
};
const refused = (status: number, message?: RegExp) => (err: unknown) =>
  err instanceof WorkforceError && err.status === status && (!message || message.test(err.message));
const tenant = () => ({ organizationId: orgA, workspaceId: ws });

/** A Monday at least a week ahead, YYYY-MM-DD (the default working hours are Monday to Friday, 9 to 5, in UTC). */
const monday = (() => {
  const d = new Date(Date.now() + 7 * 86_400_000);
  d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7));
  return d.toISOString().slice(0, 10);
})();

before(async () => {
  app = await buildApp({ authenticate: headerAuth, provider: model, logger: false, credentialsKey: KEY, webhooks: { fetch: async () => new Response("ok") } });
  await app.ready();
  ws = (await call("GET", "/workspaces")).json<Workspace[]>()[0]!.id;
  wsB = (await call("GET", "/workspaces", undefined, adminOf(orgB))).json<Workspace[]>()[0]!.id;
  ava = (await call("POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig("UTC"), name: "Ava", role: "Support" })).json<EmployeeDetail>().id;
  assert.equal((await call("POST", `/workspaces/${ws}/employees/${ava}/publish`, { version: 1 })).statusCode, 200);
  await prisma.user.create({ data: { id: agentId, name: "Priya", email: agentEmail, emailVerified: true } });
  await prisma.member.create({ data: { id: randomUUID(), organizationId: orgA, userId: agentId, role: "member" } });
  full = await sdkWith(API_SCOPES);
  other = await sdkWith(API_SCOPES, orgB, wsB);
});
after(async () => {
  await app.close();
  await deleteOrgs(orgA, orgB);
  await prisma.user.deleteMany({ where: { id: agentId } });
});

test("inbox: take over, assign by email, back to the queue, return to the AI", async () => {
  const { conversationId } = await full.employees.sendMessage(ava, { message: "Hi", customer: "rahul@example.com" });

  const taken = await full.conversations.takeOver(conversationId);
  assert.equal(taken.status, "human_active");
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } })).assignedTo?.startsWith("api:"), true);

  const assigned = await full.conversations.assign(conversationId, { email: agentEmail.toUpperCase() });
  assert.equal(assigned.status, "human_active");
  assert.equal((await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } })).assignedTo, agentId);
  await assert.rejects(full.conversations.assign(conversationId, { email: "nobody@example.com" }), refused(400));

  assert.equal((await full.conversations.assign(conversationId, { email: null })).status, "waiting_for_human", "back in the queue");
  assert.equal((await full.conversations.returnToAi(conversationId)).status, "ai_active");
  await assert.rejects(full.conversations.returnToAi(conversationId), refused(409), "people no longer have it");

  // An AI conversation assigned to someone is handed off to them.
  assert.equal((await full.conversations.assign(conversationId, { email: agentEmail })).status, "waiting_for_human");

  await assert.rejects(other.conversations.takeOver(conversationId), refused(404));
  await assert.rejects((await sdkWith(["conversations:write"])).conversations.takeOver(conversationId), refused(403));
});

test("broadcasts: pause, cancel; each only from the states it names", async () => {
  const b = await prisma.broadcast.create({
    data: { ...tenant(), employeeId: ava, name: "Diwali", template: { name: "offer", language: "en", category: "marketing" }, mapping: [], status: "SENDING", estimatedCostUsd: 0 },
  });
  assert.equal((await full.broadcasts.pause(b.id)).status, "PAUSED");
  await assert.rejects(full.broadcasts.pause(b.id), refused(409));
  const canceled = await full.broadcasts.cancel(b.id);
  assert.equal(canceled.status, "CANCELED");
  await assert.rejects(full.broadcasts.resume(b.id), refused(409));
  await assert.rejects(other.broadcasts.cancel(b.id), refused(404));
  await assert.rejects((await sdkWith(["messages:read"])).broadcasts.pause(b.id), refused(403));
});

test("calendar: needs the employee's tools; availability, booking, a taken slot, moving and canceling", async () => {
  await assert.rejects(full.calendar.book(ava, { title: "Demo", date: monday, time: "10:00" }), refused(403, /Employees > Tools/));

  await full.employees.setTools(ava, {
    tools: [
      { name: "calendar_check_availability", config: {} },
      { name: "calendar_book_meeting", config: { reminderMinutes: 0 } },
      { name: "calendar_reschedule", config: {} },
      { name: "calendar_cancel", config: {} },
    ],
  });
  const customer = await prisma.customer.create({ data: { ...tenant(), externalId: "asha@example.com" } });

  const booked = await full.calendar.book(ava, { title: "Demo", date: monday, time: "10:00", durationMinutes: 30, attendeeEmail: "asha@example.com", customerId: customer.id });
  assert.equal(booked.startsAt, `${monday}T10:00:00.000Z`);
  assert.deepEqual([booked.customerId, booked.conversationId, booked.timeZone, booked.canceledAt], [customer.id, null, "UTC", null]);
  assert.equal((await full.calendar.getEvent(booked.id)).id, booked.id);

  await assert.rejects(full.calendar.book(ava, { title: "Again", date: monday, time: "10:15" }), refused(409, /10:00 to/));
  await assert.rejects(full.calendar.book(ava, { title: "Who", date: monday, time: "11:00", customerId: "nope" }), refused(404));

  const day = await full.calendar.availability(ava, { date: monday });
  assert.equal(day.timeZone, "UTC");
  assert.deepEqual(day.busy, [{ start: "10:00", end: "10:30" }]);
  assert.deepEqual(day.free, [{ start: "09:00", end: "10:00" }, { start: "10:30", end: "17:00" }]);

  const moved = await full.calendar.reschedule(booked.id, { date: monday, time: "14:00" });
  assert.deepEqual([moved.startsAt, moved.endsAt], [`${monday}T14:00:00.000Z`, `${monday}T14:30:00.000Z`]);
  const canceled = await full.calendar.cancel(booked.id);
  assert.ok(canceled.canceledAt);
  assert.equal((await full.calendar.cancel(booked.id)).canceledAt, canceled.canceledAt, "canceling twice changes nothing");
  await assert.rejects(full.calendar.reschedule(booked.id, { date: monday, time: "15:00" }), refused(409, /canceled/));

  const noCustomer = await full.calendar.book(ava, { title: "Internal", date: monday, time: "11:00" });
  await assert.rejects(full.calendar.cancel(noCustomer.id), refused(409, /no customer/));

  await assert.rejects(other.calendar.getEvent(booked.id), refused(404));
  await assert.rejects(other.calendar.availability(ava, { date: monday }), refused(404));
  await assert.rejects((await sdkWith(["calendar:read"])).calendar.book(ava, { title: "Demo", date: monday, time: "12:00" }), refused(403));
});

test("wallet: the balance, and wallet.low and wallet.empty once per time to every subscribed workspace", async () => {
  const fresh = await other.wallet.get();
  assert.deepEqual(fresh, { balanceInr: 0, plan: "free", autoTopUp: null, lowSince: null, emptySince: null });

  const hook = await call("POST", "/developer/webhooks", { url: "https://203.0.113.10/hooks", workspaceId: ws, events: ["wallet.low", "wallet.empty"], description: "Ops" });
  assert.equal(hook.statusCode, 201, hook.payload);
  const low = new Date();
  await prisma.billingAccount.upsert({
    where: { organizationId: orgA },
    create: { organizationId: orgA, plan: "payg", balanceInr: 12.345, lowBalanceSentAt: low, autoTopUp: { thresholdInr: 100, amountInr: 500 } },
    update: { plan: "payg", balanceInr: 12.345, lowBalanceSentAt: low, autoTopUp: { thresholdInr: 100, amountInr: 500 } },
  });
  const wallet = await full.wallet.get();
  assert.deepEqual(wallet, { balanceInr: 12.35, plan: "payg", autoTopUp: { thresholdInr: 100, amountInr: 500 }, lowSince: low.toISOString(), emptySince: null });
  await assert.rejects((await sdkWith(["calls:read"])).wallet.get(), refused(403));

  const hooks = webhookService({ secret: KEY, fetch: async () => new Response("ok"), log: app.log });
  assert.equal(await hooks.scan(orgA), 1);
  await prisma.billingAccount.update({ where: { organizationId: orgA }, data: { balanceInr: -1, walletEmptyAt: new Date() } });
  assert.equal(await hooks.scan(orgA), 1);
  assert.equal(await hooks.scan(orgA), 0, "each event once");
  const sent = await prisma.webhookDelivery.findMany({ where: { organizationId: orgA }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(sent.map((d) => d.event), ["wallet.low", "wallet.empty"]);
  assert.equal((sent[1]!.payload as { data: { balanceInr: number } }).data.balanceInr, -1);
});

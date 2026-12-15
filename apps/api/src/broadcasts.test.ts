// Needs the database from .env to be running (pnpm infra:up && pnpm db:migrate).
// WhatsApp broadcasts: recipients checked at create, the minute sweep (tier limit, never twice, opt-outs, Meta's
// quality errors), receipts and replies on recipients, billing of platform-number template sends, and /v1.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { after, before, beforeEach, test } from "node:test";
import type { AIProvider } from "@workforce/ai-provider";
import { metaSignature, metaWhatsApp } from "@workforce/channels";
import { prisma } from "@workforce/database";
import { EXTRACTION_PROMPT, memoryService } from "@workforce/memory";
import { defaultEmployeeConfig, type BroadcastCreated, type BroadcastDetail, type CreatedApiKey, type EmployeeDetail, type Workspace } from "@workforce/shared";
import { buildApp } from "./app.ts";
import { meter } from "./billing/meter.ts";
import { codeOf, pauses, runBroadcasts } from "./broadcast-sweep.ts";
import { inlineJobs, type Schedule } from "./jobs.ts";
import { adminOf, deleteOrgs, headerAuth, memberOf, newOrg } from "./testing.ts";

const APP_SECRET = "meta-app-secret";
const org = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let schedules: Schedule[] = [];

// ---- Fakes ----

let script: string[] = [];
const model: AIProvider = {
  name: "fake",
  model: "fake-1",
  async *stream(req) {
    yield { type: "text", text: req.system.startsWith(EXTRACTION_PROMPT) ? '{"memories":[]}' : (script.shift() ?? "OK.") };
    yield { type: "done", inputTokens: 1, outputTokens: 1 };
  },
};
const memory = memoryService(model, 5000);

type Sent = { to: string; template?: string; variables: string[]; text?: string };
let sent: Sent[] = [];
/** Error codes Meta answers the next sends with (undefined: accepted). */
let refusals: (number | undefined)[] = [];
let tier = "TIER_250";
/** The templates Meta lists for a business account (channels with a `wabaId`). */
const listed = [
  { name: "offer", language: "en", category: "MARKETING", status: "APPROVED", components: [{ type: "BODY", text: "Offer" }] },
  { name: "reminder", language: "en", category: "UTILITY", status: "APPROVED", components: [{ type: "BODY", text: "Reminder" }] },
];
const json = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const graph = (async (input: string | URL | Request, init?: RequestInit) => {
  const path = String(input).replace("https://graph.test/v26.0/", "");
  if (init?.method !== "POST") {
    if (path.includes("message_templates")) return json(200, { data: listed });
    return path.includes("fields=messaging_limit_tier") ? json(200, { messaging_limit_tier: tier, id: path.split("?")[0] }) : json(404, {});
  }
  const body = JSON.parse(String(init.body)) as {
    status?: string;
    to?: string;
    text?: { body: string };
    template?: { name: string; components?: { parameters: { text: string }[] }[] };
  };
  if (body.status === "read") return json(200, { success: true });
  const code = refusals.shift();
  if (code !== undefined) return json(400, { error: { message: "Refused", code } });
  sent.push({ to: body.to ?? "", template: body.template?.name, variables: body.template?.components?.[0]?.parameters.map((p) => p.text) ?? [], text: body.text?.body });
  return json(200, { messaging_product: "whatsapp", messages: [{ id: `wamid.b-${sent.length}-${Date.now()}-${Math.random()}` }] });
}) as typeof fetch;
const whatsapp = metaWhatsApp({ accessToken: "wa-token", appSecret: APP_SECRET, verifyToken: "v", graphUrl: "https://graph.test", fetch: graph, retry: { attempts: 1, backoffMs: 1 } });

// ---- Helpers ----

const call = (method: "GET" | "POST" | "PUT", url: string, payload?: object, headers: Record<string, string> = adminOf(org)) => app.inject({ method, url, headers, payload });

const until = async (ok: () => boolean | Promise<boolean>, what: string, ms = 4000) => {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(15);
  }
};

const step = { run: <T>(_id: string, fn: () => Promise<T>) => fn(), sleepUntil: async () => {} };
const sweep = () => schedules.find((s) => s.id === "broadcast-sweep")!.handler(step);

let channels = 0;
/** A published employee with its own WhatsApp number (each test gets a fresh number, so tier limits never mix). */
const newEmployee = async () => {
  const id = (await call("POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig("UTC"), name: "Ava", role: "Sales" })).json<EmployeeDetail>().id;
  assert.equal((await call("POST", `/workspaces/${ws}/employees/${id}/publish`, { version: 1 })).statusCode, 200);
  const pnid = `9${Date.now()}${++channels}`;
  const res = await call("PUT", `/workspaces/${ws}/employees/${id}/channels/whatsapp`, { config: { phoneNumberId: pnid } });
  assert.equal(res.statusCode, 200, res.payload);
  return { id, pnid };
};

const TEMPLATE = { name: "offer", language: "en", category: "marketing" as const };
const create = async (employeeId: string, phones: string[], extra: object = {}) => {
  const res = await call("POST", `/workspaces/${ws}/broadcasts`, {
    employeeId,
    name: "Diwali",
    template: TEMPLATE,
    mapping: [],
    recipients: phones.map((phone) => ({ phone, data: {} })),
    ...extra,
  });
  assert.equal(res.statusCode, 201, res.payload);
  return res.json<BroadcastCreated>();
};
const act = async (id: string, action: "launch" | "pause" | "resume" | "cancel") => {
  const res = await call("POST", `/workspaces/${ws}/broadcasts/${id}/${action}`);
  assert.equal(res.statusCode, 200, res.payload);
  return res.json<BroadcastDetail>();
};
const detail = async (id: string) => (await call("GET", `/workspaces/${ws}/broadcasts/${id}`)).json<BroadcastDetail>();
const recipients = (broadcastId: string) => prisma.broadcastRecipient.findMany({ where: { broadcastId }, orderBy: { phone: "asc" } });
/** Moves the broadcast's sends a day back, as if 24 hours had passed. */
const nextDay = (broadcastId: string) =>
  prisma.$executeRaw`UPDATE "BroadcastRecipient" SET "sentAt" = "sentAt" - interval '25 hours' WHERE "broadcastId" = ${broadcastId} AND "sentAt" IS NOT NULL`;

const waWebhook = (value: object, pnid: string) => {
  const raw = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "WABA1", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: "15550001111", phone_number_id: pnid }, ...value } }] }],
  });
  return app.inject({ method: "POST", url: "/channels/whatsapp/meta/webhook", headers: { "content-type": "application/json", "x-hub-signature-256": metaSignature(APP_SECRET, raw) }, payload: raw });
};
let inCount = 0;
/** A customer message from `phone` (E.164) to `pnid`; waits until it is answered. */
const customerSays = async (phone: string, text: string, pnid: string) => {
  const id = `wamid.in-${++inCount}-${Date.now()}`;
  const from = phone.slice(1);
  const res = await waWebhook({ contacts: [{ profile: { name: "Asha" }, wa_id: from }], messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }] }, pnid);
  assert.equal(res.statusCode, 200, res.payload);
  await until(async () => {
    const row = await prisma.channelMessage.findFirst({ where: { organizationId: org, providerMessageId: id, direction: "INBOUND" } });
    return !!row && row.status !== "RECEIVED" && (await prisma.channelMessage.count({ where: { channelId: row.channelId, direction: "OUTBOUND", status: "PENDING" } })) === 0;
  }, "the message to be answered");
};

before(async () => {
  app = await buildApp({
    authenticate: headerAuth,
    provider: model,
    memory: () => memory,
    logger: false,
    whatsapp: [whatsapp],
    jobs: (definitions, s) => {
      schedules = s;
      return inlineJobs(definitions, { error() {}, warn() {}, info() {} } as never);
    },
  });
  await app.ready();
  ws = (await call("GET", "/workspaces")).json<Workspace[]>()[0]!.id;
});
beforeEach(() => {
  sent = [];
  refusals = [];
  script = [];
  tier = "TIER_250";
});
after(async () => {
  await app.close();
  await prisma.optOut.deleteMany({ where: { organizationId: org } });
  await prisma.invalidNumber.deleteMany({ where: { organizationId: org } });
  await deleteOrgs(org);
});

test("create skips invalid, opted-out and duplicate numbers", async () => {
  const { id: employeeId } = await newEmployee();
  await prisma.optOut.create({ data: { organizationId: org, phone: "+919800000003", channel: "whatsapp" } });
  await prisma.invalidNumber.create({ data: { organizationId: org, phone: "+919800000004", reason: "invalid" } });
  // An SMS opt-out does not stop WhatsApp.
  await prisma.optOut.create({ data: { organizationId: org, phone: "+919800000005", channel: "sms" } });

  const estimate = await call("POST", `/workspaces/${ws}/broadcasts/estimate`, { employeeId, phones: ["+919800000001", "+14155550100"], category: "marketing" });
  assert.equal(estimate.statusCode, 200, estimate.payload);
  assert.equal(estimate.json<{ recipients: number }>().recipients, 2);
  assert.ok(estimate.json<{ costUsd: number }>().costUsd > 0);

  const created = await create(employeeId, ["+919800000001", "98000 00002", "+91 98000-00001", "abc", "", "+919800000003", "+919800000004", "+919800000005"]);
  assert.equal(created.status, "DRAFT");
  assert.deepEqual(
    created.skipped.map((s) => [s.phone, s.skipReason]),
    [
      ["+919800000001", "duplicate"],
      ["abc", "invalid_number"],
      ["", "invalid_number"],
      ["+919800000003", "opted_out"],
      ["+919800000004", "invalid_number"],
    ],
  );
  assert.equal(created.counts.QUEUED, 3);
  assert.ok(created.estimatedCostUsd > 0);
  const rows = await recipients(created.id);
  assert.deepEqual(rows.filter((r) => r.status === "QUEUED").map((r) => r.phone), ["+919800000001", "+919800000002", "+919800000005"]);

  // Members read, only admins create.
  const list = await call("GET", `/workspaces/${ws}/broadcasts`);
  assert.ok(list.json<{ id: string }[]>().some((b) => b.id === created.id));
  const asMember = await call("POST", `/workspaces/${ws}/broadcasts`, {}, memberOf(org));
  assert.equal(asMember.statusCode, 403);
  // Another organization cannot see it.
  const other = newOrg();
  const otherWs = (await call("GET", "/workspaces", undefined, adminOf(other))).json<Workspace[]>()[0]!.id;
  assert.equal((await call("GET", `/workspaces/${otherWs}/broadcasts/${created.id}`, undefined, adminOf(other))).statusCode, 404);
  await deleteOrgs(other);
});

test("the sweep sends within the daily limit and never twice", async () => {
  const { id: employeeId } = await newEmployee();
  const phones = ["+919811000001", "+919811000002", "+919811000003", "+919811000004", "+919811000005"];
  const b = await create(employeeId, phones);
  tier = "TIER_1K";
  const launched = await act(b.id, "launch");
  assert.equal(launched.status, "SENDING");
  assert.equal(launched.dailyLimit, 1000);
  await prisma.broadcast.update({ where: { id: b.id }, data: { dailyLimit: 3 } });

  await Promise.all([sweep(), sweep()]);
  assert.equal(sent.length, 3);
  assert.equal(new Set(sent.map((s) => s.to)).size, 3);
  await sweep();
  assert.equal(sent.length, 3, "the limit holds for 24 hours");
  assert.equal((await detail(b.id)).counts.QUEUED, 2);

  await nextDay(b.id);
  await sweep();
  assert.equal(sent.length, 5);
  assert.equal(new Set(sent.map((s) => s.to)).size, 5);
  const done = await detail(b.id);
  assert.equal(done.status, "DONE");
  assert.equal(done.counts.SENT, 5);
  assert.ok(done.finishedAt);
  assert.ok((await recipients(b.id)).every((r) => r.channelMessageId));
});

test("a send that throws leaves only its own row for the reaper; the rest go back in the queue", async () => {
  const { id: employeeId } = await newEmployee();
  const b = await create(employeeId, ["+919818000001", "+919818000002", "+919818000003", "+919818000004"]);
  await act(b.id, "launch");
  let calls = 0;
  const errors: unknown[] = [];
  const result = await runBroadcasts(
    async () => {
      if (++calls === 2) throw new Error("database blip");
      return { error: null, channelMessageId: null, code: null };
    },
    { error: (obj) => errors.push(obj), warn() {} },
  );
  assert.equal(result.sent, 1);
  assert.equal(errors.length, 1);
  const rows = await recipients(b.id);
  assert.deepEqual(rows.map((r) => r.status), ["SENT", "SENDING", "QUEUED", "QUEUED"]);

  // Ten minutes on, the reaper fails the row in hand (it may have gone out); the others are sent.
  await prisma.broadcastRecipient.update({ where: { id: rows[1]!.id }, data: { sentAt: new Date(Date.now() - 11 * 60_000) } });
  await sweep();
  assert.deepEqual(sent.map((s) => s.to).sort(), ["919818000003", "919818000004"]);
  const after = await recipients(b.id);
  assert.equal(after[1]!.status, "FAILED");
  assert.equal(after[1]!.error, "Stopped while sending");
  assert.equal((await detail(b.id)).status, "DONE");
});

test("failed sends of the last 24 hours count toward the tier", async () => {
  const { id: employeeId } = await newEmployee();
  const b = await create(employeeId, ["+919819000001", "+919819000002", "+919819000003", "+919819000004"]);
  await act(b.id, "launch");
  await prisma.broadcast.update({ where: { id: b.id }, data: { dailyLimit: 3 } });
  const [first] = await recipients(b.id);
  await prisma.broadcastRecipient.update({ where: { id: first!.id }, data: { status: "FAILED", error: "Stopped while sending", sentAt: new Date(Date.now() - 3_600_000) } });
  await sweep();
  assert.equal(sent.length, 2);
  assert.equal((await detail(b.id)).counts.QUEUED, 1);
});

test("Twilio and Telnyx numbers take their daily limit from the channel setting, else 250", async () => {
  const { id: employeeId } = await newEmployee();
  const number = `+1555${String(Date.now()).slice(-7)}`;
  const set = (config: object) => call("PUT", `/workspaces/${ws}/employees/${employeeId}/channels/whatsapp`, { config });
  assert.equal((await set({ provider: "twilio", number, broadcastDailyLimit: 0 })).statusCode, 400);
  assert.equal((await set({ provider: "twilio", number, broadcastDailyLimit: 40 })).statusCode, 200);
  const limited = await create(employeeId, ["+919820000001"]);
  assert.equal((await act(limited.id, "launch")).dailyLimit, 40);
  await act(limited.id, "cancel");
  assert.equal((await set({ provider: "telnyx", number })).statusCode, 200);
  const plain = await create(employeeId, ["+919820000002"]);
  assert.equal((await act(plain.id, "launch")).dailyLimit, 250);
  await act(plain.id, "cancel");
});

test("variables are filled from the mapping", async () => {
  const { id: employeeId } = await newEmployee();
  const res = await call("POST", `/workspaces/${ws}/broadcasts`, {
    employeeId,
    name: "Reminder",
    template: TEMPLATE,
    mapping: [{ column: "first_name" }, { text: "Friday" }, { column: "missing" }],
    recipients: [{ phone: "+919812000001", data: { first_name: "Asha" } }],
  });
  assert.equal(res.statusCode, 201, res.payload);
  await act(res.json<BroadcastCreated>().id, "launch");
  await sweep();
  assert.deepEqual(sent, [{ to: "919812000001", template: "offer", variables: ["Asha", "Friday", ""], text: undefined }]);
});

test("a Meta quality error pauses the broadcast", async () => {
  const { id: employeeId } = await newEmployee();
  const b = await create(employeeId, ["+919813000001", "+919813000002", "+919813000003", "+919813000004"]);
  await act(b.id, "launch");
  refusals = [undefined, 131048];
  await sweep();
  const paused = await detail(b.id);
  assert.equal(paused.status, "PAUSED");
  assert.match(paused.pauseReason ?? "", /131048/);
  assert.equal(paused.counts.SENT, 1);
  assert.equal(paused.counts.FAILED, 1);
  assert.equal(paused.counts.QUEUED, 2);
  assert.equal(sent.length, 1);
  await sweep();
  assert.equal(sent.length, 1, "a paused broadcast sends nothing");

  const resumed = await act(b.id, "resume");
  assert.equal(resumed.status, "SENDING");
  assert.equal(resumed.pauseReason, null);
  await sweep();
  assert.equal(sent.length, 3);
  assert.equal((await detail(b.id)).status, "DONE");
});

test("an opt-out after launch is respected", async () => {
  const { id: employeeId, pnid } = await newEmployee();
  const b = await create(employeeId, ["+919814000001", "+919814000002"]);
  await act(b.id, "launch");
  await prisma.broadcast.update({ where: { id: b.id }, data: { dailyLimit: 1 } });
  await sweep();
  assert.equal(sent.length, 1);
  const later = ["+919814000001", "+919814000002"].find((p) => `+${sent[0]!.to}` !== p)!;
  await customerSays(later, "STOP", pnid);
  await nextDay(b.id);
  sent = [];
  await sweep();
  assert.deepEqual(sent, [], "nothing is sent to the opted-out number");
  const row = (await recipients(b.id)).find((r) => r.phone === later)!;
  assert.equal(row.status, "SKIPPED");
  assert.equal(row.skipReason, "opted_out");
  assert.equal((await detail(b.id)).status, "DONE");
});

test("delivery receipts and replies update recipients", async () => {
  const { id: employeeId, pnid } = await newEmployee();
  const phone = "+919815000001";
  const b = await create(employeeId, [phone]);
  await act(b.id, "launch");
  await sweep();
  const [r] = await recipients(b.id);
  assert.equal(r!.status, "SENT");
  const message = await prisma.channelMessage.findUniqueOrThrow({ where: { id: r!.channelMessageId! } });
  assert.equal(message.template, "offer");
  const receipt = (status: string) => waWebhook({ statuses: [{ id: message.providerMessageId, status, timestamp: "1", recipient_id: phone.slice(1) }] }, pnid);
  const statusOf = async () => (await prisma.broadcastRecipient.findUniqueOrThrow({ where: { id: r!.id } })).status;
  await receipt("read");
  await until(async () => (await statusOf()) === "READ", "READ");
  await receipt("delivered"); // late
  await sleep(100);
  assert.equal(await statusOf(), "READ");

  script = ["Glad you like the offer!"];
  await customerSays(phone, "Tell me more", pnid);
  assert.equal(await statusOf(), "REPLIED");
  assert.deepEqual(sent.at(-1), { to: phone.slice(1), template: undefined, variables: [], text: "Glad you like the offer!" });
  assert.equal((await detail(b.id)).counts.REPLIED, 1);
});

test("platform-number template sends are metered; own-connection sends are not", async () => {
  const { id: employeeId } = await newEmployee();
  const b = await create(employeeId, ["+919816000001"]);
  await act(b.id, "launch");
  await sweep();
  const [r] = await recipients(b.id);
  const channel = await prisma.employeeChannel.findUniqueOrThrow({ where: { employeeId_kind: { employeeId, kind: "whatsapp" } } });
  const base = { organizationId: org, workspaceId: ws, employeeId, channel: "whatsapp", direction: "OUTBOUND" as const, text: "x", from: channel.address };
  // A template the employee sent on its own (send_whatsapp): priced by the category the provider listed. A failed one is not billed.
  const tool = await prisma.channelMessage.create({ data: { ...base, channelId: channel.id, status: "DELIVERED", to: "+14155550100", template: "reminder", templateCategory: "utility" } });
  // No category known (an older row): billed as marketing, the highest.
  const unknown = await prisma.channelMessage.create({ data: { ...base, channelId: channel.id, status: "DELIVERED", to: "+14155550101", template: "reminder" } });
  // Its channel deleted before the meter ran: still billed.
  const orphan = await prisma.channelMessage.create({ data: { ...base, channelId: "deleted-channel", status: "SENT", to: "+14155550102", template: "reminder", templateCategory: "utility" } });
  const failed = await prisma.channelMessage.create({ data: { ...base, channelId: channel.id, status: "FAILED", to: "+14155550100", template: "reminder" } });
  // Through the organization's own connection: Meta bills them, we do not.
  const { id: ownEmployee } = await newEmployee();
  const own = await prisma.employeeChannel.update({ where: { employeeId_kind: { employeeId: ownEmployee, kind: "whatsapp" } }, data: { config: { phoneNumberId: "own-1", connectionId: "conn_own" } } });
  const ownSend = await prisma.channelMessage.create({ data: { ...base, employeeId: ownEmployee, channelId: own.id, status: "SENT", to: "+919816000002", template: "offer" } });

  const prices = { sttPerMinute: null, ttsPer1kChars: null, callPerMinute: null, emailPerSend: null, smsPerSend: null, whatsappTemplatePerSend: null };
  await meter(org, new Date(Date.now() - 3_600_000), { markup: 0.5, prices });
  const usage = (id: string) => prisma.usageEvent.findUnique({ where: { id: `channel_message:${id}` } });
  const broadcastUsage = await usage(r!.channelMessageId!);
  assert.equal(broadcastUsage?.kind, "provider");
  assert.equal((broadcastUsage?.detail as { providerType: string }).providerType, "whatsapp_template");
  assert.ok(Math.abs(broadcastUsage!.costUsd! - 0.0107) < 1e-9, "India marketing");
  assert.ok(Math.abs(broadcastUsage!.amountUsd! - 0.0107 * 1.5) < 1e-9);
  const toolUsage = await usage(tool.id);
  assert.ok(Math.abs(toolUsage!.costUsd! - 0.004) < 1e-9, "US utility");
  assert.ok(Math.abs((await usage(unknown.id))!.costUsd! - 0.025) < 1e-9, "US marketing");
  assert.ok(Math.abs((await usage(orphan.id))!.costUsd! - 0.004) < 1e-9, "deleted channel still billed");
  assert.equal(await usage(failed.id), null);
  assert.equal(await usage(ownSend.id), null);

  // BILLING_PRICE_WHATSAPP_TEMPLATE replaces the table; the markup still applies (what the estimate shows).
  const flat = await prisma.channelMessage.create({ data: { ...base, channelId: channel.id, status: "SENT", to: "+919816000003", template: "reminder" } });
  await meter(org, new Date(Date.now() - 3_600_000), { markup: 0.2, prices: { ...prices, whatsappTemplatePerSend: 0.05 } });
  assert.ok(Math.abs((await usage(flat.id))!.amountUsd! - 0.06) < 1e-9);
});

test("/v1/broadcasts needs messages:write; idempotent replay returns the same broadcast", async () => {
  const { id: employeeId } = await newEmployee();
  const key = async (scopes: string[]) => {
    const res = await call("POST", "/developer/api-keys", { name: scopes.join(","), workspaceId: ws, scopes });
    assert.equal(res.statusCode, 201, res.payload);
    return `Bearer ${res.json<CreatedApiKey>().secret}`;
  };
  const writer = await key(["messages:write"]);
  const reader = await key(["messages:read"]);
  const body = { employeeId, name: "API", template: TEMPLATE, mapping: [], recipients: [{ phone: "+919817000001", data: {} }, { phone: "bad", data: {} }] };
  const headers = { authorization: writer, "idempotency-key": `bc-${Date.now()}` };
  const first = await app.inject({ method: "POST", url: "/v1/broadcasts", headers, payload: body });
  assert.equal(first.statusCode, 201, first.payload);
  const created = first.json<{ id: string; status: string; counts: Record<string, number> }>();
  assert.equal(created.status, "SENDING");
  assert.equal(created.counts.QUEUED, 1);
  assert.equal(created.counts.SKIPPED, 1);
  const again = await app.inject({ method: "POST", url: "/v1/broadcasts", headers, payload: body });
  assert.equal(again.headers["idempotent-replayed"], "true");
  assert.equal(again.json<{ id: string }>().id, created.id);
  assert.equal(await prisma.broadcast.count({ where: { organizationId: org, name: "API" } }), 1);

  assert.equal((await app.inject({ method: "POST", url: "/v1/broadcasts", headers: { authorization: reader }, payload: body })).statusCode, 403);
  const list = await app.inject({ method: "GET", url: "/v1/broadcasts", headers: { authorization: reader } });
  assert.equal(list.statusCode, 200, list.payload);
  assert.ok(list.json<{ data: { id: string }[] }>().data.some((b) => b.id === created.id));
  const one = await app.inject({ method: "GET", url: `/v1/broadcasts/${created.id}`, headers: { authorization: reader } });
  assert.equal(one.json<{ id: string }>().id, created.id);
  assert.equal((await app.inject({ method: "GET", url: "/v1/broadcasts/nope", headers: { authorization: reader } })).statusCode, 404);
  // Stop it so later sweeps (other test runs) never pick it up.
  await act(created.id, "cancel");
});

test("the provider's template category is billed, not the one typed: a marketing template sent as utility bills as marketing", async () => {
  const { id: employeeId, pnid } = await newEmployee();
  assert.equal((await call("PUT", `/workspaces/${ws}/employees/${employeeId}/channels/whatsapp`, { config: { phoneNumberId: pnid, wabaId: "1234567" } })).statusCode, 200);
  const b = await create(employeeId, ["+919821000001"], { template: { ...TEMPLATE, category: "utility" } });
  assert.equal(((await prisma.broadcast.findUniqueOrThrow({ where: { id: b.id } })).template as { category: string }).category, "marketing");
  await act(b.id, "launch");
  await sweep();
  const [r] = await recipients(b.id);
  assert.equal((await prisma.channelMessage.findUniqueOrThrow({ where: { id: r!.channelMessageId! } })).templateCategory, "marketing");
  const prices = { sttPerMinute: null, ttsPer1kChars: null, callPerMinute: null, emailPerSend: null, smsPerSend: null, whatsappTemplatePerSend: null };
  await meter(org, new Date(Date.now() - 3_600_000), { markup: 0, prices });
  const usage = await prisma.usageEvent.findUnique({ where: { id: `channel_message:${r!.channelMessageId}` } });
  assert.ok(Math.abs(usage!.costUsd! - 0.0107) < 1e-9, "India marketing, not utility");
  // A template Meta lists as utility keeps utility.
  const u = await create(employeeId, ["+919821000002"], { template: { name: "reminder", language: "en", category: "marketing" } });
  assert.equal(((await prisma.broadcast.findUniqueOrThrow({ where: { id: u.id } })).template as { category: string }).category, "utility");
});

test("a suspended organization's sending broadcast is paused, not sent", async () => {
  const { id: employeeId } = await newEmployee();
  const b = await create(employeeId, ["+919822000001"]);
  await act(b.id, "launch");
  await prisma.organization.update({ where: { id: org }, data: { status: "SUSPENDED" } });
  try {
    await sweep();
  } finally {
    await prisma.organization.update({ where: { id: org }, data: { status: "ACTIVE" } });
  }
  assert.equal(sent.length, 0);
  const d = await detail(b.id);
  assert.equal(d.status, "PAUSED");
  assert.match(d.pauseReason ?? "", /suspended/);
  // Past the plan's limit: the same.
  const limited = await create(employeeId, ["+919822000002"]);
  await act(limited.id, "launch");
  await runBroadcasts(async () => ({ error: null, channelMessageId: null, code: null }), { error() {} }, { planLimits: async () => "Your plan's AI usage is used up" });
  assert.equal((await detail(limited.id)).pauseReason, "Your plan's AI usage is used up");
});

test("a turned-off WhatsApp channel pauses its broadcast", async () => {
  const { id: employeeId } = await newEmployee();
  const b = await create(employeeId, ["+919823000001"]);
  await act(b.id, "launch");
  await prisma.employeeChannel.update({ where: { employeeId_kind: { employeeId, kind: "whatsapp" } }, data: { enabled: false } });
  await sweep();
  assert.equal(sent.length, 0);
  assert.equal((await detail(b.id)).pauseReason, "The WhatsApp channel is turned off");
});

test("quality and rate codes pause on every provider", () => {
  assert.equal(codeOf("WhatsApp refused (131048): spam rate limit hit"), "131048");
  assert.equal(codeOf("Twilio error 63018: rate limit exceeded"), "63018");
  assert.equal(codeOf("Twilio error 63049: Meta chose not to deliver"), "63049");
  assert.equal(codeOf("Telnyx error 131056: pair rate limit"), "131056");
  assert.ok(pauses(codeOf("Twilio error 63018: rate limit exceeded")));
  assert.ok(pauses(codeOf("Twilio error 63049: Meta chose not to deliver")));
  assert.ok(pauses(codeOf("WhatsApp refused (130429): throughput")));
  assert.equal(pauses(codeOf("Twilio error 63016: outside the 24-hour window")), false);
  assert.equal(pauses(codeOf("WhatsApp refused (131026): undeliverable")), false);
  assert.equal(pauses(codeOf(null)), false);
});

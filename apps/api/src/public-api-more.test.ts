// Needs the dev database. /v1 after Phase H: employee settings, tools, AI model and voice, voices, WhatsApp insights in the
// SDK, webhook endpoints, a person's reply, knowledge documents and deletes, and the call.started, call_list.completed,
// broadcast.completed and knowledge.document.processed events.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AIProvider } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import { createClient, WorkforceError } from "@workforce/sdk";
import { API_SCOPES, defaultEmployeeConfig, type CreatedApiKey, type EmployeeDetail, type Workspace } from "@workforce/shared";
import { buildApp } from "./app.ts";
import { webhookService } from "./public/webhooks.ts";
import { adminOf, deleteOrgs, headerAuth, newOrg } from "./testing.ts";

const KEY = "public-api-more-credentials-key-0123456789";
const HOOK_URL = "https://203.0.113.10/hooks"; // TEST-NET-3: public, never resolved
const orgA = newOrg();
const orgB = newOrg();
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
  const res = await call("POST", "/developer/api-keys", { name: "More", workspaceId, scopes }, adminOf(org));
  assert.equal(res.statusCode, 201, res.payload);
  return createClient({ apiKey: res.json<CreatedApiKey>().secret, baseUrl: "http://api.test", fetch: viaApp, maxRetries: 0 });
};
const refused = (status: number) => (err: unknown) => err instanceof WorkforceError && err.status === status;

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

test("employee settings: partial changes make a version, checked like the dashboard; tools, model and voice; voices", async () => {
  const before = await full.employees.getSettings(ava);
  assert.equal(before.version, 1);
  const saved = await full.employees.saveVersion(ava, {
    workingHours: { timezone: "Asia/Kolkata" },
    escalation: { enabled: true, contactEmail: "team@example.test" },
    calls: { maxCallMinutes: 7 },
  });
  assert.equal(saved.latestVersion, 2);
  assert.equal(saved.publishedVersion, 1, "saving does not publish");
  const after = await full.employees.getSettings(ava);
  assert.equal(after.timeZone, "Asia/Kolkata");
  assert.deepEqual(after.workingHours.days, before.workingHours.days, "fields not sent are kept");
  assert.equal(after.escalation.enabled, true);
  assert.equal(after.escalation.onCustomerRequest, before.escalation.onCustomerRequest);
  assert.equal(after.calls.maxCallMinutes, 7);
  assert.equal(after.calls.silencePromptSec, before.calls.silencePromptSec);
  assert.equal((await full.employees.getSettings(ava, { version: 1 })).calls.maxCallMinutes, before.calls.maxCallMinutes, "versions are immutable");
  // The dashboard's own rule: escalation on needs a contact email.
  await assert.rejects(full.employees.saveVersion(ava, { escalation: { contactEmail: "" } }), refused(400));
  await assert.rejects(full.employees.saveVersion(ava, { workingHours: { timezone: "Mars/Base" } }), refused(400));

  assert.deepEqual((await full.employees.setTools(ava, { tools: [{ name: "web_search", config: {} }] })).data.map((t) => t.name), ["web_search"]);
  assert.deepEqual((await full.employees.listTools(ava)).data.map((t) => t.name), ["web_search"]);
  await assert.rejects(other.employees.listTools(ava), refused(404));

  const providers = { llm: { connectionId: null, model: "gpt-test" }, tts: { connectionId: null, voice: "voice-123" } };
  assert.deepEqual(await full.employees.setProviders(ava, providers), providers);
  assert.deepEqual(await full.employees.getProviders(ava), providers);
  await assert.rejects(full.employees.setProviders(ava, { llm: { connectionId: "missing", model: "x" } }), refused(400));
  await assert.rejects(other.employees.setProviders(ava, providers), refused(404));

  await prisma.voiceClone.create({ data: { organizationId: orgA, workspaceId: ws, name: "Asha", providerVoiceId: "el-asha", consentText: "yes", consentBy: "user_admin", createdBy: "user_admin" } });
  const voices = await full.voices.list();
  assert.deepEqual(voices.data.map((v) => [v.name, v.voiceId, v.provider]), [["Asha", "el-asha", "elevenlabs"]]);
  assert.equal((await other.voices.list()).data.length, 0);

  const readOnly = await sdkWith(["employees:read"]);
  await assert.rejects(readOnly.employees.setTools(ava, { tools: [] }), refused(403));
});

test("WhatsApp insights through the SDK", async () => {
  const insights = await full.analytics.whatsappInsights({ from: "2026-01-01", to: "2026-02-01" });
  assert.equal(insights.sent, 0);
});

test("webhook endpoints through /v1: own scopes, secret once, the key's workspace only", async () => {
  const reader = await sdkWith(["webhooks:read"]);
  await assert.rejects(reader.webhooks.create({ url: HOOK_URL, events: ["call.started"] }), refused(403));
  const old = await sdkWith(["employees:write", "conversations:write"]);
  await assert.rejects(old.webhooks.list(), refused(403), "existing scopes do not include webhooks");

  const created = await full.webhooks.create({ url: HOOK_URL, events: ["call.started", "message.sent"], description: "CRM" });
  assert.match(created.secret, /^whsec_/);
  assert.equal(Object.hasOwn(created.endpoint, "secret"), false);
  const id = created.endpoint.id;
  assert.deepEqual((await reader.webhooks.list()).data.map((e) => e.id), [id]);
  assert.equal((await reader.webhooks.get(id)).description, "CRM");
  assert.equal((await full.webhooks.update(id, { enabled: false, events: ["call.started"] })).enabled, false);
  await assert.rejects(full.webhooks.create({ url: "https://127.0.0.1/hook", events: ["call.started"] }), refused(400));

  const sent = received;
  const delivery = await full.webhooks.test(id);
  assert.equal(delivery.event, "webhook.test");
  assert.equal(delivery.status, "succeeded");
  assert.equal(received, sent + 1);

  await assert.rejects(other.webhooks.get(id), refused(404));
  await assert.rejects(other.webhooks.delete(id), refused(404));
  assert.equal((await other.webhooks.list()).data.length, 0);
  assert.deepEqual(await full.webhooks.delete(id), { deleted: true });
  await assert.rejects(full.webhooks.get(id), refused(404));
  assert.equal(await prisma.developerAuditLog.count({ where: { organizationId: orgA, targetId: id, actorId: { startsWith: "api:" } } }), 4);
});

test("a person's reply through /v1: its own scope, takes the conversation over", async () => {
  const { conversationId } = await full.employees.sendMessage(ava, { message: "Hello", customer: "reply@example.test" });
  const writer = await sdkWith(["conversations:write", "conversations:read"]);
  await assert.rejects(writer.conversations.reply(conversationId, { text: "Hi, Priya here" }), refused(403));
  const message = await full.conversations.reply(conversationId, { text: "Hi, Priya here" });
  assert.equal(message.role, "agent");
  assert.equal(message.text, "Hi, Priya here");
  const conversation = await full.conversations.get(conversationId);
  assert.equal(conversation.status, "human_active");
  assert.equal(conversation.messages.at(-1)?.id, message.id);
  const row = await prisma.conversationMessage.findUniqueOrThrow({ where: { id: message.id } });
  assert.match(row.authorId ?? "", /^api:/);
  await assert.rejects(other.conversations.reply(conversationId, { text: "x" }), refused(404));
});

test("knowledge documents: list, delete a document, delete a source; other organizations get 404", async () => {
  const source = await full.knowledge.createSource({ name: `Docs ${Date.now()}` });
  const doc = (name: string, status: "READY" | "FAILED") =>
    prisma.knowledgeDocument.create({
      data: { organizationId: orgA, workspaceId: ws, sourceId: source.id, name, kind: "txt", sizeBytes: 2, content: new Uint8Array([104, 105]), status, createdBy: "user_admin" },
    });
  const a = await doc("a.txt", "READY");
  const b = await doc("b.txt", "FAILED");
  assert.deepEqual((await full.knowledge.listDocuments(source.id)).data.map((d) => d.id).sort(), [a.id, b.id].sort());
  assert.deepEqual((await full.knowledge.listDocuments(source.id, { status: "failed" })).data.map((d) => d.id), [b.id]);
  const page = await full.knowledge.listDocuments(source.id, { limit: 1 });
  assert.equal(page.data.length, 1);
  assert.ok(page.nextCursor);

  await assert.rejects(other.knowledge.deleteDocument(a.id), refused(404));
  await assert.rejects(other.knowledge.deleteSource(source.id), refused(404));
  await assert.rejects(other.knowledge.listDocuments(source.id), refused(404));
  const reader = await sdkWith(["knowledge:read"]);
  await assert.rejects(reader.knowledge.deleteDocument(a.id), refused(403));

  assert.deepEqual(await full.knowledge.deleteDocument(a.id), { deleted: true });
  assert.equal(await prisma.knowledgeDocument.count({ where: { id: a.id } }), 0);
  assert.deepEqual(await full.knowledge.deleteSource(source.id), { deleted: true });
  assert.equal(await prisma.knowledgeDocument.count({ where: { id: b.id } }), 0, "its documents go with it");
  await assert.rejects(full.knowledge.getSource(source.id), refused(404));
});

test("new events: call.started, call_list.completed, broadcast.completed, knowledge.document.processed", async () => {
  const events = ["call.started", "call_list.completed", "broadcast.completed", "knowledge.document.processed"] as const;
  const { endpoint } = await full.webhooks.create({ url: HOOK_URL, events: [...events] });
  const tenant = { organizationId: orgA, workspaceId: ws };
  const placed = await prisma.call.create({
    data: { ...tenant, employeeId: ava, employeeVersion: 1, direction: "OUTBOUND", status: "COMPLETED", from: "+14155550100", to: "+14155550101", greeting: "" },
  });
  const list = await prisma.callList.create({ data: { ...tenant, employeeId: ava, name: "Leads", status: "COMPLETED", completedAt: new Date() } });
  const broadcast = await prisma.broadcast.create({
    data: { ...tenant, employeeId: ava, name: "Offer", template: { name: "offer", language: "en", category: "marketing" }, mapping: [], status: "DONE", estimatedCostUsd: 0, finishedAt: new Date() },
  });
  const source = await full.knowledge.createSource({ name: `Events ${Date.now()}` });
  const document = await prisma.knowledgeDocument.create({
    data: { ...tenant, sourceId: source.id, name: "c.txt", kind: "txt", sizeBytes: 1, status: "FAILED", error: "No text", processedAt: new Date(), createdBy: "user_admin" },
  });
  // Not yet finished: no events.
  await prisma.callList.create({ data: { ...tenant, employeeId: ava, name: "Running", status: "RUNNING" } });
  await prisma.knowledgeDocument.create({ data: { ...tenant, sourceId: source.id, name: "d.txt", kind: "txt", sizeBytes: 1, createdBy: "user_admin" } });

  const hooks = webhookService({ secret: KEY, fetch: receiver, log: app.log });
  await hooks.scan(orgA);
  await hooks.scan(orgA); // scanning again queues nothing twice
  const rows = await prisma.webhookDelivery.findMany({ where: { endpointId: endpoint.id } });
  const byEvent = Object.fromEntries(rows.map((r) => [r.event, r.payload as { data: Record<string, unknown> }]));
  assert.deepEqual(rows.map((r) => r.event).sort(), [...events].sort());
  assert.equal(byEvent["call.started"]!.data.id, placed.id);
  assert.equal(byEvent["call.started"]!.data.direction, "outbound");
  assert.equal(byEvent["call_list.completed"]!.data.id, list.id);
  assert.equal(byEvent["call_list.completed"]!.data.status, "COMPLETED");
  assert.equal(byEvent["broadcast.completed"]!.data.id, broadcast.id);
  assert.equal(byEvent["broadcast.completed"]!.data.status, "DONE");
  assert.deepEqual(
    [byEvent["knowledge.document.processed"]!.data.id, byEvent["knowledge.document.processed"]!.data.status, byEvent["knowledge.document.processed"]!.data.sourceId],
    [document.id, "failed", source.id],
  );
});

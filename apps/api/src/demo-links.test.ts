// Needs the database from .env to be running. Public demo links: management, the visitor chat through the virtual
// channel, tagging, limits and expiry.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AIProvider } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import { memoryService } from "@workforce/memory";
import { DEMO_BUSY, DEMO_ENDED, defaultEmployeeConfig, type DemoLinkInfo, type EmployeeDetail, type Workspace } from "@workforce/shared";
import { buildApp } from "./app.ts";
import { dashboardOrigin, demoLinkOfCall } from "./channels/virtual.ts";
import { adminOf, deleteOrgs, headerAuth, memberOf, newOrg } from "./testing.ts";

const org = newOrg();
const orgB = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let ava: string;
let paused: string;

const model: AIProvider = {
  name: "fake",
  model: "fake-1",
  async *stream() {
    yield { type: "text", text: "Hello from the demo." };
    yield { type: "done", inputTokens: 1, outputTokens: 1 };
  },
};

const api = (method: "GET" | "POST" | "DELETE", url: string, payload?: object, headers: Record<string, string> = adminOf(org)) => app.inject({ method, url, headers, payload });
const chat = (token: string, path: string, payload: object, headers: Record<string, string> = {}) =>
  app.inject({ method: "POST", url: `/chat/${token}/${path}`, headers: { "content-type": "application/json", origin: dashboardOrigin(), ...headers }, payload });
const link = async (employeeId = ava, body: object = { label: "Website", voice: true }) => {
  const res = await api("POST", `/workspaces/${ws}/employees/${employeeId}/demo-links`, body);
  assert.equal(res.statusCode, 201, res.payload);
  return res.json<DemoLinkInfo>();
};
/** A visitor opens the chat and sends one message. */
const visit = async (token: string, ip?: string) => {
  const session = await app.inject({ method: "POST", url: `/chat/${token}/session`, headers: { "content-type": "application/json", origin: dashboardOrigin() }, payload: {}, ...(ip && { remoteAddress: ip }) });
  return session;
};
const talk = async (token: string, ip?: string) => {
  const session = await visit(token, ip);
  if (session.statusCode !== 200) return { session };
  const reply = await chat(token, "messages", { message: "Hi there" }, { authorization: `Bearer ${session.json<{ token: string }>().token}` });
  return { session, reply };
};

before(async () => {
  app = await buildApp({ authenticate: headerAuth, provider: model, memory: () => memoryService(model, 5000), logger: false });
  await app.ready();
  ws = (await api("GET", "/workspaces")).json<Workspace[]>()[0]?.id ?? "";
  const create = async (name: string) =>
    (await api("POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig("UTC"), name, role: "Sales assistant" })).json<EmployeeDetail>().id;
  ava = await create("Ava");
  paused = await create("Paused");
  for (const id of [ava, paused]) assert.equal((await api("POST", `/workspaces/${ws}/employees/${id}/publish`, { version: 1 })).statusCode, 200);
});
after(async () => {
  await app.close();
  await deleteOrgs(org, orgB);
});

test("create, list and revoke a demo link (admin only)", async () => {
  const base = `/workspaces/${ws}/employees/${ava}/demo-links`;
  assert.equal((await api("POST", base, { label: "Website" }, memberOf(org))).statusCode, 403);
  const created = await link();
  assert.match(created.url, /\/try\/dl_[\w-]{24}$/);
  assert.equal(created.url, `${dashboardOrigin()}/try/${created.token}`);
  assert.ok(!("secret" in created));
  assert.equal((await api("POST", base, { label: "" })).statusCode, 400);
  const listed = (await api("GET", base, undefined, memberOf(org))).json<DemoLinkInfo[]>();
  assert.deepEqual(listed.map((l) => l.id), [created.id]);

  assert.equal((await api("DELETE", `${base}/${created.id}`, undefined, memberOf(org))).statusCode, 403);
  assert.equal((await api("DELETE", `${base}/${created.id}`)).statusCode, 200);
  const after = await chat(created.token, "session", {});
  assert.equal(after.statusCode, 404);
  assert.equal(after.json<{ error: string }>().error, DEMO_ENDED);
  assert.equal((await api("DELETE", `${base}/nope`)).statusCode, 404);
});

test("a demo link chats with the published employee and tags the conversation", async () => {
  const demo = await link();
  const { session, reply } = await talk(demo.token);
  assert.equal(session.statusCode, 200, session.payload);
  assert.equal(session.json<{ employee: { name: string } }>().employee.name, "Ava");
  assert.equal(reply?.statusCode, 200, reply?.payload);
  assert.match(reply?.payload ?? "", /Hello from the demo\./);
  const conversation = await prisma.conversation.findFirstOrThrow({ where: { demoLinkId: demo.id } });
  assert.equal(conversation.channel, "web_chat");
  const rows = await prisma.channelMessage.findMany({ where: { conversationId: conversation.id } });
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.channelId === `demo:${demo.id}`));
  const otherOrigin = await app.inject({ method: "POST", url: `/chat/${demo.token}/session`, headers: { origin: "https://evil.example" }, payload: {} });
  assert.equal(otherOrigin.statusCode, 403);
});

test("limits: conversations per day (counted at the first message) and per IP", async () => {
  const small = await link();
  await prisma.demoLink.update({ where: { id: small.id }, data: { maxConversationsPerDay: 2 } });
  // Sessions are free to mint: the cap counts conversations, which the first message starts.
  const tokens: string[] = [];
  for (const ip of ["10.0.0.1", "10.0.0.2", "10.0.0.3"]) {
    const session = await visit(small.token, ip);
    assert.equal(session.statusCode, 200);
    tokens.push(session.json<{ token: string }>().token);
  }
  const replies = [];
  for (const t of tokens) replies.push(await chat(small.token, "messages", { message: "Hi" }, { authorization: `Bearer ${t}` }));
  assert.deepEqual(replies.map((r) => r.statusCode), [200, 200, 429]);
  assert.equal(replies[2]?.json<{ error: string }>().error, DEMO_BUSY);
  assert.equal(await prisma.conversation.count({ where: { demoLinkId: small.id } }), 2);

  const open = await link();
  for (let i = 0; i < 5; i++) assert.equal((await visit(open.token, "10.0.1.1")).statusCode, 200);
  assert.equal((await visit(open.token, "10.0.1.1")).statusCode, 429);
  assert.equal((await visit(open.token, "10.0.1.2")).statusCode, 200);
});

test("expired link and unpublished employee", async () => {
  const old = await link();
  await prisma.demoLink.update({ where: { id: old.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const ended = await app.inject({ method: "GET", url: `/chat/${old.token}/config` });
  assert.equal(ended.statusCode, 404);
  assert.equal(ended.json<{ error: string }>().error, DEMO_ENDED);
  assert.equal((await api("POST", `/workspaces/${ws}/employees/${ava}/demo-links`, { label: "x", expiresAt: "2020-01-01T00:00:00Z" })).statusCode, 400);

  const demo = await link(paused);
  await prisma.aiEmployee.update({ where: { id: paused }, data: { status: "PAUSED" } });
  const config = await app.inject({ method: "GET", url: `/chat/${demo.token}/config` });
  assert.equal(config.statusCode, 200);
  assert.equal(config.json<{ name: string | null }>().name, null);
  const session = await visit(demo.token);
  assert.equal(session.statusCode, 503);
});

test("call minutes cap", async () => {
  const demo = await link();
  const { session } = await talk(demo.token);
  const { token } = session.json<{ token: string }>();
  const conversation = await prisma.conversation.findFirstOrThrow({ where: { demoLinkId: demo.id } });
  await prisma.call.create({
    data: {
      organizationId: org, workspaceId: ws, employeeId: ava, employeeVersion: 1, direction: "INBOUND", status: "COMPLETED", from: "web:x", to: "web", provider: "web",
      greeting: "Hi", durationSec: 30 * 60, conversationId: conversation.id,
    },
  });
  const res = await chat(demo.token, "call", {}, { authorization: `Bearer ${token}` });
  assert.equal(res.statusCode, 429, res.payload);
  assert.equal(res.json<{ error: string }>().error, DEMO_BUSY);
});

test("live calls count toward the minutes cap", async () => {
  const demo = await link();
  const { session } = await talk(demo.token);
  const { token } = session.json<{ token: string }>();
  await prisma.call.create({
    data: {
      organizationId: org, workspaceId: ws, employeeId: ava, employeeVersion: 1, direction: "INBOUND", status: "IN_PROGRESS", from: "web:y", to: "web", provider: "web",
      greeting: "Hi", createdAt: new Date(Date.now() - 31 * 60_000), answeredAt: new Date(Date.now() - 31 * 60_000), metadata: { demoLinkId: demo.id },
    },
  });
  const res = await chat(demo.token, "call", {}, { authorization: `Bearer ${token}` });
  assert.equal(res.statusCode, 429, res.payload);
});

test("another organization's calls cannot name this link in their metadata", async () => {
  const mine = await link();
  const wsB = (await api("GET", "/workspaces", undefined, adminOf(orgB))).json<Workspace[]>()[0]?.id ?? "";
  const employeeB = (await api("POST", `/workspaces/${wsB}/employees`, { ...defaultEmployeeConfig("UTC"), name: "Bee", role: "Sales assistant" }, adminOf(orgB))).json<EmployeeDetail>().id;
  const outbound = await prisma.call.create({
    data: {
      organizationId: orgB, workspaceId: wsB, employeeId: employeeB, employeeVersion: 1, direction: "OUTBOUND", status: "COMPLETED", from: "+15550001", to: "+15550002",
      provider: "twilio", greeting: "Hi", durationSec: 60 * 60, metadata: { demoLinkId: mine.id },
    },
  });
  assert.equal(await demoLinkOfCall(outbound), null, "not a web call");
  assert.equal(await demoLinkOfCall({ ...outbound, provider: "web" }), null, "a link of another organization");
  assert.equal(await demoLinkOfCall({ ...outbound, organizationId: org, workspaceId: ws, provider: "web" }), mine.id);
  assert.equal(await demoLinkOfCall({ ...outbound, organizationId: org, workspaceId: ws, provider: "web", metadata: { demoLinkId: 5 } }), null);
  // Its minutes do not count against the link either.
  const { session } = await talk(mine.token);
  const res = await chat(mine.token, "call", {}, { authorization: `Bearer ${session.json<{ token: string }>().token}` });
  assert.notEqual(res.statusCode, 429);
});

test("people cannot reply in a demo chat, and the conversation shows its link", async () => {
  const demo = await link(ava, { label: "Pitch deck", voice: false });
  await talk(demo.token);
  const conversation = await prisma.conversation.findFirstOrThrow({ where: { demoLinkId: demo.id } });
  const shown = await api("GET", `/workspaces/${ws}/conversations/${conversation.id}`);
  assert.equal(shown.json<{ demoLink: { label: string } | null }>().demoLink?.label, "Pitch deck");
  const reply = await api("POST", `/workspaces/${ws}/conversations/${conversation.id}/messages`, { text: "Hello" });
  assert.equal(reply.statusCode, 502, reply.payload);
  assert.match(reply.payload, /Agents cannot reply in demo chats/);
});

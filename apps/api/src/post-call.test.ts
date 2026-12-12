// Phase B: the post-call pipeline on the database: destinations (API), claiming ended calls, analysis, deliveries to
// each kind of target with retries, and workflows started by "a call ends".
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "@workforce/database";
import type { AIProvider } from "@workforce/ai-provider";
import {
  defaultEmployeeConfig,
  type CreatedDestination,
  type DestinationDeliveryRecord,
  type DestinationInfo,
  type EmployeeDetail,
  type WorkflowDetail,
  type Workspace,
} from "@workforce/shared";
import type { Mailer } from "@workforce/tools";
import { buildApp } from "./app.ts";
import type { JobDefinitions } from "./jobs.ts";
import { postCallService } from "./post-call.ts";
import { verifyWebhook } from "@workforce/sdk";
import { adminOf, deleteOrgs, headerAuth, memberOf, newOrg } from "./testing.ts";

const KEY = "post-call-credentials-key-0123456789";
const SLACK = "https://hooks.slack.com/services/T0/B0/secret";
const SHEETS = "https://script.google.com/macros/s/abc/exec";
const HOOK = "https://93.184.216.34/calls";
const orgA = newOrg();
const orgB = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let jobs: JobDefinitions;
let ws: string;
let ava: string;
let bob: string;

/** The analysis the fake model gives; a request that is not the analysis gets nothing. */
const analysis = '{"summary":"Wants Premium.","sentiment":"positive","sentimentTrend":"improving","leadStatus":"interested","variables":{"budget":"50000","plan":"premium"}}';
let modelCalls = 0;
const model: AIProvider = {
  name: "fake",
  model: "fake-1",
  async *stream(req) {
    if (req.system.startsWith("You review a finished phone call")) {
      modelCalls++;
      yield { type: "text", text: analysis };
    }
    yield { type: "done", inputTokens: 1, outputTokens: 1 };
  },
};

/** The receivers: what was posted where; `answer` decides the status per URL. */
let posted: { url: string; body: string; headers: Headers }[] = [];
let answer: (url: string) => number = () => 200;
const fakeFetch = (async (url: string | URL, init: RequestInit = {}) => {
  posted.push({ url: String(url), body: String(init.body), headers: new Headers(init.headers) });
  return new Response("ok", { status: answer(String(url)) });
}) as typeof fetch;

let mailed: string[] = [];
let failEmailTo: string | null = null;
const mailer: Mailer = {
  async send({ to }) {
    if (to === failEmailTo) throw new Error("Mailbox unavailable");
    mailed.push(to);
    return { messageId: to, testMode: true };
  },
};

const call = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object, headers = adminOf(orgA)) => app.inject({ method, url, headers, ...(payload && { payload }) });
const destinations = (employee = ava) => `/workspaces/${ws}/employees/${employee}/destinations`;

/** A service of our own over the same database, for this organization only (the app's runs over every one). */
const deps = () => ({
    provider: () => model,
    timeoutMs: 5000,
    mailer,
    sendSms: async () => ({ messageId: "sms" }),
    sendWhatsApp: async () => {},
    crm: async () => null,
    startWorkflow: async () => ({}),
    fetch: fakeFetch,
    secret: KEY,
    log: app.log,
  });
const service = () => postCallService(deps());

/** An ended call of `employee` with a transcript. */
const endedCall = (employee: string, over: object = {}, lines: [string, string][] = [["CUSTOMER", "I want Premium, budget 50000."], ["EMPLOYEE", "Noted."]]) =>
  prisma.call.create({
    data: {
      organizationId: orgA,
      workspaceId: ws,
      employeeId: employee,
      employeeVersion: 1,
      direction: "INBOUND",
      status: "COMPLETED",
      from: "+919800000001",
      to: "+14155550100",
      greeting: "Hi",
      durationSec: 65,
      createdAt: new Date(Date.now() - 3 * 60_000),
      endedAt: new Date(Date.now() - 60_000),
      transcript: { create: lines.map(([speaker, text], i) => ({ speaker: speaker as "CUSTOMER" | "EMPLOYEE", text, offsetMs: i * 1000 })) },
      ...over,
    },
  });

before(async () => {
  app = await buildApp({
    authenticate: headerAuth,
    provider: model,
    logger: false,
    credentialsKey: KEY,
    webhooks: { fetch: fakeFetch },
    email: { resend: null },
    jobs: (definitions) => {
      jobs = definitions;
      return { backend: "inline", send: async () => {} };
    },
  });
  await app.ready();
  ws = (await call("GET", "/workspaces")).json<Workspace[]>()[0]!.id;
  await call("GET", "/workspaces", undefined, adminOf(orgB));
  const variables = [
    { key: "budget", type: "number", description: "Monthly budget" },
    { key: "plan", type: "choice", options: ["Basic", "Premium"] },
  ];
  const created = await call("POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig("Asia/Kolkata"), name: "Ava", role: "Sales", postCall: { variables } });
  assert.equal(created.statusCode, 201, created.payload);
  ava = created.json<EmployeeDetail>().id;
  assert.deepEqual(
    created.json<EmployeeDetail>().versions[0]!.postCall.variables.map((v) => v.key),
    ["budget", "plan"],
  );
  bob = (await call("POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig("Asia/Kolkata"), name: "Bob", role: "Support" })).json<EmployeeDetail>().id;
  for (const id of [ava, bob]) assert.equal((await call("POST", `/workspaces/${ws}/employees/${id}/publish`, { version: 1 })).statusCode, 200);
});

after(async () => {
  await deleteOrgs(orgA, orgB);
  await app.close();
});

test("destinations: admins add them, secrets are sealed and never shown again, bad targets are refused", async () => {
  const webhook = await call("POST", destinations(), { name: "CRM hook", config: { type: "webhook", url: HOOK } });
  assert.equal(webhook.statusCode, 201, webhook.payload);
  assert.match(webhook.json<CreatedDestination>().secret!, /^whsec_/);

  const slack = await call("POST", destinations(), { name: "Sales channel", config: { type: "slack", url: SLACK }, include: { summary: true, transcript: true, variables: true, recording: false } });
  assert.equal(slack.statusCode, 201, slack.payload);
  const info = slack.json<CreatedDestination>().destination;
  assert.equal(info.config.url, undefined);
  assert.equal(info.config.urlHint, "…secret");
  const row = await prisma.callDestination.findUniqueOrThrow({ where: { id: info.id } });
  assert.ok(row.encryptedSecret && !row.encryptedSecret.includes("hooks.slack.com"));

  assert.equal((await call("POST", destinations(), { name: "Sheet", config: { type: "sheets", url: SHEETS }, filters: { leadStatuses: ["not_interested"] } })).statusCode, 201);
  assert.equal((await call("POST", destinations(), { name: "Team", config: { type: "email", to: ["a@x.in", "b@x.in"] } })).statusCode, 201);

  // A CRM connection or number of another organization, a member, another organization's workspace: refused.
  const crm = await call("POST", destinations(), { name: "CRM", config: { type: "crm", connectionId: "nope" } });
  assert.equal(crm.statusCode, 400);
  assert.equal(crm.json<{ issues: { path: string }[] }>().issues[0]!.path, "config.connectionId");
  assert.equal((await call("POST", destinations(), { name: "SMS", config: { type: "sms", phoneNumberId: "nope", to: ["+919800000002"] } })).statusCode, 400);
  assert.equal((await call("POST", destinations(), { name: "x", config: { type: "email", to: ["a@x.in"] } }, memberOf(orgA))).statusCode, 403);
  assert.equal((await call("GET", destinations(), undefined, adminOf(orgB))).statusCode, 404);

  const listed = (await call("GET", destinations())).json<DestinationInfo[]>();
  assert.deepEqual(listed.map((d) => d.type), ["webhook", "slack", "sheets", "email"]);
});

test("a call ends: claimed once, analyzed with typed variables, sent where the filters say, retried on failure", async () => {
  const s = service();
  const c = await endedCall(ava);
  const fresh = await endedCall(ava, { endedAt: new Date() }); // still saving its last lines: not yet
  const ids = await s.claimDue(orgA);
  assert.ok(ids.includes(c.id));
  assert.ok(!ids.includes(fresh.id));
  assert.deepEqual(await s.claimDue(orgA), [], "claimed once");

  answer = (url) => (url === HOOK ? 500 : 200);
  posted = [];
  mailed = [];
  await jobs["call/ended"].handler({ callId: c.id }, { run: (_id, fn) => fn(), sleepUntil: async () => {} });
  const analyzed = await prisma.call.findUniqueOrThrow({ where: { id: c.id } });
  assert.equal(analyzed.leadStatus, "interested");
  assert.equal(analyzed.sentimentTrend, "improving");
  assert.deepEqual(analyzed.variables, { budget: 50000, plan: "Premium" });
  assert.ok(analyzed.analyzedAt);

  // The sheet only wants calls that were not interested.
  const queued = await prisma.callDelivery.findMany({ where: { callId: c.id }, include: { destination: true } });
  assert.deepEqual(queued.map((d) => d.destination.type).sort(), ["email", "slack", "webhook"]);

  // Running the job again changes nothing: no second analysis, no second delivery.
  const before = modelCalls;
  await jobs["call/ended"].handler({ callId: c.id }, { run: (_id, fn) => fn(), sleepUntil: async () => {} });
  assert.equal(modelCalls, before);
  assert.equal(await prisma.callDelivery.count({ where: { callId: c.id } }), 3);

  assert.equal(await s.deliverDue(orgA), 3);
  const slack = posted.find((p) => p.url === SLACK)!;
  assert.match(JSON.parse(slack.body).text, /Lead: Interested/);
  assert.match(JSON.parse(slack.body).text, /Caller: I want Premium/); // this destination includes the transcript
  assert.deepEqual(mailed.sort(), ["a@x.in", "b@x.in"]);

  // The webhook is signed with the destination's secret and retried on backoff.
  const hook = posted.find((p) => p.url === HOOK)!;
  assert.equal(hook.headers.get("webhook-id"), `call.analyzed:${c.id}`);
  const failed = await prisma.callDelivery.findFirstOrThrow({ where: { callId: c.id, destination: { type: "webhook" } } });
  assert.equal(failed.status, "pending");
  assert.equal(failed.attempts, 1);
  assert.ok(failed.nextAttemptAt! > new Date(Date.now() + 50_000));
  assert.equal(await s.deliverDue(orgA), 0, "not due yet");

  answer = () => 200;
  await prisma.callDelivery.update({ where: { id: failed.id }, data: { nextAttemptAt: new Date() } });
  assert.equal(await s.deliverDue(orgA), 1);
  const ok = await prisma.callDelivery.findUniqueOrThrow({ where: { id: failed.id } });
  assert.equal(ok.status, "succeeded");
  assert.deepEqual((ok.log as { ok: boolean }[]).map((l) => l.ok), [false, true]);

  // The last attempt gives up.
  answer = () => 500;
  await prisma.callDelivery.update({ where: { id: failed.id }, data: { status: "pending", attempts: 7, nextAttemptAt: new Date() } });
  await s.deliverDue(orgA);
  assert.equal((await prisma.callDelivery.findUniqueOrThrow({ where: { id: failed.id } })).status, "failed");
  answer = () => 200;
});

test("email: a retry sends only to the recipients that failed", async () => {
  const s = service();
  const c = await endedCall(ava);
  await s.claimDue(orgA);
  failEmailTo = "b@x.in";
  mailed = [];
  await jobs["call/ended"].handler({ callId: c.id }, { run: (_id, fn) => fn(), sleepUntil: async () => {} });
  await s.deliverDue(orgA);
  const email = await prisma.callDelivery.findFirstOrThrow({ where: { callId: c.id, destination: { type: "email" } } });
  assert.equal(email.status, "pending");
  assert.deepEqual(email.sentTo, ["a@x.in"]);
  assert.match((email.log as { error: string }[])[0]!.error, /b@x\.in: Mailbox unavailable/);

  failEmailTo = null;
  mailed = [];
  await prisma.callDelivery.update({ where: { id: email.id }, data: { nextAttemptAt: new Date() } });
  await s.deliverDue(orgA);
  assert.deepEqual(mailed, ["b@x.in"]);
  assert.equal((await prisma.callDelivery.findUniqueOrThrow({ where: { id: email.id } })).status, "succeeded");
});

test("silent calls are not sent to the model; a dial-time list limits destinations; another employee's destinations are not used", async () => {
  const s = service();
  const before = modelCalls;
  const silent = await endedCall(ava, { status: "NO_ANSWER", durationSec: 0 }, []);
  const slackOnly = (await prisma.callDestination.findFirstOrThrow({ where: { employeeId: ava, type: "slack" } })).id;
  const limited = await endedCall(ava, { postCall: { destinationIds: [slackOnly], language: "hi" } });
  const bobs = await endedCall(bob);
  await s.claimDue(orgA);
  for (const id of [silent.id, limited.id, bobs.id]) await jobs["call/ended"].handler({ callId: id }, { run: (_id, fn) => fn(), sleepUntil: async () => {} });

  assert.equal(modelCalls, before + 2); // the limited call and Bob's
  assert.equal((await prisma.call.findUniqueOrThrow({ where: { id: silent.id } })).leadStatus, "no_conversation");
  assert.deepEqual((await prisma.callDelivery.findMany({ where: { callId: limited.id }, include: { destination: true } })).map((d) => d.destination.type), ["slack"]);
  assert.equal(await prisma.callDelivery.count({ where: { callId: bobs.id } }), 0);
  // Bob has no variables: none are invented.
  assert.deepEqual((await prisma.call.findUniqueOrThrow({ where: { id: bobs.id } })).variables, {});
  await s.deliverDue(orgA);
});

test("a model failure is recorded on the call; deliveries still go out without the analysis", async () => {
  const failing: AIProvider = { name: "down", model: "x", stream: () => { throw new Error("Provider unavailable"); } };
  const s = postCallService({ ...deps(), provider: () => failing });
  const c = await endedCall(ava);
  await s.claimDue(orgA);
  await s.handle(c.id);
  const row = await prisma.call.findUniqueOrThrow({ where: { id: c.id } });
  assert.match(row.analysisError!, /Provider unavailable/);
  assert.equal(row.leadStatus, null);
  // Destinations filtered on lead status (the sheet) get nothing; the others still get the call.
  assert.deepEqual((await prisma.callDelivery.findMany({ where: { callId: c.id }, include: { destination: true } })).map((d) => d.destination.type).sort(), ["email", "slack", "webhook"]);
  await s.deliverDue(orgA);
});

test("workflows started by 'a call ends' run once per call, for their employee only", async () => {
  const definition = {
    nodes: [
      { id: "start", type: "trigger", name: "Call ends", position: { x: 0, y: 0 }, config: { kind: "call_ended", employeeId: ava } },
      { id: "done", type: "end", name: "End", position: { x: 0, y: 100 }, config: {} },
    ],
    edges: [{ id: "e0", source: "start", target: "done" }],
  };
  const created = await call("POST", `/workspaces/${ws}/workflows`, { name: "After calls", definition });
  assert.equal(created.statusCode, 201, created.payload);
  const id = created.json<WorkflowDetail>().id;
  assert.equal((await call("POST", `/workspaces/${ws}/workflows/${id}/publish`, { version: 1 })).statusCode, 200);

  const s = service();
  const mine = await endedCall(ava);
  const other = await endedCall(bob);
  await s.claimDue(orgA);
  for (const callId of [mine.id, mine.id, other.id]) await jobs["call/ended"].handler({ callId }, { run: (_id, fn) => fn(), sleepUntil: async () => {} });
  const runs = await prisma.workflowExecution.findMany({ where: { workflowId: id } });
  assert.equal(runs.length, 1);
  assert.equal((runs[0]!.input as { id: string; leadStatus: string }).id, mine.id);
  assert.equal((runs[0]!.input as { leadStatus: string }).leadStatus, "interested");
  await s.deliverDue(orgA);
});

test("the test button sends a sample call now; the delivery log lists it", async () => {
  const sheet = (await prisma.callDestination.findFirstOrThrow({ where: { employeeId: ava, type: "sheets" } })).id;
  posted = [];
  answer = (url) => (url === SHEETS ? 302 : 200); // Apps Script answers with a redirect after running
  const res = await call("POST", `${destinations()}/${sheet}/test`);
  assert.equal(res.statusCode, 200, res.payload);
  assert.equal(res.json<DestinationDeliveryRecord>().status, "succeeded");
  const row = JSON.parse(posted.find((p) => p.url === SHEETS)!.body) as Record<string, unknown>;
  assert.equal(row.leadStatus, "interested");
  assert.equal(row.budget, 50000);
  answer = () => 200;
  const log = (await call("GET", `${destinations()}/${sheet}/deliveries`)).json<DestinationDeliveryRecord[]>();
  assert.equal(log[0]!.callId, null);
});

test("a webhook destination's signature verifies with its secret", async () => {
  const created = (await call("POST", destinations(bob), { name: "Bob hook", config: { type: "webhook", url: HOOK } })).json<CreatedDestination>();
  posted = [];
  await call("POST", `${destinations(bob)}/${created.destination.id}/test`);
  const sent = posted.find((p) => p.url === HOOK)!;
  const event = await verifyWebhook(sent.body, Object.fromEntries(sent.headers), created.secret!);
  assert.equal((event as { type: string }).type, "call.analyzed");
  assert.equal((await call("DELETE", `${destinations(bob)}/${created.destination.id}`)).statusCode, 204);
});

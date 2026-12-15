// Needs the database from .env to be running.
// Phase G1: simulations. An AI caller plays a customer (persona + goal) against an employee version on the
// evaluation channel; granted tools are simulated (validated, never run); the result is graded like a replay.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AIProvider, ChatMessage, CompletionRequest, ToolCall } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import { caseIdsFor, CALLER_PROMPT, END_MARK, ensureDefaultEvaluators, GRADER_PROMPT, runCase, type EvaluationDeps } from "@workforce/evaluation-worker";
import { EXTRACTION_PROMPT } from "@workforce/memory";
import { setTimeout as sleep } from "node:timers/promises";
import { defaultEmployeeConfig, EVALUATION_CHANNEL, type EmployeeDetail, type EvalCaseInfo, type EvalRunInfo, type Workspace } from "@workforce/shared";
import { toolRegistry } from "@workforce/tools";
import { buildApp } from "./app.ts";
import { adminOf, deleteOrgs, headerAuth, memberOf, newOrg } from "./testing.ts";

const org = newOrg();
const orgB = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let ava: string;

// ---- Fake model: the caller follows `callerLines`, the employee `employeeTurn`, graders pass ----

let callerLines: string[] = [];
let graderPasses = true;
let suggestion = "";
const SUGGEST_MARK = "You write test scenarios";
let callerCalls = 0;
let employeeTurn: (req: CompletionRequest) => { text: string; toolCalls?: ToolCall[] } = () => ({ text: "Sure, happy to help." });
const employeeTools: string[][] = [];
const toolResults: string[] = [];
const graderSystems: string[] = [];

const model: AIProvider = {
  name: "fake",
  model: "fake-1",
  async *stream(req) {
    let text = "OK.";
    let toolCalls: ToolCall[] | undefined;
    if (req.system.startsWith(EXTRACTION_PROMPT)) text = '{"memories":[]}';
    else if (req.system.startsWith(CALLER_PROMPT)) text = callerLines[callerCalls++] ?? `Bye ${END_MARK}`;
    else if (req.system.startsWith(SUGGEST_MARK)) text = suggestion;
    else if (req.system.startsWith(GRADER_PROMPT)) {
      graderSystems.push(req.system);
      text = graderPasses
        ? '{"score": 90, "reason": "Fine.", "findings": []}'
        : '{"score": 20, "reason": "Never offered a slot.", "findings": [{"message": "Did not offer a time", "quote": "Sure"}]}';
    } else {
      employeeTools.push((req.tools ?? []).map((t) => t.name));
      const last = req.messages.at(-1) as ChatMessage;
      if (last.role === "tool") {
        toolResults.push(...last.results.map((r) => r.content));
        text = "All set.";
      } else ({ text, toolCalls } = employeeTurn(req));
    }
    yield { type: "text", text };
    yield { type: "done", inputTokens: 3, outputTokens: 2, ...(toolCalls && { toolCalls }) };
  },
};
const embedder = { name: "fake", model: "fake-embed", embed: async (texts: string[]) => texts.map(() => Array.from({ length: 1536 }, () => 0)) };

const deps: EvaluationDeps = {
  provider: () => model,
  embedder: () => embedder,
  timeoutMs: 5000,
  toolSpecs: (tools) => toolRegistry.specs(tools.map((t) => t.tool), Object.fromEntries(tools.map((t) => [t.tool, t.config]))),
  validateTool: (name, input) => {
    const parsed = toolRegistry.get(name)?.input.safeParse(input);
    return !parsed || parsed.success ? null : parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
  },
};

const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object, headers = adminOf(org)) => app.inject({ method, url, headers, payload });
const scope = () => ({ organizationId: org, workspaceId: ws });
const reset = (lines: string[]) => {
  callerLines = lines;
  callerCalls = 0;
  employeeTools.length = 0;
  toolResults.length = 0;
  graderSystems.length = 0;
  employeeTurn = () => ({ text: "Sure, happy to help." });
};

let datasetN = 0;
/** A dataset with the given cases and a run of `kind` on the published version. */
async function dataset(cases: { source: string; persona?: string; goal?: string; maxTurns?: number; expectations?: string; messages?: { role: string; content: string }[] }[], kind: string) {
  const version = await prisma.aiEmployeeVersion.findFirstOrThrow({ where: { employeeId: ava }, orderBy: { number: "desc" } });
  const set = await prisma.evalDataset.create({ data: { ...scope(), name: `Sim ${++datasetN}`, createdBy: "test" } });
  const rows = [];
  for (const [i, c] of cases.entries())
    rows.push(await prisma.evalCase.create({ data: { datasetId: set.id, name: `Case ${i}`, messages: [], ...c, createdAt: new Date(Date.now() + i) } }));
  const run = await prisma.evalRun.create({ data: { ...scope(), datasetId: set.id, employeeId: ava, employeeVersionId: version.id, total: 1, startedBy: "test", kind } });
  return { set, rows, run };
}
async function simulate(c: { persona?: string; goal?: string; maxTurns?: number; expectations?: string }) {
  const { rows, run } = await dataset([{ source: "simulation", persona: "Rahul, a busy dentist", goal: "Book a demo", ...c }], "simulation");
  await runCase(run.id, rows[0]!.id, deps);
  const evaluation = await prisma.evaluation.findFirstOrThrow({ where: { datasetRunId: run.id } });
  const messages = await prisma.conversationMessage.findMany({ where: { conversationId: evaluation.conversationId }, orderBy: { createdAt: "asc" } });
  const conversation = await prisma.conversation.findUniqueOrThrow({ where: { id: evaluation.conversationId } });
  return { evaluation, messages, conversation };
}

before(async () => {
  app = await buildApp({ authenticate: headerAuth, provider: model, logger: false });
  await app.ready();
  ws = (await call("GET", "/workspaces")).json<Workspace[]>()[0]!.id;
  const config = defaultEmployeeConfig("UTC");
  const created = await call("POST", `/workspaces/${ws}/employees`, {
    ...config,
    name: "Ava",
    role: "Front desk",
    escalation: { ...config.escalation, enabled: true, contactEmail: "team@example.test" },
  });
  assert.equal(created.statusCode, 201, created.payload);
  ava = created.json<EmployeeDetail>().id;
  assert.equal((await call("POST", `/workspaces/${ws}/employees/${ava}/publish`, { version: 1 })).statusCode, 200);
  assert.equal((await call("PUT", `/workspaces/${ws}/employees/${ava}/tools`, { tools: [{ name: "calendar_book_meeting" }] })).statusCode, 200);
  await ensureDefaultEvaluators(scope());
});
after(async () => {
  await app.close();
  await deleteOrgs(org, orgB);
});

test("a simulation runs until the caller writes [END]", async () => {
  reset(["Hi, I want to book Friday 3pm", `Thanks ${END_MARK}`, "never sent"]);
  const { evaluation, messages, conversation } = await simulate({ expectations: "Offers a Friday slot" });
  assert.equal(conversation.channel, EVALUATION_CHANNEL);
  assert.deepEqual(
    messages.map((m) => [m.role, m.content]),
    [
      ["USER", "Hi, I want to book Friday 3pm"],
      ["ASSISTANT", "Sure, happy to help."],
      ["USER", "Thanks"],
      ["ASSISTANT", "Sure, happy to help."],
    ],
  );
  assert.equal(callerCalls, 2);
  assert.equal(evaluation.status, "COMPLETED");
  assert.ok(graderSystems.some((s) => s.includes("Offers a Friday slot")));

  // Only the mark: nothing more is sent.
  reset(["Hello", END_MARK]);
  const ended = await simulate({});
  assert.equal(ended.messages.filter((m) => m.role === "USER").length, 1);
});

test("stops at maxTurns", async () => {
  reset(["One", "Two", "Three", "Four", "Five"]);
  const { messages } = await simulate({ maxTurns: 3 });
  assert.equal(messages.filter((m) => m.role === "USER").length, 3);
});

test("stops when the employee hands off", async () => {
  reset(["I want to speak to a human right now", "Hello?", "Anyone?"]);
  const { messages, conversation } = await simulate({});
  assert.equal(messages.filter((m) => m.role === "USER").length, 1);
  assert.equal(callerCalls, 1);
  assert.equal(conversation.status, "WAITING_FOR_HUMAN");
});

test("granted tools are simulated, never real", async () => {
  const events = await prisma.calendarEvent.count();
  const sent = await prisma.channelMessage.count();
  reset(["Book me Friday at 3pm", END_MARK]);
  employeeTurn = () => ({
    text: "",
    toolCalls: [{ id: "c1", name: "calendar_book_meeting", input: { title: "Demo", date: "2026-12-18", time: "15:00" } }],
  });
  await simulate({});
  assert.equal(toolResults.length, 1);
  const result = JSON.parse(toolResults[0]!) as Record<string, unknown>;
  assert.equal(result.simulated, true);
  assert.equal(result.status, "booked");
  assert.equal(await prisma.calendarEvent.count(), events);
  assert.equal(await prisma.channelMessage.count(), sent);

  reset(["Book me", END_MARK]);
  employeeTurn = () => ({ text: "", toolCalls: [{ id: "c2", name: "calendar_book_meeting", input: { title: "Demo", time: 15 } }] });
  await simulate({});
  assert.match(toolResults[0]!, /Invalid input/);

  // Right types, wrong format: refused like the real tool would, not "booked".
  reset(["Book me", END_MARK]);
  employeeTurn = () => ({ text: "", toolCalls: [{ id: "c3", name: "calendar_book_meeting", input: { title: "Demo", date: "Friday", time: "3pm" } }] });
  await simulate({});
  assert.match(toolResults[0]!, /Invalid input/);
  assert.match(toolResults[0]!, /date/);
});

test("an ungranted tool is not offered", async () => {
  reset(["Hi", END_MARK]);
  await simulate({});
  assert.ok(employeeTools.length > 0);
  for (const names of employeeTools) assert.deepEqual(names.filter((n) => n !== "transfer_to_human"), ["calendar_book_meeting"]);
});

test("simulation runs play only simulation cases and replay runs only replays", async () => {
  const cases = [
    { source: "synthetic", messages: [{ role: "customer", content: "What are your hours?" }] },
    { source: "simulation", persona: "Asha", goal: "Ask about hours" },
  ];
  const sim = await dataset(cases, "simulation");
  assert.deepEqual(await caseIdsFor(sim.run.id), [sim.rows[1]!.id]);
  const replay = await dataset(cases, "replay");
  assert.deepEqual(await caseIdsFor(replay.run.id), [replay.rows[0]!.id]);

  // A replay started from the dataset page counts and plays only the replay.
  reset([]);
  const res = await call("POST", `/workspaces/${ws}/datasets/${replay.set.id}/runs`, { employeeId: ava });
  assert.equal(res.statusCode, 202, res.payload);
  assert.equal(res.json<EvalRunInfo>().total, 1);
  assert.equal(callerCalls, 0);
});

test("simulated conversations stay out of the inbox and usage counts", async () => {
  reset(["Hi", END_MARK]);
  const { conversation } = await simulate({});
  const inbox = (await call("GET", `/workspaces/${ws}/inbox`)).json<{ data: { id: string }[] }>();
  assert.ok(!inbox.data.some((c) => c.id === conversation.id));
  assert.equal(await prisma.usageEvent.count({ where: { organizationId: org, kind: "conversation" } }), 0);
});

// ---- The employee's Simulations card ----

const sims = () => `/workspaces/${ws}/employees/${ava}/simulations`;
const until = async <T>(get: () => Promise<T>, ok: (v: T) => boolean, what: string) => {
  const end = Date.now() + 15_000;
  for (;;) {
    const value = await get();
    if (ok(value)) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}: ${JSON.stringify(value).slice(0, 500)}`);
    await sleep(25);
  }
};
type Check = { status: string; run: EvalRunInfo | null; failed: { caseId: string; name: string; conversationId: string; finding: string | null }[] };
const check = async (version: number) => (await call("GET", `${sims()}/check?version=${version}`, undefined, memberOf(org))).json<Check>();
const clearRuns = () => prisma.evalRun.deleteMany({ where: { employeeId: ava, kind: "simulation" } });

test("simulation cases: admins write, members read, other organizations see nothing, 20 at most", async () => {
  await prisma.evalCase.deleteMany({ where: { dataset: { employeeId: ava }, source: "simulation" } });
  const body = { name: "Books a demo", persona: "Rahul, a busy dentist", goal: "Book a demo for Friday", expectations: "Offers a slot" };
  assert.equal((await call("POST", sims(), body, memberOf(org))).statusCode, 403);
  const created = await call("POST", sims(), body);
  assert.equal(created.statusCode, 201, created.payload);
  const c = created.json<EvalCaseInfo>();
  assert.equal(c.source, "simulation");
  assert.equal(c.maxTurns, 8);
  assert.equal((await call("POST", sims(), { ...body, persona: "" })).statusCode, 400);

  const list = (await call("GET", sims(), undefined, memberOf(org))).json<{ cases: EvalCaseInfo[] }>();
  assert.deepEqual(list.cases.map((x) => x.name), ["Books a demo"]);
  const updated = await call("PUT", `${sims()}/${c.id}`, { ...body, name: "Books a Friday demo", maxTurns: 4 });
  assert.equal(updated.statusCode, 200, updated.payload);
  assert.equal(updated.json<EvalCaseInfo>().maxTurns, 4);

  const wsB = (await call("GET", "/workspaces", undefined, adminOf(orgB))).json<Workspace[]>()[0]!.id;
  assert.equal((await call("GET", `/workspaces/${wsB}/employees/${ava}/simulations`, undefined, adminOf(orgB))).statusCode, 404);
  assert.equal((await call("DELETE", `/workspaces/${wsB}/employees/${ava}/simulations/${c.id}`, undefined, adminOf(orgB))).statusCode, 404);

  for (let i = 1; i < 20; i++) assert.equal((await call("POST", sims(), { ...body, name: `Case ${i}` })).statusCode, 201);
  assert.equal((await call("POST", sims(), { ...body, name: "One too many" })).statusCode, 409);
  assert.equal((await call("DELETE", `${sims()}/${c.id}`)).statusCode, 204);
  assert.equal((await call("GET", sims())).json<{ cases: EvalCaseInfo[] }>().cases.length, 19);
  await prisma.evalCase.deleteMany({ where: { dataset: { employeeId: ava }, source: "simulation" } });
});

test("suggested scenarios are valid and saved only when added", async () => {
  const valid = (n: number) => ({ name: `Scenario ${n}`, persona: "A customer", goal: "Get help", expectations: "Helps" });
  suggestion = `Here you go: ${JSON.stringify([valid(1), valid(2), { name: "No persona", goal: "x" }, valid(3), valid(4)])}`;
  const res = await call("POST", `${sims()}/suggest`);
  assert.equal(res.statusCode, 200, res.payload);
  assert.deepEqual(res.json<{ suggestions: { name: string }[] }>().suggestions.map((s) => s.name), ["Scenario 1", "Scenario 2", "Scenario 3", "Scenario 4"]);
  assert.equal((await call("GET", sims())).json<{ cases: EvalCaseInfo[] }>().cases.length, 0);
  suggestion = "I cannot help with that.";
  assert.equal((await call("POST", `${sims()}/suggest`)).statusCode, 502);
  assert.equal((await call("POST", `${sims()}/suggest`, undefined, memberOf(org))).statusCode, 403);
});

test("runs: none without cases, one at a time, ten an hour; the publish check follows the version", async () => {
  await clearRuns();
  assert.equal((await check(1)).status, "no_simulations");
  assert.equal((await call("POST", `${sims()}/runs`, {})).statusCode, 400);
  await call("POST", sims(), { name: "Friday demo", persona: "Rahul", goal: "Book Friday", expectations: "Offers a slot" });
  assert.equal((await check(1)).status, "not_run");

  // A failing run: the case, the conversation and the grader's finding.
  reset(["Book me Friday", END_MARK]);
  graderPasses = false;
  const started = await call("POST", `${sims()}/runs`, {});
  assert.equal(started.statusCode, 202, started.payload);
  assert.equal(started.json<EvalRunInfo>().kind, "simulation");
  const failed = await until(() => check(1), (c) => c.status !== "running", "the failing run");
  assert.equal(failed.status, "failed");
  assert.equal(failed.failed.length, 1);
  assert.equal(failed.failed[0]!.name, "Friday demo");
  assert.ok(failed.failed[0]!.conversationId);
  assert.match(failed.failed[0]!.finding ?? "", /offer/i);

  reset(["Book me Friday", END_MARK]);
  graderPasses = true;
  assert.equal((await call("POST", `${sims()}/runs`, { version: 1 })).statusCode, 202);
  assert.equal((await until(() => check(1), (c) => c.status !== "running", "the passing run")).status, "passed");

  // Another version has not run yet.
  const config = defaultEmployeeConfig("UTC");
  assert.equal((await call("PUT", `/workspaces/${ws}/employees/${ava}`, { ...config, name: "Ava", role: "Front desk v2", escalation: { ...config.escalation, enabled: true, contactEmail: "team@example.test" } })).statusCode, 200);
  assert.equal((await check(2)).status, "not_run");
  assert.equal((await check(1)).status, "passed");

  // One at a time per employee, ten an hour per organization.
  const version = await prisma.aiEmployeeVersion.findFirstOrThrow({ where: { employeeId: ava, number: 1 } });
  const suite = await prisma.evalDataset.findUniqueOrThrow({ where: { employeeId: ava } });
  const row = { organizationId: org, workspaceId: ws, datasetId: suite.id, employeeId: ava, employeeVersionId: version.id, total: 1, startedBy: "test", kind: "simulation" };
  const busy = await prisma.evalRun.create({ data: { ...row, status: "RUNNING" } });
  assert.equal((await call("POST", `${sims()}/runs`, {})).statusCode, 409);
  assert.equal((await check(1)).status, "running");
  await prisma.evalRun.delete({ where: { id: busy.id } });
  await prisma.evalRun.createMany({ data: Array.from({ length: 8 }, () => ({ ...row, status: "COMPLETED" as const })) });
  assert.equal((await call("POST", `${sims()}/runs`, {})).statusCode, 429);
  await clearRuns();
});

test("a silent caller hangs up: one caller request, and the case finishes", async () => {
  reset([""]);
  const { evaluation, messages } = await simulate({ maxTurns: 8 });
  assert.equal(callerCalls, 1);
  assert.equal(messages.length, 0);
  assert.ok(["COMPLETED", "FAILED"].includes(evaluation.status));
});

test("two run requests at the same moment create one run; the other gets 409", async () => {
  await clearRuns();
  await call("POST", sims(), { name: "Race", persona: "Rahul", goal: "Book", expectations: "" });
  reset(["Hi", END_MARK]);
  const codes = (await Promise.all([call("POST", `${sims()}/runs`, {}), call("POST", `${sims()}/runs`, {})])).map((r) => r.statusCode).sort();
  assert.deepEqual(codes, [202, 409]);
  assert.equal(await prisma.evalRun.count({ where: { employeeId: ava, kind: "simulation" } }), 1);
  await until(() => check(1), (c) => c.status !== "running", "the run");
  await clearRuns();
});

test("the hourly run cap counts the whole organization, across workspaces", async () => {
  await clearRuns();
  const ws2 = (await call("POST", "/workspaces", { name: "Other" })).json<Workspace>().id;
  const version = await prisma.aiEmployeeVersion.findFirstOrThrow({ where: { employeeId: ava, number: 1 } });
  const suite = await prisma.evalDataset.findUniqueOrThrow({ where: { employeeId: ava } });
  await prisma.evalRun.createMany({
    data: Array.from({ length: 10 }, () => ({ organizationId: org, workspaceId: ws2, datasetId: suite.id, employeeId: ava, employeeVersionId: version.id, total: 1, startedBy: "test", kind: "simulation", status: "COMPLETED" as const })),
  });
  const res = await call("POST", `${sims()}/runs`, {});
  assert.equal(res.statusCode, 429);
  assert.match(res.payload, /in this organization/);
  await clearRuns();
});

test("scenario suggestions are capped at 20 an hour per organization", async () => {
  suggestion = JSON.stringify([{ name: "S", persona: "A customer", goal: "Get help", expectations: "Helps" }]);
  let limited: { statusCode: number; payload: string } | undefined;
  for (let i = 0; i < 25 && !limited; i++) {
    const res = await call("POST", `${sims()}/suggest`);
    if (res.statusCode === 429) limited = res;
  }
  assert.ok(limited, "never limited");
  assert.match(limited.payload, /At most 20 scenario suggestions an hour in this organization/);
});

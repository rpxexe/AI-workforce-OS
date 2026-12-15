// Needs the database from .env to be running.
// Phase G1: simulations. An AI caller plays a customer (persona + goal) against an employee version on the
// evaluation channel; granted tools are simulated (validated, never run); the result is graded like a replay.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AIProvider, ChatMessage, CompletionRequest, ToolCall } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import { caseIdsFor, CALLER_PROMPT, END_MARK, ensureDefaultEvaluators, GRADER_PROMPT, runCase, type EvaluationDeps } from "@workforce/evaluation-worker";
import { EXTRACTION_PROMPT } from "@workforce/memory";
import { defaultEmployeeConfig, EVALUATION_CHANNEL, type EmployeeDetail, type EvalRunInfo, type Workspace } from "@workforce/shared";
import { toolRegistry } from "@workforce/tools";
import { buildApp } from "./app.ts";
import { adminOf, deleteOrgs, headerAuth, newOrg } from "./testing.ts";

const org = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let ava: string;

// ---- Fake model: the caller follows `callerLines`, the employee `employeeTurn`, graders pass ----

let callerLines: string[] = [];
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
    else if (req.system.startsWith(CALLER_PROMPT)) text = callerLines[callerCalls++] ?? "Something else?";
    else if (req.system.startsWith(GRADER_PROMPT)) {
      graderSystems.push(req.system);
      text = '{"score": 90, "reason": "Fine.", "findings": []}';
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
};

const call = (method: "GET" | "POST" | "PUT", url: string, payload?: object) => app.inject({ method, url, headers: adminOf(org), payload });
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
  await deleteOrgs(org);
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

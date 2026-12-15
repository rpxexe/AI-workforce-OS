// Avo, the in-app assistant. Needs the database (pnpm infra:up && pnpm db:migrate).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AIProvider, CompletionRequest, ProviderEvent } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import { ensureDefaultEvaluators } from "@workforce/evaluation-worker";
import { defaultEmployeeConfig, type AssistantReply, type Workspace } from "@workforce/shared";
import { buildApp } from "./app.ts";
import { ASSISTANT_TOOLS } from "./assistant.ts";
import { adminOf, deleteOrgs, headerAuth, memberOf, newOrg } from "./testing.ts";

/** Each model turn takes the next scripted answer; every request is kept. */
let script: ProviderEvent[][] = [];
const requests: CompletionRequest[] = [];
const fake: AIProvider = {
  name: "fake",
  model: "fake-1",
  async *stream(request) {
    requests.push({ ...request, messages: [...request.messages] });
    yield* script.shift() ?? [{ type: "text", text: "Done." }, { type: "done", inputTokens: 1, outputTokens: 1 }];
  },
};
const callTool = (name: string, input: object = {}): ProviderEvent[] => [{ type: "done", inputTokens: 1, outputTokens: 1, toolCalls: [{ id: "c1", name, input }] }];
const say = (text: string): ProviderEvent[] => [{ type: "text", text }, { type: "done", inputTokens: 1, outputTokens: 1 }];
/** The tool results the model was sent on its last turn. */
const lastResults = () => {
  const last = requests.at(-1)!.messages.at(-1)!;
  assert.equal(last.role, "tool");
  return last.results;
};

const orgA = newOrg();
const orgB = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let wsA: string;
let wsB: string;
let theirEmployee: string;
let mine: string;
const ask = (ws: string, headers: Record<string, string>, question = "How many employees do I have?") =>
  app.inject({ method: "POST", url: `/workspaces/${ws}/assistant`, headers, payload: { messages: [{ role: "user", content: question }], page: "/dashboard" } });

before(async () => {
  app = await buildApp({ authenticate: headerAuth, provider: fake, logger: false });
  const first = async (org: string) => (await app.inject({ method: "GET", url: "/workspaces", headers: adminOf(org) })).json<Workspace[]>()[0]!.id;
  wsA = await first(orgA);
  wsB = await first(orgB);
  const create = (ws: string, org: string, name: string) =>
    app.inject({ method: "POST", url: `/workspaces/${ws}/employees`, headers: adminOf(org), payload: { ...defaultEmployeeConfig(), name, role: "Support" } });
  mine = (await create(wsA, orgA, "Mine")).json<{ id: string }>().id;
  theirEmployee = (await create(wsB, orgB, "Theirs")).json<{ id: string }>().id;
});
after(async () => {
  await deleteOrgs(orgA, orgB);
  await app.close();
});

test("Avo reads the asker's own workspace through a tool and answers", async () => {
  script = [callTool("list_employees"), say("You have one employee, Mine.")];
  const res = await ask(wsA, memberOf(orgA));
  assert.equal(res.statusCode, 200);
  assert.equal(res.json<{ reply: string }>().reply, "You have one employee, Mine.");
  const [result] = lastResults();
  assert.equal(result!.isError, false);
  assert.match(result!.content, /Mine/);
  assert.doesNotMatch(result!.content, /Theirs/);
  assert.match(requests.at(-1)!.system, /only answer questions about this app/i);
  assert.match(requests.at(-1)!.system, /\/dashboard/);
});

test("another organization's employee id reads nothing", async () => {
  script = [callTool("get_employee", { id: theirEmployee }), say("Not found.")];
  assert.equal((await ask(wsA, memberOf(orgA))).statusCode, 200);
  const [result] = lastResults();
  assert.equal(result!.isError, true);
  assert.doesNotMatch(result!.content, /Theirs/);
});

test("a path-like id is refused before any request", async () => {
  script = [callTool("get_employee", { id: "../../billing" }), say("Sorry.")];
  await ask(wsA, memberOf(orgA));
  assert.deepEqual(lastResults().map((r) => r.content), ["Invalid input"]);
});

test("another organization's workspace is a 404, and a bad body a 400", async () => {
  assert.equal((await ask(wsB, memberOf(orgA))).statusCode, 404);
  const bad = await app.inject({ method: "POST", url: `/workspaces/${wsA}/assistant`, headers: memberOf(orgA), payload: { messages: [] } });
  assert.equal(bad.statusCode, 400);
});

test("every tool's route answers for an admin", async () => {
  for (const tool of ASSISTANT_TOOLS.filter((t) => !("required" in t.inputSchema))) {
    const res = await app.inject({ method: "GET", url: tool.path(wsA, {}), headers: adminOf(orgA) });
    assert.ok(res.statusCode < 400, `${tool.name}: ${res.statusCode} ${res.payload.slice(0, 200)}`);
  }
});

test("open_page sends the dashboard to a page of the app", async () => {
  script = [callTool("open_page", { path: "/billing" }), say("Here is Billing.")];
  const res = await ask(wsA, memberOf(orgA), "Go to billing");
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { reply: "Here is Billing.", navigate: "/billing", proposal: null });
});

test("open_page refuses anything that is not a page of the app", async () => {
  script = [callTool("open_page", { path: "https://evil.example" }), say("I can't open that.")];
  const res = await ask(wsA, memberOf(orgA), "Open evil.example");
  assert.equal(res.json<{ navigate: string | null }>().navigate, null);
  assert.deepEqual(lastResults().map((r) => r.isError), [true]);
});

// ---- Ask Avo in the editor ----

const DRAFT = { ...defaultEmployeeConfig(), name: "Mine", role: "Support", systemInstructions: "Always quote the Gold plan price." };
const askAbout = (employee: object, question = "Make it friendlier", ws = wsA, headers = adminOf(orgA)) =>
  app.inject({ method: "POST", url: `/workspaces/${ws}/assistant`, headers, payload: { messages: [{ role: "user", content: question }], employee } });

test("Avo sees the draft and recent failures", async () => {
  const scope = { organizationId: orgA, workspaceId: wsA };
  await ensureDefaultEvaluators(scope);
  const evaluator = await prisma.evaluator.findFirstOrThrow({ where: scope, include: { versions: { take: 1 } } });
  const conversation = await prisma.conversation.create({ data: { ...scope, employeeId: mine, channel: "test", title: "Pricing", createdBy: "test" } });
  const evaluation = await prisma.evaluation.create({
    data: { ...scope, conversationId: conversation.id, employeeId: mine, trigger: "manual", status: "COMPLETED", passed: false, messageCount: 2, lastMessageAt: new Date(), requestedBy: "test" },
  });
  await prisma.evaluationResult.create({
    data: {
      evaluationId: evaluation.id,
      evaluatorId: evaluator.id,
      evaluatorVersionId: evaluator.versions[0]!.id,
      dimension: "tone",
      kind: "llm",
      status: "scored",
      score: 20,
      passed: false,
      reason: "Cold.",
      details: { findings: [{ message: "No greeting", quote: "Price is 499." }] },
    },
  });
  script = [say("Here is an idea.")];
  const res = await askAbout({ id: mine, draft: DRAFT });
  assert.equal(res.statusCode, 200, res.payload);
  const system = requests.at(-1)!.system;
  assert.match(system, /Always quote the Gold plan price/);
  assert.match(system, /Price is 499/);
  assert.ok(requests.at(-1)!.tools?.some((t) => t.name === "propose_changes"));
});

test("a valid proposal is returned", async () => {
  script = [callTool("propose_changes", { changes: [{ field: "systemInstructions", value: "Greet warmly. Always quote the Gold plan price." }], reason: "Adds a greeting." }), say("I suggest a greeting.")];
  const res = await askAbout({ id: mine, draft: DRAFT });
  const reply = res.json<AssistantReply>();
  assert.equal(reply.proposal?.changes[0]?.field, "systemInstructions");
  assert.equal(reply.proposal?.reason, "Adds a greeting.");
});

test("a draft in the middle of an edit (blank goal, no name) still reaches Avo", async () => {
  script = [callTool("propose_changes", { changes: [{ field: "goals", value: ["Book demos"] }], reason: "Fills the goal." }), say("Done.")];
  const res = await askAbout({ id: mine, draft: { ...DRAFT, name: "", goals: [""] } });
  assert.equal(res.statusCode, 200, res.payload);
  assert.deepEqual(res.json<AssistantReply>().proposal?.changes[0]?.value, ["Book demos"]);
  // A proposed value must itself be valid.
  script = [callTool("propose_changes", { changes: [{ field: "goals", value: [""] }], reason: "x" }), say("Sorry.")];
  assert.equal((await askAbout({ id: mine, draft: DRAFT })).json<AssistantReply>().proposal, null);
});

test("a disallowed field is refused", async () => {
  script = [callTool("propose_changes", { changes: [{ field: "escalation", value: "off" }], reason: "x" }), say("Sorry.")];
  const res = await askAbout({ id: mine, draft: DRAFT });
  assert.equal(res.json<AssistantReply>().proposal, null);
  assert.equal(lastResults()[0]!.isError, true);
});

test("another organization's employee is 404 in the editor context", async () => {
  script = [say("x")];
  assert.equal((await askAbout({ id: theirEmployee, draft: DRAFT })).statusCode, 404);
});

test("without employee context there is no propose_changes tool", async () => {
  script = [say("Hi.")];
  const res = await ask(wsA, memberOf(orgA), "Hello");
  assert.equal(res.json<AssistantReply>().proposal, null);
  assert.ok(!requests.at(-1)!.tools?.some((t) => t.name === "propose_changes"));
});

test("the question limit answers before any editor lookup", async () => {
  const headers = { ...adminOf(orgA), "x-test-user": "user_limit" };
  for (let i = 0; i < 60; i++) assert.equal((await ask(wsA, headers)).statusCode, 200);
  // An employee of another organization: would be 404 if looked up first.
  assert.equal((await askAbout({ id: theirEmployee, draft: DRAFT }, "Hi", wsA, headers)).statusCode, 429);
});

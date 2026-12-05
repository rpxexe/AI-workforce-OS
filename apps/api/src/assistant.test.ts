// Avo, the in-app assistant. Needs the database (pnpm infra:up && pnpm db:migrate).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AIProvider, CompletionRequest, ProviderEvent } from "@workforce/ai-provider";
import { defaultEmployeeConfig, type Workspace } from "@workforce/shared";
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
const ask = (ws: string, headers: Record<string, string>, question = "How many employees do I have?") =>
  app.inject({ method: "POST", url: `/workspaces/${ws}/assistant`, headers, payload: { messages: [{ role: "user", content: question }], page: "/dashboard" } });

before(async () => {
  app = await buildApp({ authenticate: headerAuth, provider: fake, logger: false });
  const first = async (org: string) => (await app.inject({ method: "GET", url: "/workspaces", headers: adminOf(org) })).json<Workspace[]>()[0]!.id;
  wsA = await first(orgA);
  wsB = await first(orgB);
  const create = (ws: string, org: string, name: string) =>
    app.inject({ method: "POST", url: `/workspaces/${ws}/employees`, headers: adminOf(org), payload: { ...defaultEmployeeConfig(), name, role: "Support" } });
  await create(wsA, orgA, "Mine");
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
  assert.deepEqual(res.json(), { reply: "Here is Billing.", navigate: "/billing" });
});

test("open_page refuses anything that is not a page of the app", async () => {
  script = [callTool("open_page", { path: "https://evil.example" }), say("I can't open that.")];
  const res = await ask(wsA, memberOf(orgA), "Open evil.example");
  assert.equal(res.json<{ navigate: string | null }>().navigate, null);
  assert.deepEqual(lastResults().map((r) => r.isError), [true]);
});

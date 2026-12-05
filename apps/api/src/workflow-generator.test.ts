// The describe-the-workflow generator: checks the model's draft against the workspace. No database needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { generateWorkflow, validateWorkflowDraft, workflowProgress } from "@workforce/agent-runtime";
import type { AIProvider } from "@workforce/ai-provider";
import { validateWorkflow, type WorkflowGenerateEvent } from "@workforce/shared";

const catalog = { employees: [{ id: "emp1", name: "Riya", role: "Receptionist" }] };

test("validateWorkflowDraft keeps a sound graph, drops made-up ids and addresses, and lays nodes out by step", () => {
  const draft = validateWorkflowDraft(
    {
      name: "Lead follow-up",
      nodes: [
        { id: "start", type: "trigger", name: "New lead", config: { kind: "webhook" } },
        { id: "call", type: "voice_call", name: "Call", config: { employeeId: "emp1", to: "{{trigger.phone}}" } },
        { id: "hot", type: "condition", name: "Interested?", config: { mode: "ai", question: "Interested?" } },
        { id: "mail", type: "message", name: "Email", config: { employeeId: "made_up", to: "boss@made.up", subject: "Hi", body: "Hello" } },
        { id: "notify", type: "webhook", name: "Notify", config: { url: "https://hooks.clinic.in/x" } },
        { id: "Bad Id", type: "end", name: "x", config: {} },
        { id: "done", type: "end", name: "", config: {} },
        { id: "odd", type: "teleport", config: {} },
      ],
      edges: [
        { source: "start", target: "call" },
        { source: "call", target: "hot" },
        { source: "hot", target: "mail", branch: "yes" },
        { source: "hot", target: "notify", branch: "no" },
        { source: "mail", target: "done" },
        { source: "notify", target: "done" },
        { source: "notify", target: "ghost" },
      ],
    },
    catalog,
    "post to https://hooks.clinic.in/x when they say no",
  );
  const node = (id: string) => draft.definition.nodes.find((n) => n.id === id)!;
  assert.equal(draft.name, "Lead follow-up");
  assert.deepEqual(draft.definition.nodes.map((n) => n.id), ["start", "call", "hot", "mail", "notify", "done"]);
  assert.equal(node("call").config.to, "{{trigger.phone}}");
  assert.equal(node("mail").config.to, "");
  assert.equal(node("mail").config.employeeId, "");
  assert.equal(node("notify").config.url, "https://hooks.clinic.in/x");
  assert.equal(node("done").name, "End");
  assert.equal(draft.definition.edges.length, 6);
  assert.deepEqual([node("start").position.y, node("hot").position.y, node("done").position.y], [0, 300, 600]);
  assert.notEqual(node("mail").position.x, node("notify").position.x);
  // Only the email's recipient is left to fill in, and it is asked about.
  assert.deepEqual(validateWorkflow(draft.definition).map((i) => i.nodeId), ["mail"]);
  assert.deepEqual(draft.missing, ['What address or number should the "Email" step use?']);
});

test("validateWorkflowDraft refuses an answer with no usable node", () => {
  assert.throws(() => validateWorkflowDraft({ nodes: [{ id: "x", type: "nope" }] }, catalog, ""), /did not answer with a workflow/);
});

test("generateWorkflow sends the answers, keeps an address from an answer, and never asks a question again", async () => {
  let sent = "";
  const provider: AIProvider = {
    name: "fake",
    model: "fake-1",
    async *stream(req) {
      const first = req.messages[0];
      sent = first && "content" in first ? String(first.content) : "";
      const nodes = [
        { id: "start", type: "trigger", config: { kind: "manual" } },
        { id: "mail", type: "message", name: "Email", config: { to: "desk@clinic.in", subject: "Hi", body: "Hello" } },
        { id: "done", type: "end", config: {} },
      ];
      const edges = [{ source: "start", target: "mail" }, { source: "mail", target: "done" }];
      yield { type: "text", text: JSON.stringify({ name: "Notify", nodes, edges, missing: ["Who gets the EMAIL?", "How long to wait?", "Which city?"] }) };
      yield { type: "done", inputTokens: 1, outputTokens: 1 };
    },
  };
  const draft = await generateWorkflow({
    provider,
    request: { description: "Email the front desk when a lead comes in", answers: [{ question: "Who gets the email?", answer: "desk@clinic.in" }, { question: "Which city?", answer: "" }] },
    catalog,
    timeoutMs: 1000,
  });
  assert.equal(draft.definition.nodes.find((n) => n.id === "mail")?.config.to, "desk@clinic.in");
  assert.deepEqual(draft.missing, ["How long to wait?"]);
  assert.match(sent, /Answers to your questions:\nQ: Who gets the email\?\nA: desk@clinic.in/);
  assert.match(sent, /chose not to answer[^\n]*\n- Which city\?/);
});

test("workflowProgress reports steps in order, the workflow's name (not a node's) and each node once, from an answer in pieces", () => {
  const events: WorkflowGenerateEvent[] = [];
  const progress = workflowProgress((e) => events.push(e));
  const answer = JSON.stringify({
    name: "Lead follow-up",
    nodes: [
      { id: "start", type: "trigger", name: "New lead", config: { kind: "webhook" } },
      { id: "call", type: "voice_call", name: "Call", config: {} },
      { id: "done", type: "end", name: "End", config: {} },
    ],
    edges: [{ source: "start", target: "call" }],
    missing: [],
  });
  for (let i = 0; i < answer.length; i += 5) progress.feed(answer.slice(i, i + 5));
  progress.checking();
  progress.finished();
  assert.deepEqual(
    events.filter((e) => e.type === "step").map((e) => `${e.step}:${e.status}`),
    ["read:active", "read:done", "outline:active", "outline:done", "steps:active", "steps:done", "connections:active", "connections:done", "questions:active", "questions:done", "check:active", "check:done"],
  );
  assert.deepEqual(events.filter((e) => e.type === "thought").map((e) => e.text), ['Named it "Lead follow-up"']);
  assert.deepEqual(events.filter((e) => e.type === "node").map((e) => e.nodeType), ["trigger", "voice_call", "end"]);
});

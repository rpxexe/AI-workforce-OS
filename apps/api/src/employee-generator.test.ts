// The describe-the-employee generator. The first tests need no database; the route tests do (pnpm infra:up && pnpm db:migrate).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { draftProgress, generateEmployee, GeneratorError, validateDraft, type GeneratorCatalog } from "@workforce/agent-runtime";
import type { AIProvider } from "@workforce/ai-provider";
import { prisma } from "@workforce/database";
import { defaultEmployeeConfig, type GeneratedEmployee, type GenerateEvent, type Workspace } from "@workforce/shared";
import { buildApp } from "./app.ts";
import { adminOf, deleteOrgs, headerAuth, memberOf, newOrg } from "./testing.ts";

const catalog: GeneratorCatalog = {
  tools: [
    { name: "calendar_book_meeting", title: "Book meeting", description: "Books a meeting" },
    { name: "run_workflow", title: "Run workflow", description: "Starts a workflow" },
    { name: "send_webhook", title: "Send webhook", description: "Posts to a URL" },
    { name: "send_sms", title: "Send SMS", description: "Texts the customer" },
    { name: "capture_lead", title: "Capture lead", description: "Saves a lead" },
    { name: "http_request", title: "HTTP request", description: "Calls an API" },
  ],
  sources: [{ id: "s1", name: "Price list" }],
  workflows: [{ id: "w1", name: "New lead" }],
};

const answering = (text: string): AIProvider => ({
  name: "fake",
  model: "fake-1",
  async *stream() {
    yield { type: "text", text };
    yield { type: "done", inputTokens: 1, outputTokens: 1 };
  },
});

test("validateDraft keeps a valid draft", () => {
  const draft = validateDraft(
    {
      name: "Riya",
      role: "Receptionist",
      language: "hi",
      tools: [{ name: "calendar_book_meeting", config: { reminderMinutes: 30 } }],
      knowledgeSourceIds: ["s1"],
    },
    catalog,
    "Asia/Kolkata",
  );
  assert.equal(draft.config.name, "Riya");
  assert.equal(draft.config.role, "Receptionist");
  assert.equal(draft.config.language, "hi");
  assert.equal(draft.config.workingHours.timezone, "Asia/Kolkata");
  assert.deepEqual(draft.tools, [{ name: "calendar_book_meeting", config: { reminderMinutes: 30 } }]);
  assert.deepEqual(draft.knowledgeSourceIds, ["s1"]);
});

test("validateDraft drops what the workspace does not have", () => {
  const draft = validateDraft(
    {
      name: "Ava",
      role: "Sales",
      knowledgeSourceIds: ["s1", "other", "s1"],
      tools: [
        { name: "run_workflow", config: { workflowIds: ["w1", "other"] } },
        { name: "made_up", config: {} },
      ],
      channels: ["web_chat", "fax", "web_chat"],
    },
    catalog,
    "UTC",
  );
  assert.deepEqual(draft.knowledgeSourceIds, ["s1"]);
  assert.deepEqual(draft.tools, [{ name: "run_workflow", config: { workflowIds: ["w1"] } }]);
  assert.deepEqual(draft.channels, ["web_chat"]);
});

test("validateDraft never keeps invented URLs or numbers", () => {
  const draft = validateDraft(
    {
      name: "Ava",
      role: "Support",
      tools: [
        { name: "send_webhook", config: { url: "https://x.example.com" } },
        { name: "send_sms", config: { phoneNumberId: "p1" } },
      ],
      escalation: { enabled: true, transferNumber: "+911234567890", contactEmail: "boss@example.com" },
      missing: ["What are your opening hours?"],
    },
    catalog,
    "UTC",
  );
  assert.deepEqual(draft.tools, []);
  assert.equal(draft.config.escalation.transferNumber, "");
  assert.equal(draft.config.escalation.contactEmail, "");
  assert.ok(draft.missing.length >= 1 && draft.missing.length <= 4);
  // The things it had to drop come first.
  assert.ok(draft.missing.some((q) => q.includes("Send webhook")));
});

test("validateDraft falls back per field", () => {
  const draft = validateDraft({ name: "x".repeat(200), language: "klingon", goals: ["ok"] }, catalog, "UTC");
  assert.equal(draft.config.name, "New employee");
  assert.equal(draft.config.role, "Assistant");
  assert.equal(draft.config.language, "en");
  assert.deepEqual(draft.config.goals, ["ok"]);
});

test("validateDraft survives a non-object", () => {
  const draft = validateDraft("nonsense", catalog, "UTC");
  assert.equal(draft.config.name, "New employee");
  assert.deepEqual(draft.tools, []);
});

test("validateDraft keeps its own questions first when the model asked four", () => {
  const draft = validateDraft(
    { name: "Ava", role: "Support", tools: [{ name: "send_webhook", config: { url: "https://made.up.com" } }], missing: ["Q1?", "Q2?", "Q3?", "Q4?"] },
    catalog,
    "UTC",
  );
  assert.equal(draft.missing.length, 4);
  assert.ok(draft.missing[0]?.includes("Send webhook"));
});

test("validateDraft keeps a transfer number the owner wrote with spaces", () => {
  const draft = validateDraft({ name: "Ava", role: "Support", escalation: { transferNumber: "+919876543210" } }, catalog, "UTC", "transfer calls to +91 98765 43210");
  assert.equal(draft.config.escalation.transferNumber, "+919876543210");
});

test("validateDraft drops an invented lead webhook but keeps the tool", () => {
  const draft = validateDraft({ name: "Ava", role: "Sales", tools: [{ name: "capture_lead", config: { webhookUrl: "https://made.up.com/x" } }] }, catalog, "UTC");
  assert.equal(draft.tools.length, 1);
  assert.equal(draft.tools[0]?.name, "capture_lead");
  assert.equal(draft.tools[0]?.config.webhookUrl, undefined);
  assert.ok(Array.isArray(draft.tools[0]?.config.fields));
});

test("validateDraft drops invented API hosts and asks about the tool", () => {
  const draft = validateDraft({ name: "Ava", role: "Ops", tools: [{ name: "http_request", config: { allowedHosts: ["api.made.up.com"] } }] }, catalog, "UTC");
  assert.deepEqual(draft.tools, []);
  assert.ok(draft.missing.some((q) => q.includes("HTTP request")));
});

test("validateDraft keeps hosts the owner named", () => {
  const draft = validateDraft(
    { name: "Ava", role: "Ops", tools: [{ name: "http_request", config: { allowedHosts: ["api.clinic.in", "clinic.in"] } }] },
    catalog,
    "UTC",
    "Look up bookings at https://api.clinic.in/v1/bookings",
  );
  assert.deepEqual(draft.tools, [{ name: "http_request", config: { allowedHosts: ["api.clinic.in"] } }]);
});

test("validateDraft needs the exact address the owner wrote", () => {
  const provided = "post to https://hooks.clinic.in/New and email desk@clinic.in";
  for (const url of ["https://hooks.clinic.in", "https://hooks.clinic.in/new"]) {
    const draft = validateDraft({ name: "A", role: "B", tools: [{ name: "send_webhook", config: { url } }] }, catalog, "UTC", provided);
    assert.deepEqual(draft.tools, [], url);
  }
  const kept = validateDraft({ name: "A", role: "B", tools: [{ name: "send_webhook", config: { url: "https://hooks.clinic.in/New" } }] }, catalog, "UTC", provided);
  assert.equal(kept.tools.length, 1);
  const email = validateDraft({ name: "A", role: "B", escalation: { enabled: true, contactEmail: "k@clinic.in" } }, catalog, "UTC", provided);
  assert.equal(email.config.escalation.contactEmail, "");
  const sameEmail = validateDraft({ name: "A", role: "B", escalation: { enabled: true, contactEmail: "Desk@Clinic.in" } }, catalog, "UTC", provided);
  assert.equal(sameEmail.config.escalation.contactEmail, "Desk@Clinic.in");
});

const request = { description: "A receptionist for my dental clinic", answers: [], timezone: "UTC" };

test("generateEmployee reads JSON wrapped in prose", async () => {
  const draft = await generateEmployee({
    provider: answering('Here you go:\n```json\n{"name":"Ava","role":"Support"}\n```'),
    request,
    catalog,
    timeoutMs: 5000,
  });
  assert.equal(draft.config.name, "Ava");
});

test("generateEmployee reads JSON followed or preceded by other braces", async () => {
  for (const text of ['```json\n{"name":"Ava","role":"Support"}\n```\nWant me to add {more}?', 'Sure {ok}. {"name":"Ava","role":"Support"}']) {
    const draft = await generateEmployee({ provider: answering(text), request, catalog, timeoutMs: 5000 });
    assert.equal(draft.config.name, "Ava", text);
  }
});

test("generateEmployee rejects an answer with no JSON", async () => {
  await assert.rejects(generateEmployee({ provider: answering("sorry"), request, catalog, timeoutMs: 5000 }), GeneratorError);
});

test("validateDraft keeps an address the owner wrote", () => {
  const draft = validateDraft(
    {
      name: "Ava",
      role: "Support",
      tools: [{ name: "send_webhook", config: { url: "https://hooks.clinic.in/new" } }],
      escalation: { enabled: true, contactEmail: "desk@clinic.in" },
    },
    catalog,
    "UTC",
    "post new bookings to https://hooks.clinic.in/new and email desk@clinic.in",
  );
  assert.deepEqual(draft.tools, [{ name: "send_webhook", config: { url: "https://hooks.clinic.in/new" } }]);
  assert.equal(draft.config.escalation.contactEmail, "desk@clinic.in");
  assert.equal(draft.config.escalation.enabled, true);
});

test("generateEmployee never asks a question again: answered or skipped, in any wording; skipped ones reach the model", async () => {
  let sent = "";
  const provider: AIProvider = {
    name: "fake",
    model: "fake-1",
    async *stream(req) {
      const first = req.messages[0];
      sent = first && "content" in first ? String(first.content) : "";
      yield { type: "text", text: JSON.stringify({ name: "Riya", role: "Receptionist", stated: { language: true, escalation: true }, missing: ["what are your HOURS", "Which city is the clinic in?", "Do you offer parking?"] }) };
      yield { type: "done", inputTokens: 1, outputTokens: 1 };
    },
  };
  const draft = await generateEmployee({
    provider,
    request: { ...request, answers: [{ question: "What are your hours?", answer: "9 to 6" }, { question: "Which city is the clinic in?", answer: "" }] },
    catalog,
    timeoutMs: 1000,
  });
  assert.deepEqual(draft.missing, ["Do you offer parking?"]);
  assert.match(sent, /Answers to your questions:\nQ: What are your hours\?\nA: 9 to 6/);
  assert.match(sent, /chose not to answer[^\n]*\n- Which city is the clinic in\?/);
});

test("a first draft asks for the language and handoff only when the description does not say them", async () => {
  const run = (answer: object, answers: { question: string; answer: string }[] = []) =>
    generateEmployee({ provider: answering(JSON.stringify(answer)), request: { ...request, answers }, catalog, timeoutMs: 1000 });
  const unsaid = await run({ name: "Riya", role: "Receptionist", missing: ["Do you offer parking?"] });
  assert.deepEqual(unsaid.missing, ["Which language will your customers speak?", "Should it hand the conversation to a person when it cannot help?", "Do you offer parking?"]);
  const said = await run({ name: "Riya", role: "Receptionist", stated: { language: true, escalation: true }, missing: [] });
  assert.deepEqual(said.missing, []);
  const answered = await run({ name: "Riya", role: "Receptionist" }, [{ question: "Which language will your customers speak?", answer: "Hindi" }]);
  assert.deepEqual(answered.missing, ["Should it hand the conversation to a person when it cannot help?"]);
});

test("effort: lite asks nothing and says so to the model; thorough asks for detail", async () => {
  let system = "";
  const provider: AIProvider = {
    name: "fake",
    model: "fake-1",
    async *stream(req) {
      system = req.system ?? "";
      yield { type: "text", text: JSON.stringify({ name: "Riya", role: "Receptionist", missing: ["Do you offer parking?"] }) };
      yield { type: "done", inputTokens: 1, outputTokens: 1 };
    },
  };
  const lite = await generateEmployee({ provider, request: { ...request, effort: "lite" }, catalog, timeoutMs: 1000 });
  assert.deepEqual(lite.missing, []);
  assert.match(system, /Effort: lite/);
  const thorough = await generateEmployee({ provider, request: { ...request, effort: "thorough" }, catalog, timeoutMs: 1000 });
  assert.ok(thorough.missing.includes("Do you offer parking?"));
  assert.match(system, /Effort: thorough/);
  await generateEmployee({ provider, request, catalog, timeoutMs: 1000 });
  assert.doesNotMatch(system, /Effort:/);
});

test("an update changes only the fields the model gave: the admin's edits stay, the merge is checked, progress has the short steps", async () => {
  let system = "";
  const provider: AIProvider = {
    name: "fake",
    model: "fake-1",
    async *stream(req) {
      system = req.system ?? "";
      yield { type: "text", text: JSON.stringify({ escalation: { enabled: true, contactEmail: "desk@clinic.in", handoffMessage: "One moment." }, missing: [] }) };
      yield { type: "done", inputTokens: 1, outputTokens: 1 };
    },
  };
  const config = { ...defaultEmployeeConfig("UTC"), name: "Riya", role: "Receptionist", systemInstructions: "My own edited instructions." };
  const events: GenerateEvent[] = [];
  const draft = await generateEmployee({
    provider,
    request: {
      ...request,
      answers: [{ question: "Which email gets handoff alerts?", answer: "desk@clinic.in" }],
      base: { config, tools: [{ name: "calendar_book_meeting", config: {} }], knowledgeSourceIds: ["s1"], channels: [] },
    },
    catalog,
    timeoutMs: 1000,
    onEvent: (e) => events.push(e),
  });
  assert.match(system, /ONLY the fields/);
  assert.deepEqual(draft.changed, ["escalation"]);
  assert.equal(draft.config.systemInstructions, "My own edited instructions.");
  assert.equal(draft.config.escalation.contactEmail, "desk@clinic.in");
  assert.deepEqual(draft.tools.map((t) => t.name), ["calendar_book_meeting"]);
  assert.deepEqual(draft.knowledgeSourceIds, ["s1"]);
  assert.deepEqual(
    events.filter((e) => e.type === "step").map((e) => `${e.step}:${e.status}`),
    ["answers:active", "answers:done", "changes:active", "changes:done", "check:active", "check:done"],
  );
  assert.deepEqual(events.filter((e) => e.type === "thought").map((e) => e.text), ["Changing the handoff settings"]);
});

test("draftProgress reports steps in order and each decision once, from an answer arriving in pieces, in any key order", () => {
  const events: GenerateEvent[] = [];
  const progress = draftProgress(catalog, (e) => events.push(e));
  const answer = JSON.stringify({
    name: "Riya",
    role: "Receptionist",
    language: "hi-en",
    workingHours: { timezone: "Asia/Kolkata", days: [] },
    tools: [{ name: "calendar_book_meeting", config: {} }, { name: "made_up_tool" }, { name: "calendar_book_meeting" }],
    systemInstructions: "You answer the phone.",
    missing: ["Which number for emergencies?"],
  });
  for (let i = 0; i < answer.length; i += 7) progress.feed(answer.slice(i, i + 7));
  progress.checking();
  progress.finished();
  const steps = events.filter((e) => e.type === "step").map((e) => `${e.step}:${e.status}`);
  assert.deepEqual(steps, [
    "read:active", "read:done", "identity:active",
    "identity:done", "instructions:done", "tools:active", // tools came before the instructions: the skipped step is done
    "tools:done", "questions:active",
    "questions:done", "check:active",
    "check:done",
  ]);
  assert.deepEqual(events.filter((e) => e.type === "thought").map((e) => e.text), ["Riya, Receptionist", "Customers speak Hindi + English (Hinglish)", "Working hours in Asia/Kolkata"]);
  assert.deepEqual(events.filter((e) => e.type === "tool").map((e) => e.name), ["calendar_book_meeting"]);
});

// ---- The route, with the database ----

let modelAnswer = '{"name":"Riya","role":"Receptionist"}';
const fake: AIProvider = {
  name: "fake",
  model: "fake-1",
  async *stream() {
    yield { type: "text", text: modelAnswer };
    yield { type: "done", inputTokens: 1, outputTokens: 1 };
  },
};
const orgA = newOrg();
const orgB = newOrg();
let app: Awaited<ReturnType<typeof buildApp>>;
let wsA: string;
let wsA2: string;
let wsB: string;
const generate = (ws: string, headers: Record<string, string>, payload: object = { description: "A receptionist for my dental clinic" }) =>
  app.inject({ method: "POST", url: `/workspaces/${ws}/employees/generate`, headers, payload });

before(async () => {
  app = await buildApp({ authenticate: headerAuth, provider: fake, logger: false });
  const first = async (org: string) => {
    const [ws] = (await app.inject({ method: "GET", url: "/workspaces", headers: adminOf(org) })).json<Workspace[]>();
    assert.ok(ws);
    return ws.id;
  };
  wsA = await first(orgA);
  wsB = await first(orgB);
  wsA2 = (await app.inject({ method: "POST", url: "/workspaces", headers: adminOf(orgA), payload: { name: "Second" } })).json<Workspace>().id;
});
after(async () => {
  await deleteOrgs(orgA, orgB);
  await app.close();
});

test("generate returns a validated draft and writes nothing", async () => {
  modelAnswer = '{"name":"Riya","role":"Receptionist"}';
  const res = await generate(wsA, adminOf(orgA));
  assert.equal(res.statusCode, 200);
  assert.equal(res.json<GeneratedEmployee>().config.name, "Riya");
  assert.equal(await prisma.aiEmployee.count({ where: { organizationId: orgA } }), 0);
});

test("members cannot generate", async () => {
  assert.equal((await generate(wsA, memberOf(orgA))).statusCode, 403);
});

test("ids from another workspace are dropped", async () => {
  const other = await prisma.knowledgeSource.create({ data: { organizationId: orgB, workspaceId: wsB, name: "Theirs", createdBy: "user_admin" } });
  const mine = await prisma.knowledgeSource.create({ data: { organizationId: orgA, workspaceId: wsA2, name: "Mine", createdBy: "user_admin" } });
  modelAnswer = JSON.stringify({ name: "Ava", role: "Support", knowledgeSourceIds: [other.id, mine.id] });
  const res = await generate(wsA2, adminOf(orgA));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json<GeneratedEmployee>().knowledgeSourceIds, [mine.id]);
});

test("bad model answer is 502", async () => {
  modelAnswer = "sorry";
  assert.equal((await generate(wsB, adminOf(orgB))).statusCode, 502);
});

test("short description is 400", async () => {
  assert.equal((await generate(wsB, adminOf(orgB), { description: "hi" })).statusCode, 400);
});

test("rate limited per workspace", async () => {
  modelAnswer = '{"name":"Riya","role":"Receptionist"}';
  // A fresh workspace, so the count does not depend on the other tests.
  const ws = (await app.inject({ method: "POST", url: "/workspaces", headers: adminOf(orgA), payload: { name: "Limits" } })).json<Workspace>().id;
  for (let i = 0; i < 10; i++) assert.equal((await generate(ws, adminOf(orgA))).statusCode, 200);
  assert.equal((await generate(ws, adminOf(orgA))).statusCode, 429);
  assert.equal((await generate(wsA2, adminOf(orgA))).statusCode, 200);
});

test("the streaming route sends progress then the validated draft; a bad answer ends with an error event", async () => {
  const stream = (ws: string) => app.inject({ method: "POST", url: `/workspaces/${ws}/employees/generate/stream`, headers: adminOf(orgA), payload: { description: "A receptionist for my dental clinic" } });
  const eventsOf = (body: string) => body.split("\n\n").filter((f) => f.startsWith("data: ")).map((f) => JSON.parse(f.slice(6)) as GenerateEvent);
  modelAnswer = JSON.stringify({ name: "Riya", role: "Receptionist", tools: [{ name: "calendar_book_meeting", config: {} }] });
  const res = await stream(wsA2);
  assert.equal(res.statusCode, 200);
  assert.match(String(res.headers["content-type"]), /text\/event-stream/);
  const events = eventsOf(res.payload);
  assert.deepEqual(events[0], { type: "step", step: "read", status: "active" });
  assert.ok(events.some((e) => e.type === "tool" && e.name === "calendar_book_meeting"));
  const last = events.at(-1);
  assert.equal(last?.type, "done");
  assert.equal(last?.type === "done" && last.draft.config.name, "Riya");
  modelAnswer = "sorry";
  const failed = eventsOf((await stream(wsA2)).payload).at(-1);
  assert.equal(failed?.type, "error");
  // Outside production the stack comes along, for the dashboard's stack trace.
  assert.match(failed?.type === "error" ? (failed.stack ?? "") : "", /did not answer with a draft[\s\S]*generator\.ts/);
  assert.equal((await app.inject({ method: "POST", url: `/workspaces/${wsA2}/employees/generate/stream`, headers: memberOf(orgA), payload: { description: "A receptionist for my dental clinic" } })).statusCode, 403);
});

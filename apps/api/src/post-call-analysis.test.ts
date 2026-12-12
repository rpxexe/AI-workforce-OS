// Phase B: the post-call analysis is validated in code, and destinations get what their filters and settings say. No database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { analysisRequest, analyzeCall, parseAnalysis } from "@workforce/agent-runtime";
import type { AIProvider } from "@workforce/ai-provider";
import { callVariableSchema, destinationConfigSchema, postCallOverrideSchema, type CallVariable, type DestinationFilters, type PublicCall } from "@workforce/shared";
import { crmRecordFor, matches, reportText, shaped, sheetRow } from "./post-call.ts";

const vars: CallVariable[] = [
  { key: "budget", type: "number", description: "Monthly budget in rupees", options: [] },
  { key: "visit_date", type: "date", description: "", options: [] },
  { key: "has_loan", type: "boolean", description: "", options: [] },
  { key: "plan", type: "choice", description: "", options: ["Basic", "Premium"] },
  { key: "name", type: "text", description: "", options: [] },
];

test("parseAnalysis: every variable typed or null, statuses checked, unknown keys dropped", () => {
  const a = parseAnalysis(
    'Here it is: ```json {"summary":"  Wants Premium.  ","sentiment":"POSITIVE","sentimentTrend":"improving","leadStatus":"interested",' +
      '"variables":{"budget":"5,00,000","visit_date":"2026-12-20","has_loan":"no","plan":"premium","name":"Lata","extra":"x"}} ```',
    vars,
  );
  assert.deepEqual(a, {
    summary: "Wants Premium.",
    sentiment: "positive",
    sentimentTrend: "improving",
    leadStatus: "interested",
    variables: { budget: 500000, visit_date: "2026-12-20", has_loan: false, plan: "Premium", name: "Lata" },
  });

  const bad = parseAnalysis(
    '{"summary":7,"sentiment":"happy","sentimentTrend":"up","leadStatus":"hot","variables":{"budget":"lots","visit_date":"2026-02-30","has_loan":"maybe","plan":"Gold","name":{"first":"x"}}}',
    vars,
  );
  assert.deepEqual(bad, {
    summary: null,
    sentiment: null,
    sentimentTrend: null,
    leadStatus: null,
    variables: { budget: null, visit_date: null, has_loan: null, plan: null, name: null },
  });

  // Not JSON at all: nothing kept, every declared variable still present.
  assert.deepEqual(parseAnalysis("Sorry, I cannot help.", vars).variables, { budget: null, visit_date: null, has_loan: null, plan: null, name: null });
});

test("analyzeCall: no caller speech means no model call; otherwise the transcript and variables reach the model", async () => {
  let asked: { system?: string; messages: { content: string }[] } | null = null;
  const provider = {
    name: "fake",
    async *stream(req: { system?: string; messages: { content: string }[] }) {
      asked = req;
      yield { type: "text", text: '{"summary":"S","sentiment":"neutral","sentimentTrend":"steady","leadStatus":"callback","variables":{"budget":100}}' };
    },
  } as unknown as AIProvider;

  const silent = await analyzeCall(provider, [{ speaker: "EMPLOYEE", text: "Hello? Anyone there?" }], vars, "en", 1000);
  assert.equal(silent.leadStatus, "no_conversation");
  assert.equal(asked, null);

  const done = await analyzeCall(provider, [{ speaker: "CUSTOMER", text: "Call me tomorrow." }], vars, "hi", 1000);
  assert.equal(done.leadStatus, "callback");
  assert.equal(done.variables.budget, 100);
  assert.match(asked!.system!, /budget \(number\): Monthly budget in rupees/);
  assert.match(asked!.system!, /plan \(one of: Basic, Premium\)/);
  assert.match(asked!.system!, /Write the summary in Hindi/);
  assert.match(asked!.messages[0]!.content, /Caller: Call me tomorrow\./);
});

test("analysisRequest: a long transcript keeps its start and its end", () => {
  const lines = Array.from({ length: 3000 }, (_, i) => ({ speaker: "CUSTOMER", text: `line ${i} ${"x".repeat(20)}` }));
  const content = analysisRequest(lines, [], "en").messages[0]!.content;
  assert.ok(content.length < 41_000);
  assert.match(content, /line 0 /);
  assert.match(content, /line 2999 /);
  assert.match(content, /\[…\]/);
});

test("variables and destinations are validated where they come in", () => {
  assert.equal(callVariableSchema.safeParse({ key: "Budget", type: "number" }).success, false);
  assert.equal(callVariableSchema.safeParse({ key: "plan", type: "choice", options: ["One"] }).success, false);
  assert.equal(postCallOverrideSchema.safeParse({ variables: [{ key: "a", type: "text" }, { key: "a", type: "number" }] }).success, false);
  assert.equal(destinationConfigSchema.safeParse({ type: "slack", url: "https://example.com/hook" }).success, false);
  assert.equal(destinationConfigSchema.safeParse({ type: "slack", url: "https://hooks.slack.com/services/T/B/x" }).success, true);
  assert.equal(destinationConfigSchema.safeParse({ type: "webhook", url: "http://example.com" }).success, false);
  assert.equal(destinationConfigSchema.safeParse({ type: "email", to: [] }).success, false);
  assert.equal(destinationConfigSchema.safeParse({ type: "sms", phoneNumberId: "n1", to: ["98765"] }).success, false);
});

const call: PublicCall = {
  id: "call_1",
  employeeId: "emp_1",
  conversationId: null,
  direction: "inbound",
  status: "completed",
  from: "+919800000001",
  to: "+14155550100",
  durationSec: 125,
  createdAt: "2026-12-12T10:00:00.000Z",
  endedAt: "2026-12-12T10:02:05.000Z",
  mode: "ai",
  metadata: { leadId: "L-7" },
  recordingUrl: "https://api.example.com/voice/recordings/call_1",
  transcript: [{ speaker: "customer", text: "I want Premium.", offsetMs: 900 }],
  summary: "Wants Premium, budget 50000.",
  leadStatus: "interested",
  sentiment: "positive",
  sentimentTrend: "improving",
  variables: { budget: 50000, name: "Lata Rao", email: "Lata@X.in", plan: null },
};

test("filters: outcome, direction and lead status; empty lists mean every one", () => {
  const all: DestinationFilters = { outcomes: [], sendFor: "all", leadStatuses: [] };
  assert.equal(matches(all, call), true);
  assert.equal(matches({ ...all, outcomes: ["no_answer"] }, call), false);
  assert.equal(matches({ ...all, sendFor: "outbound" }, call), false);
  assert.equal(matches({ ...all, leadStatuses: ["interested", "callback"] }, call), true);
  assert.equal(matches({ ...all, leadStatuses: ["interested"] }, { ...call, leadStatus: null }), false);
});

test("what each destination gets: included parts only, a readable report, a flat sheet row, a CRM contact", () => {
  const lean = shaped(call, { summary: true, transcript: false, variables: false, recording: false });
  assert.equal(lean.summary, call.summary);
  assert.deepEqual(lean.transcript, []);
  assert.equal(lean.variables, null);
  assert.equal(lean.recordingUrl, null);

  const text = reportText(call, "Ava");
  assert.match(text, /^Call from \+919800000001 \(Ava, completed, 2m 5s\)/);
  assert.match(text, /Lead: Interested · Mood: positive \(improving\)/);
  assert.match(text, /budget: 50000/);
  assert.doesNotMatch(text, /plan:/); // null values are left out

  const row = sheetRow(call) as Record<string, unknown>;
  assert.equal(row.leadStatus, "interested");
  assert.equal(row.budget, 50000);
  assert.equal(row.metadata, '{"leadId":"L-7"}');

  assert.deepEqual(crmRecordFor(call), {
    phone: "+919800000001",
    name: "Lata Rao",
    email: "lata@x.in",
    details: { call_id: "call_1", lead_status: "interested", sentiment: "positive", call_summary: "Wants Premium, budget 50000.", budget: "50000" },
    source: "voice",
  });
});

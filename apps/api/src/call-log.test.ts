// Phase D: the call log's filters, CSV export and saved views. Needs the database (local Docker Postgres only).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "@workforce/database";
import { defaultEmployeeConfig, type CallAnalytics, type CallPage, type EmployeeDetail, type SavedCallView, type Workspace } from "@workforce/shared";
import { adminOf, deleteOrgs, memberOf, newOrg, testApp } from "./testing.ts";

const orgA = newOrg();
const orgB = newOrg();
let app: Awaited<ReturnType<typeof testApp>>;
let ws: string;
let wsB: string;
let ava: string;

const call = (method: "GET" | "POST" | "DELETE", url: string, payload?: object, headers = adminOf(orgA)) => app.inject({ method, url, headers, payload });

const addCall = (over: object) =>
  prisma.call.create({
    data: { organizationId: orgA, workspaceId: ws, employeeId: ava, employeeVersion: 1, direction: "OUTBOUND", status: "COMPLETED", from: "+14155550100", to: "+919800000001", greeting: "Hi", ...over },
  });

const numbersOf = async (query: string) => (await call("GET", `/workspaces/${ws}/calls?${query}`)).json<CallPage>().data.map((c) => c.to).sort();

before(async () => {
  app = await testApp();
  ws = (await call("GET", "/workspaces")).json<Workspace[]>()[0]!.id;
  wsB = (await call("GET", "/workspaces", undefined, adminOf(orgB))).json<Workspace[]>()[0]!.id;
  ava = (await call("POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig("UTC"), name: "Ava", role: "Sales" })).json<EmployeeDetail>().id;
  await addCall({ to: "+911", durationSec: 30, leadStatus: "interested", sentiment: "positive", variables: { budget: 50000, plan: "Premium", ready: true }, summary: "=SUM(1)" });
  await addCall({ to: "+912", durationSec: 200, leadStatus: "callback", sentiment: "neutral", variables: { budget: "50000" } });
  const transferred = await addCall({ to: "+913", durationSec: 90, leadStatus: "not_interested" });
  await prisma.callTransfer.create({ data: { organizationId: orgA, workspaceId: ws, callId: transferred.id, to: "+14155550199", status: "COMPLETED" } });
});

after(async () => {
  await deleteOrgs(orgA, orgB);
  await app.close();
});

test("the call log filters by lead status, sentiment, transfer, talk time and extracted values", async () => {
  assert.deepEqual(await numbersOf("leadStatus=callback"), ["+912"]);
  assert.deepEqual(await numbersOf("sentiment=positive"), ["+911"]);
  assert.deepEqual(await numbersOf("transferred=true"), ["+913"]);
  assert.deepEqual(await numbersOf("minSec=60&maxSec=120"), ["+913"]);
  // A number stored as a number and as text both match, and so does a boolean.
  assert.deepEqual(await numbersOf("variable=budget%3D50000"), ["+911", "+912"]);
  assert.deepEqual(await numbersOf("variable=ready%3Dtrue"), ["+911"]);
  assert.deepEqual(await numbersOf("variable=plan%3DBasic"), []);
  assert.equal((await call("GET", `/workspaces/${ws}/calls?variable=nonsense`)).statusCode, 400);
});

test("the filtered call log exports as CSV for admins, with variables as columns and formulas defused", async () => {
  const res = await call("GET", `/workspaces/${ws}/calls/export?leadStatus=interested`);
  assert.equal(res.statusCode, 200);
  assert.match(res.headers["content-type"] as string, /text\/csv/);
  const [header, row, ...rest] = res.payload.trim().split("\r\n");
  assert.equal(rest.length, 0);
  assert.match(header!, /"var_budget","var_plan","var_ready"$/);
  assert.match(row!, /"'=SUM\(1\)"/);
  assert.match(row!, /"50000","Premium","true"$/);
  assert.equal((await call("GET", `/workspaces/${ws}/calls/export`, undefined, memberOf(orgA))).statusCode, 403);
});

test("saved views: members save and list them; only the author or an admin deletes; other organizations never see them", async () => {
  const saved = await call("POST", `/workspaces/${ws}/call-views`, { name: "Hot leads", filters: { leadStatus: "interested", range: "7" } }, memberOf(orgA));
  assert.equal(saved.statusCode, 201, saved.payload);
  const view = saved.json<SavedCallView>();
  assert.deepEqual(view.filters, { leadStatus: "interested", range: "7" });
  assert.equal((await call("POST", `/workspaces/${ws}/call-views`, { name: "Bad", filters: { orgId: "x" } })).statusCode, 400);

  assert.deepEqual((await call("GET", `/workspaces/${ws}/call-views`)).json<SavedCallView[]>().map((v) => v.name), ["Hot leads"]);
  assert.equal((await call("GET", `/workspaces/${wsB}/call-views`, undefined, adminOf(orgB))).json<SavedCallView[]>().length, 0);
  assert.equal((await call("DELETE", `/workspaces/${wsB}/call-views/${view.id}`, undefined, adminOf(orgB))).statusCode, 404);

  const mine = (await call("POST", `/workspaces/${ws}/call-views`, { name: "Admin's", filters: {} })).json<SavedCallView>();
  assert.equal((await call("DELETE", `/workspaces/${ws}/call-views/${mine.id}`, undefined, memberOf(orgA))).statusCode, 403);
  assert.equal((await call("DELETE", `/workspaces/${ws}/call-views/${view.id}`)).statusCode, 204, "an admin deletes a member's view");
});

test("call analytics: connect rate, funnel, best time, per employee and provider, time to answer", async () => {
  const answered = new Date(Date.now() - 60_000);
  const human = await addCall({ to: "+914", answeredAt: answered, answeredBy: "human", durationSec: 60, leadStatus: "interested" });
  await addCall({ to: "+915", answeredAt: answered, answeredBy: "machine", durationSec: 20 });
  const inbound = await addCall({ to: "+14155550100", from: "+916", direction: "INBOUND", provider: "plivo", answeredAt: answered, durationSec: 120 });
  const answer = (callId: string, ms: number) => ({ organizationId: orgA, workspaceId: ws, callId, type: "tts_first_audio", offsetMs: 1000, data: { ms } });
  await prisma.callEvent.createMany({ data: [answer(human.id, 800), answer(human.id, 1200), answer(inbound.id, 2000)] });

  const res = await call("GET", `/workspaces/${ws}/calls/analytics?days=7&tz=Asia/Kolkata`, undefined, memberOf(orgA));
  assert.equal(res.statusCode, 200, res.payload);
  const report = res.json<CallAnalytics>();
  // The 3 calls from before() are outbound and unanswered, with lead statuses interested, callback and not_interested.
  assert.deepEqual(report.now, { calls: 6, connected: 2, outbound: 5, outboundConnected: 1, conversations: 4, interested: 2, callback: 1, avgTalkSec: 90 });
  assert.equal(report.before.calls, 0);
  assert.equal(report.heatmap.reduce((s, h) => s + h.calls, 0), 5, "the heatmap counts outbound calls");
  const [ava0] = report.byEmployee;
  assert.deepEqual([ava0?.name, ava0?.calls, ava0?.connected, ava0?.p50Ms, ava0?.p95Ms], ["Ava", 6, 2, 1200, 1920]);
  assert.deepEqual(report.byProvider.find((p) => p.provider === "plivo"), { provider: "plivo", calls: 1, p50Ms: 2000, p95Ms: 2000 });
  assert.equal(report.latencyWeekly.length >= 1, true);
  assert.equal((await call("GET", `/workspaces/${ws}/calls/analytics?tz=Mars/Base`)).statusCode, 400);
  assert.equal((await call("GET", `/workspaces/${ws}/calls/analytics`, undefined, adminOf(orgB))).statusCode, 404);
});

test("call alerts: measured over their window, with too few samples never firing; admins manage them", async () => {
  const { measure } = await import("./call-alerts.ts");
  const ended = new Date();
  await prisma.call.createMany({
    data: Array.from({ length: 10 }, (_, i) => ({
      organizationId: orgA, workspaceId: ws, employeeId: ava, employeeVersion: 1, direction: "OUTBOUND" as const, status: i < 3 ? ("COMPLETED" as const) : ("NO_ANSWER" as const),
      from: "+14155550100", to: `+9170000000${i}`, greeting: "Hi", endedAt: ended, ...(i < 3 && { answeredAt: ended, answeredBy: "human" }),
    })),
  });
  await addCall({ to: "+917", status: "FAILED" });
  const alert = (metric: string, threshold: number) => ({ organizationId: orgA, workspaceId: ws, metric, threshold, windowMin: 60 });
  assert.deepEqual(await measure(alert("connect_rate", 50)), { value: 30, samples: 10, fired: true });
  assert.equal((await measure(alert("connect_rate", 20)))?.fired, false);
  assert.deepEqual(await measure(alert("failed_calls", 1)), { value: 1, samples: 1, fired: true });
  assert.equal(await measure(alert("slow_answers", 1)), null, "3 timed answers are too few to judge");

  const created = await call("POST", `/workspaces/${ws}/call-alerts`, { metric: "connect_rate", threshold: 30, channel: "email", target: "ops@example.com, lead@example.com" });
  assert.equal(created.statusCode, 201, created.payload);
  const { id } = created.json<{ id: string }>();
  assert.equal((await call("POST", `/workspaces/${ws}/call-alerts`, { metric: "connect_rate", threshold: 30, channel: "slack", target: "https://example.com/x" })).statusCode, 400);
  assert.equal((await call("POST", `/workspaces/${ws}/call-alerts`, { metric: "connect_rate", threshold: 300, channel: "email", target: "a@b.co" })).statusCode, 400);
  assert.equal((await call("POST", `/workspaces/${ws}/call-alerts`, { metric: "failed_calls", threshold: 1, channel: "email", target: "a@b.co" }, memberOf(orgA))).statusCode, 403);
  assert.equal((await call("GET", `/workspaces/${ws}/call-alerts`, undefined, memberOf(orgA))).json<unknown[]>().length, 1);
  assert.equal((await call("DELETE", `/workspaces/${wsB}/call-alerts/${id}`, undefined, adminOf(orgB))).statusCode, 404);
  assert.equal((await app.inject({ method: "PATCH", url: `/workspaces/${ws}/call-alerts/${id}`, headers: adminOf(orgA), payload: { enabled: false } })).json<{ enabled: boolean }>().enabled, false);
  assert.equal((await call("DELETE", `/workspaces/${ws}/call-alerts/${id}`)).statusCode, 204);
});

test("call audits: an upload is transcribed, split into turns, saved off the inbox and queued for grading", async () => {
  const { callAuditService } = await import("./call-audits.ts");
  const queued: string[] = [];
  const turns = { turns: [{ speaker: "agent", text: "Hello, this is Ava from Acme." }, { speaker: "customer", text: "Hi, I want a quote for 50 seats." }] };
  const service = callAuditService({
    queue: async (name) => void queued.push(name),
    provider: () => ({ stream: async function* () { yield { type: "text", text: JSON.stringify(turns) }; } }) as never,
    stt: async () => ({ name: "fake", transcribe: async () => "Hello, this is Ava from Acme. Hi, I want a quote for 50 seats." }) as never,
    fetch,
    timeoutMs: 5000,
    log: app.log,
  });
  // Members cannot start one; the API takes a file or a link, not both.
  assert.equal((await call("POST", `/workspaces/${ws}/call-audits`, { name: "x", employeeId: ava, audioBase64: "AAAA" }, memberOf(orgA))).statusCode, 403);
  assert.equal((await call("POST", `/workspaces/${ws}/call-audits`, { name: "x", employeeId: ava, audioBase64: "AAAA", url: "https://example.com/a.mp3" })).statusCode, 400);

  const audit = await prisma.callAudit.create({
    data: { organizationId: orgA, workspaceId: ws, employeeId: ava, name: "Agency call 12", source: "upload", audio: Buffer.from("RIFF"), mimeType: "audio/wav", language: "en", status: "pending", createdBy: "user_admin" },
  });
  await service.run(audit.id);
  await service.run(audit.id); // claimed once: the second run does nothing
  const done = await prisma.callAudit.findUniqueOrThrow({ where: { id: audit.id } });
  assert.equal(done.status, "done", done.error ?? "");
  assert.equal(done.audio, null, "the file is not kept after transcription");
  const conversation = await prisma.conversation.findUniqueOrThrow({ where: { id: done.conversationId! }, include: { messages: { orderBy: { createdAt: "asc" } } } });
  assert.equal(conversation.channel, "evaluation");
  assert.deepEqual(conversation.messages.map((m) => m.role), ["ASSISTANT", "USER"]);
  assert.deepEqual(queued, ["evaluation/requested"]);
  const listed = (await call("GET", `/workspaces/${ws}/call-audits`, undefined, memberOf(orgA))).json<{ id: string; status: string; employeeName: string }[]>();
  assert.deepEqual(listed.map((a) => [a.status, a.employeeName]), [["done", "Ava"]]);
});

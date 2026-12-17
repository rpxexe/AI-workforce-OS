// Needs the database from .env to be running (pnpm infra:up && pnpm db:migrate).
// The queued (BullMQ) path of every background job, without Redis: the app is built with a fake
// queue that records events, and each handler is run as the queue would run it, with step tools that record sleeps.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { after, before, test } from "node:test";
import { EMBEDDING_DIMENSIONS, type AIProvider, type EmbeddingProvider } from "@workforce/ai-provider";
import { metaSignature, metaWhatsApp } from "@workforce/channels";
import { prisma } from "@workforce/database";
import { EXTRACTION_PROMPT } from "@workforce/memory";
import {
  defaultEmployeeConfig,
  type EmployeeDetail,
  type KnowledgeSource,
  type WorkflowDefinition,
  type WorkflowDetail,
  type WorkflowExecutionSummary,
  type Workspace,
} from "@workforce/shared";
import { buildApp } from "./app.ts";
import { quietInsights } from "./inbox.ts";
import type { JobDefinitions, JobEvents, JobName, Schedule, Steps } from "./jobs.ts";
import { adminOf, deleteOrgs, headerAuth, newOrg } from "./testing.ts";

const org = newOrg();
const PNID = `9${Date.now()}`;
const SECRET = "meta-secret";
const QUESTION = "My name is Priya and my budget is 9000.";
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let ava: string;

const model: AIProvider = {
  name: "fake",
  model: "fake-1",
  async *stream(req) {
    yield {
      type: "text",
      text: req.system.startsWith(EXTRACTION_PROMPT)
        ? JSON.stringify({ memories: [{ category: "identity", key: "name", value: "Priya" }], summary: "Priya shared her budget." })
        : "Noted.",
    };
    yield { type: "done", inputTokens: 1, outputTokens: 1 };
  },
};
const embedder: EmbeddingProvider = {
  name: "fake",
  model: "fake-embed-1",
  embed: async (texts) => texts.map(() => new Array<number>(EMBEDDING_DIMENSIONS).fill(0.01)),
};
let waSent = 0;
const whatsapp = metaWhatsApp({
  accessToken: "t",
  appSecret: SECRET,
  verifyToken: "v",
  graphUrl: "https://graph.test",
  fetch: (async (_input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { status?: string };
    if (body.status !== "read") waSent++;
    return new Response(JSON.stringify({ messages: [{ id: `wamid.out-${Date.now()}-${waSent}` }], success: true }), {
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch,
});

// The fake queue: what was sent, and the job definitions the queue would run.
let sent: { name: JobName; data: unknown }[] = [];
let definitions: JobDefinitions;
let schedules: Schedule[];
const jobsOf = <K extends JobName>(name: K) => sent.filter((s) => s.name === name).map((s) => s.data as JobEvents[K]);
/** Runs a job's handler like the queue: step results pass through JSON, and sleeps are recorded (and waited, briefly). */
const runJob = async <K extends JobName>(name: K, data: JobEvents[K]) => {
  const slept: string[] = [];
  const steps: Steps = {
    run: async (_id, fn) => JSON.parse(JSON.stringify((await fn()) ?? null)),
    sleepUntil: async (_id, at) => {
      slept.push(String(at));
      await sleep(Math.max(0, new Date(at).getTime() - Date.now()));
    },
  };
  await (definitions[name].handler as (d: JobEvents[K], s: Steps) => Promise<unknown>)(data, steps);
  return slept;
};

const call = (method: "GET" | "POST" | "PUT", url: string, payload?: object) => app.inject({ method, url, headers: adminOf(org), payload });

before(async () => {
  app = await buildApp({
    authenticate: headerAuth,
    provider: model,
    embedder,
    logger: false,
    whatsapp: [whatsapp],
    jobs: (d, s) => {
      definitions = d;
      schedules = s;
      return {
        backend: "bullmq",
        async send(name, data) {
          sent.push({ name, data });
        },
      };
    },
  });
  await app.ready();
  ws = (await call("GET", "/workspaces")).json<Workspace[]>()[0]?.id ?? "";
  ava = (await call("POST", `/workspaces/${ws}/employees`, { ...defaultEmployeeConfig("UTC"), name: "Ava", role: "Sales" })).json<EmployeeDetail>().id;
  assert.equal((await call("POST", `/workspaces/${ws}/employees/${ava}/publish`, { version: 1 })).statusCode, 200);
});
after(async () => {
  await app.close();
  await deleteOrgs(org);
});

test("the queue serves one function per job, the workflow sweep, the evaluation and insights sweeps, the improvement analysis and the usage meter", () => {
  assert.deepEqual(Object.keys(definitions).sort(), [
    "call-audit/run",
    "call/ended",
    "channel/message.received",
    "evaluation/dataset.run",
    "evaluation/requested",
    "handoff/email.send",
    "handoff/reminder.due",
    "improvement/analyze",
    "insights/analyze",
    "knowledge/document.uploaded",
    "memory/exchange.saved",
    "workflow/run.due",
  ]);
  assert.equal(definitions["channel/message.received"].orderedBy, "queueKey");
  assert.deepEqual(schedules.map((s) => [s.id, s.cron]), [
    ["workflow-sweep", "* * * * *"],
    ["evaluation-sweep", "*/5 * * * *"],
    ["insights-sweep", "*/5 * * * *"],
    ["improvement-analysis", "0 6 * * *"],
    ["usage-meter", "*/5 * * * *"],
    ["webhook-sweep", "* * * * *"],
    ["post-call-sweep", "* * * * *"],
    ["call-alerts", "*/5 * * * *"],
    ["status-check", "* * * * *"],
    ["meeting-reminders", "* * * * *"],
    ["callback-sweep", "* * * * *"],
    ["call-list-sweep", "* * * * *"],
    ["broadcast-sweep", "* * * * *"],
    ["embedding-sweep", "* * * * *"],
  ]);
});

test("workflows: a run becomes a job, sleeps through its wait in the queue, and a duplicate job does nothing", async () => {
  const definition: WorkflowDefinition = {
    nodes: [
      { id: "start", type: "trigger", name: "Start", position: { x: 0, y: 0 }, config: { kind: "manual" } },
      { id: "hold", type: "wait", name: "Hold", position: { x: 0, y: 100 }, config: { amount: 1, unit: "seconds" } },
      { id: "done", type: "end", name: "Done", position: { x: 0, y: 200 }, config: {} },
    ],
    edges: [
      { id: "e1", source: "start", target: "hold" },
      { id: "e2", source: "hold", target: "done" },
    ],
  };
  const created = await call("POST", `/workspaces/${ws}/workflows`, { name: "Queued", definition });
  assert.equal(created.statusCode, 201, created.payload);
  const workflow = created.json<WorkflowDetail>();
  assert.equal((await call("POST", `/workspaces/${ws}/workflows/${workflow.id}/publish`, { version: 1 })).statusCode, 200);
  sent = [];
  const started = await call("POST", `/workspaces/${ws}/workflows/${workflow.id}/executions`, { input: {} });
  assert.equal(started.statusCode, 202, started.payload);
  const { id } = started.json<WorkflowExecutionSummary>();
  assert.deepEqual(jobsOf("workflow/run.due"), [{ executionId: id }]);

  // No runner in this process: nothing happens until the job runs.
  await sleep(300);
  assert.equal((await prisma.workflowExecution.findUniqueOrThrow({ where: { id } })).status, "QUEUED");

  // The sweep finds it too (a lost event would be recovered this way).
  sent = [];
  await schedules[0]?.handler({ run: (_id, fn) => fn(), sleepUntil: async () => {} });
  assert.ok(jobsOf("workflow/run.due").some((d) => d.executionId === id));

  const slept = await runJob("workflow/run.due", { executionId: id });
  assert.equal(slept.length, 1, "one sleep, for the Wait step");
  const done = await prisma.workflowExecution.findUniqueOrThrow({ where: { id }, include: { steps: true } });
  assert.equal(done.status, "COMPLETED");
  assert.equal(done.steps.length, 3);

  assert.deepEqual(await runJob("workflow/run.due", { executionId: id }), []);
  assert.equal((await prisma.workflowStepExecution.count({ where: { executionId: id } })), 3, "no step ran twice");
});

test("documents: an upload is queued and processed by the job", async () => {
  const source = (await call("POST", `/workspaces/${ws}/knowledge/sources`, { name: "Docs" })).json<KnowledgeSource>();
  sent = [];
  const upload = await app.inject({
    method: "POST",
    url: `/workspaces/${ws}/knowledge/sources/${source.id}/documents?name=faq.txt`,
    headers: { ...adminOf(org), "content-type": "application/octet-stream" },
    payload: Buffer.from("We ship to Canada within five days."),
  });
  assert.equal(upload.statusCode, 201, upload.payload);
  const [job] = jobsOf("knowledge/document.uploaded");
  assert.ok(job);
  await sleep(200);
  assert.equal((await prisma.knowledgeDocument.findUniqueOrThrow({ where: { id: job.documentId } })).status, "PENDING");
  await runJob("knowledge/document.uploaded", job);
  const doc = await prisma.knowledgeDocument.findUniqueOrThrow({ where: { id: job.documentId } });
  assert.equal(doc.status, "READY");
  assert.equal(doc.chunkCount, 1);
});

test("memory: learning from an exchange is a job that carries ids, not the conversation", async () => {
  sent = [];
  const res = await call("POST", `/workspaces/${ws}/employees/${ava}/messages`, { message: QUESTION, customer: "priya@example.com" });
  assert.equal(res.statusCode, 200);
  await until(() => jobsOf("memory/exchange.saved").length === 1);
  const [job] = jobsOf("memory/exchange.saved");
  assert.ok(job?.replyId && job.conversationId && job.customerId);
  assert.ok(!JSON.stringify(job).includes("Priya"), "no customer text in the event");
  assert.equal(await prisma.customerMemory.count({ where: { customerId: job.customerId } }), 0);
  await runJob("memory/exchange.saved", job);
  const fact = await prisma.customerMemory.findFirstOrThrow({ where: { customerId: job.customerId, key: "name" } });
  assert.equal(fact.value, "Priya");
});

test("handover email: a job that reads the reason from the Handoff row, and does nothing once the handoff is gone", async () => {
  const conversation = await prisma.conversation.create({
    data: { organizationId: org, workspaceId: ws, employeeId: ava, createdBy: "test", channel: "web_chat", title: "Refund" },
  });
  const handoff = await prisma.handoff.create({
    data: { organizationId: org, workspaceId: ws, conversationId: conversation.id, employeeId: ava, trigger: "customer_request", reason: "Wants a refund" },
  });
  // Test mode (no email provider): the job completes without throwing, so the queue marks it done.
  await runJob("handoff/email.send", { handoffId: handoff.id, employeeName: "Ava", contactEmail: "team@example.com" });
  await runJob("handoff/email.send", { handoffId: "gone", employeeName: "Ava", contactEmail: "team@example.com" });
});

test("insights: a quiet conversation is analyzed by its job, which carries ids only", async () => {
  const conversation = await prisma.conversation.create({
    data: {
      organizationId: org,
      workspaceId: ws,
      employeeId: ava,
      createdBy: "test",
      channel: "web_chat",
      title: "Refund",
      messages: { create: [{ organizationId: org, workspaceId: ws, role: "USER", content: "mujhe refund chahiye, bahut ghatiya service" }] },
    },
  });
  const quiet = () => quietInsights({ idleMs: 10 * 60_000, organizationId: org });
  assert.ok(!(await quiet()).some((r) => r.conversationId === conversation.id), "not while the conversation is active");
  await prisma.conversation.update({ where: { id: conversation.id }, data: { updatedAt: new Date(Date.now() - 20 * 60_000) } });
  const job = (await quiet()).find((r) => r.conversationId === conversation.id);
  assert.deepEqual(job, { conversationId: conversation.id, organizationId: org, workspaceId: ws });
  await runJob("insights/analyze", job);
  const insight = await prisma.conversationInsight.findUniqueOrThrow({ where: { conversationId: conversation.id } });
  assert.equal(insight.sentiment, "negative");
  assert.equal(insight.workspaceId, ws);
  assert.ok(!(await quiet()).some((r) => r.conversationId === conversation.id), "analyzed once per conversation state");
});

test("channels: a WhatsApp message is answered by its job, once", async () => {
  assert.equal((await call("PUT", `/workspaces/${ws}/employees/${ava}/channels/whatsapp`, { config: { phoneNumberId: PNID } })).statusCode, 200);
  sent = [];
  const raw = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            field: "messages",
            value: {
              metadata: { phone_number_id: PNID },
              messages: [{ from: "15550001234", id: `wamid.job-${Date.now()}`, timestamp: "1", type: "text", text: { body: "Is it in stock?" } }],
            },
          },
        ],
      },
    ],
  });
  const hook = await app.inject({
    method: "POST",
    url: "/channels/whatsapp/meta/webhook",
    headers: { "content-type": "application/json", "x-hub-signature-256": metaSignature(SECRET, raw) },
    payload: raw,
  });
  assert.equal(hook.statusCode, 200);
  await until(() => jobsOf("channel/message.received").length === 1);
  const [job] = jobsOf("channel/message.received");
  assert.ok(job);
  assert.ok(job.queueKey.endsWith(":+15550001234"), "ordered per channel and customer");
  assert.ok(!JSON.stringify(job).includes("stock"), "no customer text in the event");
  assert.equal((await prisma.channelMessage.findUniqueOrThrow({ where: { id: job.messageId } })).status, "RECEIVED");
  assert.equal(waSent, 0);

  await runJob("channel/message.received", job);
  assert.equal((await prisma.channelMessage.findUniqueOrThrow({ where: { id: job.messageId } })).status, "ANSWERED");
  assert.equal(waSent, 1);
  await runJob("channel/message.received", job); // delivered twice
  assert.equal(waSent, 1);
});

test("meeting reminders: a due reminder is claimed and sent once; past meetings and ones without an email are skipped", async () => {
  const at = (minutes: number) => new Date(Date.now() + minutes * 60_000);
  const base = { organizationId: org, workspaceId: ws, employeeId: ava, title: "Site visit", timezone: "UTC" };
  const [due, later, past] = await Promise.all([
    prisma.calendarEvent.create({ data: { ...base, startsAt: at(30), endsAt: at(60), attendeeEmail: "priya@example.com", reminderAt: at(-1) } }),
    prisma.calendarEvent.create({ data: { ...base, startsAt: at(300), endsAt: at(330), attendeeEmail: "sam@example.com", reminderAt: at(240) } }),
    prisma.calendarEvent.create({ data: { ...base, startsAt: at(-30), endsAt: at(-1), attendeeEmail: "old@example.com", reminderAt: at(-90) } }),
  ]);
  const sweep = schedules.find((s) => s.id === "meeting-reminders");
  const steps: Steps = { run: (_id, fn) => fn(), sleepUntil: async () => {} };
  await sweep?.handler(steps);
  const sentAt = async (id: string) => (await prisma.calendarEvent.findUniqueOrThrow({ where: { id } })).reminderSentAt;
  const first = await sentAt(due.id);
  assert.ok(first, "the due reminder was claimed");
  assert.equal(await sentAt(later.id), null, "not due yet");
  assert.equal(await sentAt(past.id), null, "the meeting already started");
  await sweep?.handler(steps);
  assert.deepEqual(await sentAt(due.id), first, "not sent a second time");
});

test("with BullMQ itself (Redis from REDIS_URL or localhost): ordered per key through a retry, sleeps re-queue, schedules registered and restored", { skip: process.env.REDIS_URL === "" && "REDIS_URL is empty" }, async () => {
  const url = process.env.REDIS_URL ?? "redis://localhost:6379";
  const queue = `test-jobs-${Date.now()}`;
  const answered: string[] = [];
  let failedOnce = false;
  let runs = 0;
  const wakeAt = Date.now() + 400;
  const noop = { handler: async () => {} };
  const fake = {
    ...Object.fromEntries(Object.keys(definitions).map((k) => [k, noop])),
    "channel/message.received": {
      orderedBy: "queueKey",
      retries: 1,
      async handler({ messageId }: JobEvents["channel/message.received"]) {
        await sleep(messageId === "m1" ? 150 : 10); // a slow first message must still finish first
        if (messageId === "m2" && !failedOnce) {
          failedOnce = true;
          throw new Error("flaky");
        }
        answered.push(messageId);
      },
    },
    "workflow/run.due": {
      async handler(_d: unknown, step: Steps) {
        runs++;
        await step.sleepUntil("wait", new Date(wakeAt));
      },
    },
  } as unknown as JobDefinitions;
  const fakeSchedules: Schedule[] = [{ id: "tick", cron: "0 0 1 1 *", handler: async () => {} }];
  const { bullmqJobs } = await import("./jobs.ts");
  const { Queue } = await import("bullmq");
  const { Redis } = await import("ioredis");
  const redis = new Redis(url, { maxRetriesPerRequest: null });
  const log = { warn() {}, error() {} } as unknown as Parameters<typeof bullmqJobs>[0]["log"];
  const jobs = bullmqJobs({ url, definitions: fake, schedules: fakeSchedules, log, queue, scheduleCheckMs: 200 });
  const inspect = new Queue(queue, { connection: redis });
  try {
    for (const id of ["m1", "m2", "m3", "m4"]) await jobs.send("channel/message.received", { messageId: id, queueKey: "c:+1" });
    await jobs.send("workflow/run.due", { executionId: "x" });
    await until(() => answered.length === 4 && runs === 2, 20_000);
    assert.deepEqual(answered, ["m1", "m2", "m3", "m4"]);
    assert.ok(Date.now() >= wakeAt, "the sleeping job ran again only once due");
    assert.deepEqual((await inspect.getJobSchedulers()).map((s) => [s.key, s.pattern, s.tz]), [["schedule:tick", "0 0 1 1 *", "UTC"]]);
    // Redis restarted empty or was flushed: the schedule comes back without an API restart.
    await inspect.removeJobScheduler("schedule:tick");
    let back = false;
    const end = Date.now() + 5000;
    while (!back && Date.now() < end) {
      await sleep(100);
      back = (await inspect.getJobSchedulersCount()) === 1;
    }
    assert.ok(back, "the missing schedule was registered again");
  } finally {
    await jobs.close?.();
    await inspect.obliterate({ force: true });
    await inspect.close();
    await redis.del(`${queue}:order:channel/message.received:c:+1`);
    redis.disconnect();
  }
});

async function until(ok: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("Timed out");
    await sleep(10);
  }
}

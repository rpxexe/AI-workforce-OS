// Background jobs: work that must not hold up a request or a webhook.
//
//   knowledge/document.uploaded   parse, chunk and embed an uploaded document
//   memory/exchange.saved         learn customer memory from a saved exchange
//   channel/message.received      answer a WhatsApp or email message (one at a time per customer)
//   workflow/run.due              advance a workflow run; sleeps until its next step is due
//   handoff/email.send            email the escalation contact that a conversation was handed to people (retried)
//   workflow-sweep (cron, 1 min)  hands due workflow runs to workflow/run.due (lost events, crashed runners)
//   workflow-schedules (cron, 1 min) starts workflows whose trigger is a schedule, once per due time (fixed run id)
//   evaluation/requested          grade a conversation with the workspace's evaluators (the evaluation worker)
//   evaluation/dataset.run        replay a regression dataset against an employee version and grade each case
//   evaluation-sweep (cron, 5 min) queues evaluations of conversations that went quiet
//   insights/analyze              analyzes one conversation and stores its ConversationInsight row
//   insights-sweep (cron, 5 min)  queues insights/analyze for quiet conversations with a missing or stale insight
//   improvement/analyze           finds failure patterns in a workspace and writes improvement suggestions (never changes an employee)
//   improvement-analysis (cron, daily 06:00) queues improvement/analyze for workspaces with recent failures
//   status-check (cron, 1 min)   the public status page's checks (claimMinute lets one process run each minute)
//   meeting-reminders (cron, 1 min) emails attendees whose meeting reminder is due (claimed per meeting)
//   callback-sweep (cron, 1 min)  places the calls schedule_callback booked, once each (claimed per callback)
//   call/ended                    Phase B: analyzes a finished call, queues its deliveries, starts call-ended workflows
//   call-audit/run                Phase D: transcribes an outside recording, splits the speakers, queues its grading
//   post-call-sweep (cron, 1 min) claims ended calls for call/ended and sends due post-call deliveries
//
// One set of handlers, two backends. BullMQ on Redis (durable: retries, sleeps and per-customer ordering that
// survive restarts and span API processes) when REDIS_URL is set; otherwise in this process (tests, and
// development without Redis). Events carry ids only: customer text never leaves our database.
import { setTimeout as sleep } from "node:timers/promises";
import { DelayedError, Queue, Worker, type Job } from "bullmq";
import type { FastifyBaseLogger } from "fastify";
import { Redis } from "ioredis";

export type JobEvents = {
  "knowledge/document.uploaded": { documentId: string };
  "memory/exchange.saved": { organizationId: string; workspaceId: string; customerId: string; conversationId: string; replyId: string };
  "channel/message.received": { messageId: string; queueKey: string };
  "workflow/run.due": { executionId: string };
  /** Re-alerts people when nobody has taken a handed-off conversation by `dueAt`. */
  /** The handover email to the escalation contact (retried; the reason is read from the Handoff row). */
  "handoff/email.send": { handoffId: string; employeeName: string; contactEmail: string };
  "handoff/reminder.due": {
    handoffId: string;
    organizationId: string;
    workspaceId: string;
    employeeId: string;
    employeeName: string;
    conversationId: string;
    contactEmail: string;
    minutes: number;
    dueAt: string;
  };
  "evaluation/requested": { evaluationId: string };
  "evaluation/dataset.run": { runId: string };
  "insights/analyze": { organizationId: string; workspaceId: string; conversationId: string };
  "improvement/analyze": { organizationId: string; workspaceId: string };
  "call/ended": { callId: string };
  "call-audit/run": { auditId: string };
};
export type JobName = keyof JobEvents;

/**
 * What a handler may do between steps. A queued job that sleeps goes back to the queue until it is due and then
 * runs again from the top, so handlers that sleep must be safe to re-run (claims in Postgres make them so).
 */
export type Steps = {
  run<T>(id: string, fn: () => Promise<T>): Promise<T>;
  sleepUntil(id: string, at: Date | string): Promise<void>;
};

export type JobDefinition<K extends JobName> = {
  handler: (data: JobEvents[K], step: Steps) => Promise<unknown>;
  /** A field of the data: jobs with the same value run one at a time, in order. */
  orderedBy?: keyof JobEvents[K] & string;
  /** Retries after a failure (queued only). Jobs that spend money or message customers keep this low. */
  retries?: 0 | 1 | 2 | 3;
};
export type JobDefinitions = { [K in JobName]: JobDefinition<K> };
export type Schedule = { id: string; cron: string; handler: (step: Steps) => Promise<unknown> };

export interface Jobs {
  readonly backend: "bullmq" | "inline";
  /** Queues a job. With BullMQ this stores it in Redis; in process the job starts now and is not awaited. */
  send<K extends JobName>(name: K, data: JobEvents[K]): Promise<void>;
  /** Stops taking jobs and waits for the running ones. */
  close?(): Promise<void>;
}

/** Runs jobs in this process, not awaited, in order per `orderedBy` key. Schedules are not run (the workflow runner and evaluation sweep poll instead). */
export function inlineJobs(definitions: JobDefinitions, log: FastifyBaseLogger): Jobs {
  const steps: Steps = {
    run: (_id, fn) => fn(),
    sleepUntil: (_id, at) => sleep(Math.max(0, new Date(at).getTime() - Date.now())),
  };
  const queues = new Map<string, Promise<void>>();
  return {
    backend: "inline",
    async send(name, data) {
      const definition = definitions[name] as JobDefinition<typeof name>;
      const work = () => definition.handler(data, steps).then(
        () => {},
        (err: unknown) => log.error({ err, job: name }, "Background job failed"),
      );
      const key = definition.orderedBy && `${name}:${String(data[definition.orderedBy])}`;
      if (!key) return void work();
      const next = (queues.get(key) ?? Promise.resolve()).then(work);
      queues.set(key, next);
      void next.finally(() => queues.get(key) === next && queues.delete(key));
    },
  };
}

const SCHEDULE = "schedule:";
/** How long an ordered job waits for an earlier one that never finished (lost from Redis) before running anyway. */
const ORDER_STALL_MS = 15 * 60_000;
/** Per-key ordering state expires after this long without jobs. */
const ORDER_TTL_S = 30 * 86_400;
/** Moves a key's `next` past `seq` (never back) and renews its expiry. */
const ADVANCE = `local n = tonumber(redis.call('HGET', KEYS[1], 'next') or '1')
local s = tonumber(ARGV[1]) + 1
if s > n then redis.call('HSET', KEYS[1], 'next', s) end
redis.call('EXPIRE', KEYS[1], ARGV[2])`;

export type BullmqOptions = {
  url: string;
  definitions: JobDefinitions;
  schedules: Schedule[];
  log: FastifyBaseLogger;
  /** The queue's name in Redis (tests use their own). */
  queue?: string;
  /** Jobs one process runs at once. */
  concurrency?: number;
  /** How often to check that the schedules are still in Redis (tests shorten it). */
  scheduleCheckMs?: number;
};

/**
 * Jobs through BullMQ: one queue, a worker in every API process, schedules as BullMQ job schedulers (UTC).
 * Free BullMQ has no per-key ordering, so ordered jobs take a sequence number per key on `send` (a Redis hash),
 * and a job whose turn has not come goes back to the queue for half a second.
 */
export function bullmqJobs(options: BullmqOptions): Jobs {
  const { definitions, schedules, log } = options;
  const name = options.queue ?? "jobs";
  // BullMQ's workers block on Redis, which needs retries per request off.
  const redis = new Redis(options.url, { maxRetriesPerRequest: null });
  const queue = new Queue(name, { connection: redis });
  const orderKey = (job: JobName, data: Record<string, unknown>) => {
    const field = definitions[job].orderedBy;
    return field ? `${name}:order:${job}:${String(data[field])}` : null;
  };
  const advance = (key: string, seq: number) => redis.eval(ADVANCE, 1, key, seq, ORDER_TTL_S);
  const byId = new Map(schedules.map((s) => [`${SCHEDULE}${s.id}`, s]));

  const worker = new Worker(
    name,
    async (job: Job, token?: string) => {
      const later = async (at: number) => {
        await job.moveToDelayed(at, token);
        throw new DelayedError();
      };
      const steps: Steps = {
        run: (_id, fn) => fn(),
        async sleepUntil(_id, at) {
          const due = new Date(at).getTime();
          if (due > Date.now()) await later(due);
        },
      };
      const schedule = byId.get(job.name);
      if (schedule) return schedule.handler(steps);

      const jobName = job.name as JobName;
      const definition = definitions[jobName] as JobDefinition<JobName> | undefined;
      if (!definition) return log.warn({ job: job.name }, "Unknown background job dropped");
      const { _seq, ...data } = job.data as Record<string, unknown> & { _seq?: number };
      const key = orderKey(jobName, data);
      if (key && _seq !== undefined) {
        const next = Number((await redis.hget(key, "next")) ?? 1);
        if (_seq > next) {
          if (Date.now() - job.timestamp < ORDER_STALL_MS) return later(Date.now() + 500);
          log.warn({ job: jobName, key, seq: _seq, next }, "An earlier ordered job never finished; running this one");
        }
      }
      const handOn = () =>
        key && _seq !== undefined ? advance(key, _seq).catch((err: unknown) => log.error({ err, key }, "Advancing a job order failed")) : undefined;
      try {
        const result = await definition.handler(data as never, steps);
        await handOn();
        return result;
      } catch (err) {
        // The last attempt hands the turn on; an earlier one keeps it, so its retry still runs first.
        if (!(err instanceof DelayedError) && job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) await handOn();
        throw err;
      }
    },
    { connection: redis, concurrency: options.concurrency ?? 20 },
  );
  worker.on("failed", (job, err) => {
    if (job && !(err instanceof DelayedError)) log.error({ err, job: job.name, attempt: job.attemptsMade }, "Background job failed");
  });
  worker.on("error", (err) => log.error({ err }, "Background job worker error"));

  // Every process upserts the same schedulers (idempotent) and drops ones no longer defined.
  const register = async () => {
    for (const s of schedules)
      await queue.upsertJobScheduler(`${SCHEDULE}${s.id}`, { pattern: s.cron, tz: "UTC" }, {
        name: `${SCHEDULE}${s.id}`,
        opts: { removeOnComplete: true, removeOnFail: { count: 100 } },
      });
    for (const existing of await queue.getJobSchedulers())
      if (existing.key && !byId.has(existing.key)) await queue.removeJobScheduler(existing.key);
  };
  let scheduled: Promise<void> = register().catch((err: unknown) => log.error({ err }, "Setting up job schedules failed"));
  // Redis restarted empty (no persistence) or was flushed: put the schedules back instead of waiting for an API restart.
  const recheck = setInterval(() => {
    scheduled = scheduled
      .then(async () => {
        if ((await queue.getJobSchedulersCount()) >= schedules.length) return;
        log.warn("Job schedules were missing from Redis (restarted or flushed); registering them again");
        await register();
      })
      .catch((err: unknown) => log.error({ err }, "Checking job schedules failed"));
  }, options.scheduleCheckMs ?? 60_000);

  return {
    backend: "bullmq",
    async send(jobName, data) {
      const definition = definitions[jobName] as JobDefinition<JobName>;
      const key = orderKey(jobName, data as Record<string, unknown>);
      const seq = key ? await redis.multi().hincrby(key, "seq", 1).expire(key, ORDER_TTL_S).exec() : null;
      const _seq = seq ? (seq[0]?.[1] as number) : undefined;
      await queue.add(jobName, _seq === undefined ? data : { ...data, _seq }, {
        attempts: (definition.retries ?? 3) + 1,
        backoff: { type: "exponential", delay: 5_000 },
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 5000 },
      });
    },
    async close() {
      clearInterval(recheck);
      await scheduled;
      await worker.close();
      await queue.close();
      redis.disconnect();
    },
  };
}

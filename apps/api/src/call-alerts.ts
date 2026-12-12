// Phase D: call alerts. Each alert watches one metric of a workspace's calls over a window (slow answers, connect rate,
// failed calls, quality score); a check every 5 minutes measures it and, past the threshold, tells people by email,
// Slack or a signed webhook. After an alert goes out it stays quiet for its window, so a bad hour is one message.
import { prisma, Prisma } from "@workforce/database";
import { openCredentials, sealCredentials } from "@workforce/providers";
import { ALERT_METRIC_INFO, callAlertSchema, type AlertMetric, type CallAlert } from "@workforce/shared";
import type { Mailer } from "@workforce/tools";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "./auth.ts";
import { within } from "./employees.ts";
import { newWebhookSecret, signWebhook } from "./public/webhooks.ts";

export const CALL_ALERT_EVENT = "call.alert";
/** A check claims an alert for this long, so two processes never check (and send) the same one at once. */
const CHECK_EVERY_MS = 4 * 60_000;
const TIMEOUT_MS = 10_000;
const MAX_ALERTS = 20;

type Row = Prisma.CallAlertGetPayload<object>;
type Deps = { mailer: Mailer; fetch: typeof fetch; secret: string | null; previousSecret?: string | null; log: FastifyBaseLogger };

/** "hooks.slack.com/…/x7Qa": enough to recognize a URL without showing it. */
const hint = (url: string) => {
  const u = new URL(url);
  return `${u.host}/…${u.pathname.slice(-4)}`;
};

const toAlert = (a: Row, secret?: string): CallAlert => ({
  id: a.id,
  metric: a.metric as AlertMetric,
  threshold: a.threshold,
  windowMin: a.windowMin,
  channel: a.channel as CallAlert["channel"],
  target: a.target,
  enabled: a.enabled,
  lastFiredAt: a.lastFiredAt?.toISOString() ?? null,
  lastValue: a.lastValue,
  createdAt: a.createdAt.toISOString(),
  ...(secret && { secret }),
});

/**
 * The metric over the window, in the threshold's unit, and whether it is past the threshold. null: too few samples
 * to judge (ALERT_METRIC_INFO.minSamples).
 */
export async function measure(a: Pick<Row, "organizationId" | "workspaceId" | "metric" | "threshold" | "windowMin">, now = new Date()) {
  const since = new Date(now.getTime() - a.windowMin * 60_000);
  const calls = Prisma.sql`c."organizationId" = ${a.organizationId} AND c."workspaceId" = ${a.workspaceId} AND c."createdAt" >= ${since}`;
  const metric = a.metric as AlertMetric;
  let samples: number;
  let value: number | null;
  if (metric === "slow_answers") {
    const [row] = await prisma.$queryRaw<[{ n: number; p95: number | null }]>`
      SELECT count(*)::int AS n, percentile_cont(0.95) WITHIN GROUP (ORDER BY (e.data->>'ms')::float8) AS p95
      FROM "CallEvent" e JOIN "Call" c ON c.id = e."callId"
      WHERE e.type = 'tts_first_audio' AND e."organizationId" = ${a.organizationId} AND e."workspaceId" = ${a.workspaceId} AND ${calls}`;
    samples = row.n;
    value = row.p95 === null ? null : Math.round(row.p95 / 100) / 10; // seconds, one decimal
  } else if (metric === "connect_rate") {
    // Only calls that have ended: one still ringing has not failed to connect yet.
    const [row] = await prisma.$queryRaw<[{ n: number; connected: number }]>`
      SELECT count(*)::int AS n, count(*) FILTER (WHERE c."answeredAt" IS NOT NULL AND (c."answeredBy" IS NULL OR c."answeredBy" <> 'machine'))::int AS connected
      FROM "Call" c WHERE ${calls} AND c.direction = 'OUTBOUND' AND c."endedAt" IS NOT NULL`;
    samples = row.n;
    value = row.n > 0 ? Math.round((row.connected / row.n) * 100) : null;
  } else if (metric === "failed_calls") {
    const [row] = await prisma.$queryRaw<[{ n: number }]>`SELECT count(*)::int AS n FROM "Call" c WHERE ${calls} AND c.status = 'FAILED'`;
    samples = Math.max(1, row.n);
    value = row.n;
  } else {
    const [row] = await prisma.$queryRaw<[{ n: number; score: number | null }]>`
      SELECT count(*)::int AS n, avg(ev.score)::float8 AS score
      FROM "Evaluation" ev JOIN "Call" c ON c."conversationId" = ev."conversationId"
      WHERE ev."organizationId" = ${a.organizationId} AND ev."workspaceId" = ${a.workspaceId} AND ev.status = 'COMPLETED'
        AND ev.trigger = 'auto' AND ev.score IS NOT NULL AND ev."completedAt" >= ${since}`;
    samples = row.n;
    value = row.score === null ? null : Math.round(row.score);
  }
  if (value === null || samples < ALERT_METRIC_INFO[metric].minSamples) return null;
  const low = metric === "connect_rate" || metric === "low_quality";
  return { value, samples, fired: low ? value < a.threshold : metric === "failed_calls" ? value >= a.threshold : value > a.threshold };
}

/** One line a person reads: "Slow answers in Sales: the slowest 5% of answers took 4.2 seconds (alert above 3) in the last 60 minutes." */
export function alertText(metric: AlertMetric, value: number, threshold: number, windowMin: number, workspace: string) {
  const unit = ALERT_METRIC_INFO[metric].unit;
  const what: Record<AlertMetric, string> = {
    slow_answers: `the slowest 5% of answers took ${value} ${unit} (alert above ${threshold})`,
    connect_rate: `${value}${unit} of outbound calls reached a person (alert below ${threshold}${unit})`,
    failed_calls: `${value} calls failed (alert at ${threshold})`,
    low_quality: `the average quality score was ${value} (alert below ${threshold})`,
  };
  return `${ALERT_METRIC_INFO[metric].label} in ${workspace}: ${what[metric]} in the last ${windowMin} minutes.`;
}

export function callAlertService(deps: Deps) {
  const open = (sealed: string) => {
    if (!deps.secret) throw new Error("AI_CREDENTIALS_KEY is not set on the server");
    return openCredentials(sealed, { current: deps.secret, previous: deps.previousSecret }).credentials;
  };
  const post = async (url: string, body: string, headers: Record<string, string>) => {
    const res = await deps.fetch(url, { method: "POST", headers: { "content-type": "application/json", "user-agent": "AIWorkforce-Alerts/1", ...headers }, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    await res.body?.cancel().catch(() => {});
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  };

  /** Sends one alert message. `key` makes a resend of the same alert a no-op for email. */
  async function send(a: Row, text: string, data: Record<string, unknown>, key: string) {
    if (a.channel === "email") {
      for (const to of a.target.split(",").map((t) => t.trim()))
        await deps.mailer.send({ to, subject: text.split(":")[0]!, text, idempotencyKey: `${key}:${to}` }, { organizationId: a.organizationId, workspaceId: a.workspaceId });
      return;
    }
    const sealed = a.encryptedSecret ? open(a.encryptedSecret) : {};
    if (!sealed.url) throw new Error("The URL is missing: create this alert again");
    if (a.channel === "slack") return post(sealed.url, JSON.stringify({ text }), {});
    const body = JSON.stringify({ id: key, type: CALL_ALERT_EVENT, createdAt: new Date().toISOString(), workspaceId: a.workspaceId, data: { ...data, text } });
    const timestamp = Math.floor(Date.now() / 1000);
    await post(sealed.url, body, { "webhook-id": key, "webhook-timestamp": String(timestamp), "webhook-signature": signWebhook(sealed.secret!, key, timestamp, body) });
  }

  const workspaceName = async (id: string) => (await prisma.workspace.findUnique({ where: { id }, select: { name: true } }))?.name ?? "your workspace";

  /** Checks the alerts due (each claimed, at most every 4 minutes) and sends the ones past their threshold. */
  async function check(now = new Date()) {
    const due = await prisma.$queryRaw<Row[]>`
      UPDATE "CallAlert" SET "checkedAt" = ${now}
      WHERE id IN (SELECT id FROM "CallAlert" WHERE enabled AND ("checkedAt" IS NULL OR "checkedAt" < ${new Date(now.getTime() - CHECK_EVERY_MS)})
                   ORDER BY "checkedAt" NULLS FIRST LIMIT 200 FOR UPDATE SKIP LOCKED)
      RETURNING *`;
    let sent = 0;
    for (const a of due) {
      // Quiet for a window after firing: the same bad hour is one message.
      if (a.lastFiredAt && now.getTime() - a.lastFiredAt.getTime() < a.windowMin * 60_000) continue;
      try {
        const result = await measure(a, now);
        if (!result?.fired) continue;
        const metric = a.metric as AlertMetric;
        const text = alertText(metric, result.value, a.threshold, a.windowMin, await workspaceName(a.workspaceId));
        await send(a, text, { alertId: a.id, metric, value: result.value, threshold: a.threshold, windowMin: a.windowMin, samples: result.samples }, `${CALL_ALERT_EVENT}:${a.id}:${now.getTime()}`);
        await prisma.callAlert.update({ where: { id: a.id }, data: { lastFiredAt: now, lastValue: result.value } });
        sent++;
      } catch (err) {
        deps.log.warn({ err, alertId: a.id }, "Call alert failed");
      }
    }
    return sent;
  }

  return { check, send, open };
}
export type CallAlertService = ReturnType<typeof callAlertService>;

const workspaceParams = z.object({ workspaceId: z.string().min(1) });
const alertParams = workspaceParams.extend({ alertId: z.string().min(1) });

export function callAlertRoutes(app: FastifyInstance, authenticate: Authenticate, deps: { secret: string | null; service: CallAlertService }) {
  const { member, admin, inWorkspace } = guards(authenticate);
  const base = "/workspaces/:workspaceId/call-alerts";
  const find = async (scope: { organizationId: string; workspaceId: string }, id: string) => {
    const alert = await prisma.callAlert.findFirst({ where: { id, ...within(scope) } });
    if (!alert) throw httpError(404, "Alert not found");
    return alert;
  };

  app.get(base, async (req): Promise<CallAlert[]> => {
    const scope = await inWorkspace(member(req), workspaceParams.parse(req.params).workspaceId);
    return (await prisma.callAlert.findMany({ where: within(scope), orderBy: { createdAt: "asc" } })).map((a) => toAlert(a));
  });

  app.post(base, async (req, reply): Promise<CallAlert> => {
    const caller = admin(req);
    const scope = await inWorkspace(caller, workspaceParams.parse(req.params).workspaceId);
    const input = callAlertSchema.parse(req.body);
    if ((await prisma.callAlert.count({ where: within(scope) })) >= MAX_ALERTS) throw httpError(409, `A workspace can have ${MAX_ALERTS} alerts`);
    let encryptedSecret: string | null = null;
    let secret: string | undefined;
    let target = input.target;
    if (input.channel !== "email") {
      if (!deps.secret) throw httpError(503, "AI_CREDENTIALS_KEY is not set on the server (32+ random characters), so alert URLs cannot be stored");
      secret = input.channel === "webhook" ? newWebhookSecret() : undefined;
      encryptedSecret = sealCredentials({ url: input.target, ...(secret && { secret }) }, deps.secret);
      target = hint(input.target);
    } else target = input.target.split(",").map((t) => t.trim()).join(", ");
    const alert = await prisma.callAlert.create({ data: { ...within(scope), ...input, target, encryptedSecret, createdBy: caller.userId } });
    void reply.code(201);
    return toAlert(alert, secret);
  });

  app.patch(`${base}/:alertId`, async (req): Promise<CallAlert> => {
    const { workspaceId, alertId } = alertParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const alert = await find(scope, alertId);
    const { enabled, threshold, windowMin } = z.object({ enabled: z.boolean().optional(), threshold: z.number().min(0).optional(), windowMin: z.number().int().min(15).max(1440).optional() }).parse(req.body);
    if (threshold !== undefined && threshold > ALERT_METRIC_INFO[alert.metric as AlertMetric].max) throw httpError(400, `At most ${ALERT_METRIC_INFO[alert.metric as AlertMetric].max}`);
    return toAlert(await prisma.callAlert.update({ where: { id: alert.id }, data: { enabled, threshold, windowMin } }));
  });

  app.delete(`${base}/:alertId`, async (req, reply) => {
    const { workspaceId, alertId } = alertParams.parse(req.params);
    const alert = await find(await inWorkspace(admin(req), workspaceId), alertId);
    await prisma.callAlert.delete({ where: { id: alert.id } });
    return reply.code(204).send();
  });

  // Sends a sample message now, to check the address or URL. It does not count as the alert firing.
  app.post(`${base}/:alertId/test`, async (req, reply) => {
    const { workspaceId, alertId } = alertParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const alert = await find(scope, alertId);
    const metric = alert.metric as AlertMetric;
    const text = `Test: ${alertText(metric, alert.threshold, alert.threshold, alert.windowMin, (await prisma.workspace.findUnique({ where: { id: scope.workspaceId }, select: { name: true } }))?.name ?? "your workspace")}`;
    try {
      await deps.service.send(alert, text, { alertId: alert.id, metric, test: true }, `${CALL_ALERT_EVENT}:${alert.id}:test:${Date.now()}`);
    } catch (err) {
      throw httpError(502, `The test did not go through: ${err instanceof Error ? err.message : String(err)}`);
    }
    return reply.code(204).send();
  });
}

// Phase D: the Calls tab of Analytics. Connect rate, the lead-status funnel, the best time to call, per-employee and
// per-provider results, time to answer over time and what the phone lines cost. All aggregated in Postgres.
import { prisma, Prisma } from "@workforce/database";
import { callAnalyticsQuery, LEAD_STATUSES, type CallAnalytics, type CallTotals, type LeadStatus } from "@workforce/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, type Authenticate } from "./auth.ts";
import { employeeNames } from "./quality.ts";

const DAY_MS = 86_400_000;
const workspaceParams = z.object({ workspaceId: z.string().min(1) });

/** A person answered: an answering machine is not a connection. */
const CONNECTED = Prisma.sql`c."answeredAt" IS NOT NULL AND (c."answeredBy" IS NULL OR c."answeredBy" <> 'machine')`;
/** Time to answer of one reply, from its tts_first_audio event. */
const ANSWER_MS = Prisma.sql`(e.data->>'ms')::float8`;

const ms = (v: number | null) => (v === null ? null : Math.round(v));

export function callAnalyticsRoutes(app: FastifyInstance, authenticate: Authenticate) {
  const { member, inWorkspace } = guards(authenticate);

  app.get("/workspaces/:workspaceId/calls/analytics", async (req): Promise<CallAnalytics> => {
    const { workspaceId } = workspaceParams.parse(req.params);
    const { days, tz } = callAnalyticsQuery.parse(req.query);
    return callAnalytics(await inWorkspace(member(req), workspaceId), days, tz);
  });
}

/** The Calls tab for the last `days` days (and the same length before); `tz` places the heatmap's hours. */
export async function callAnalytics(scope: { organizationId: string; workspaceId: string }, days: number, tz: string): Promise<CallAnalytics> {
  const until = new Date();
  const since = new Date(until.getTime() - days * DAY_MS);
  const before = new Date(since.getTime() - days * DAY_MS);
  const calls = (from: Date, to: Date) =>
    Prisma.sql`c."organizationId" = ${scope.organizationId} AND c."workspaceId" = ${scope.workspaceId} AND c."createdAt" >= ${from} AND c."createdAt" < ${to}`;
  const inPeriod = calls(since, until);
  // Events carry the tenant too, so the index on the call is enough and another workspace's events never join.
  const answers = Prisma.sql`"CallEvent" e JOIN "Call" c ON c.id = e."callId"
    WHERE e.type = 'tts_first_audio' AND e."organizationId" = ${scope.organizationId} AND e."workspaceId" = ${scope.workspaceId} AND ${inPeriod}`;

  const totals = (from: Date, to: Date) => prisma.$queryRaw<[Record<keyof CallTotals, number | null>]>`
    SELECT count(*)::int AS calls,
           count(*) FILTER (WHERE ${CONNECTED})::int AS connected,
           count(*) FILTER (WHERE c.direction = 'OUTBOUND')::int AS outbound,
           count(*) FILTER (WHERE c.direction = 'OUTBOUND' AND ${CONNECTED})::int AS "outboundConnected",
           count(*) FILTER (WHERE c."leadStatus" IS NOT NULL AND c."leadStatus" <> 'no_conversation')::int AS conversations,
           count(*) FILTER (WHERE c."leadStatus" = 'interested')::int AS interested,
           count(*) FILTER (WHERE c."leadStatus" = 'callback')::int AS callback,
           avg(c."durationSec") FILTER (WHERE ${CONNECTED})::float8 AS "avgTalkSec"
    FROM "Call" c WHERE ${calls(from, to)}`;

  const [[now], [previous], statuses, heatmap, employees, employeeLatency, providers, providerLatency, weekly, [spend]] = await Promise.all([
    totals(since, until),
    totals(before, since),
    prisma.$queryRaw<{ status: string; count: number }[]>`
      SELECT c."leadStatus" AS status, count(*)::int AS count FROM "Call" c WHERE ${inPeriod} AND c."leadStatus" IS NOT NULL GROUP BY 1`,
    prisma.$queryRaw<CallAnalytics["heatmap"]>`
      SELECT extract(isodow FROM l.placed)::int AS weekday, extract(hour FROM l.placed)::int AS hour,
             count(*)::int AS calls, count(*) FILTER (WHERE ${CONNECTED})::int AS connected
      FROM "Call" c CROSS JOIN LATERAL (SELECT c."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${tz} AS placed) l
      WHERE ${inPeriod} AND c.direction = 'OUTBOUND' GROUP BY 1, 2`,
    prisma.$queryRaw<{ employeeId: string; calls: number; connected: number; interested: number }[]>`
      SELECT c."employeeId", count(*)::int AS calls, count(*) FILTER (WHERE ${CONNECTED})::int AS connected,
             count(*) FILTER (WHERE c."leadStatus" = 'interested')::int AS interested
      FROM "Call" c WHERE ${inPeriod} GROUP BY 1`,
    prisma.$queryRaw<{ key: string; p50: number | null; p95: number | null }[]>`
      SELECT c."employeeId" AS key, percentile_cont(0.5) WITHIN GROUP (ORDER BY ${ANSWER_MS}) AS p50,
             percentile_cont(0.95) WITHIN GROUP (ORDER BY ${ANSWER_MS}) AS p95
      FROM ${answers} GROUP BY 1`,
    prisma.$queryRaw<{ provider: string; calls: number }[]>`
      SELECT c.provider, count(*)::int AS calls FROM "Call" c WHERE ${inPeriod} GROUP BY 1`,
    prisma.$queryRaw<{ key: string; p50: number | null; p95: number | null }[]>`
      SELECT c.provider AS key, percentile_cont(0.5) WITHIN GROUP (ORDER BY ${ANSWER_MS}) AS p50,
             percentile_cont(0.95) WITHIN GROUP (ORDER BY ${ANSWER_MS}) AS p95
      FROM ${answers} GROUP BY 1`,
    prisma.$queryRaw<{ week: Date; p50: number | null; p95: number | null }[]>`
      SELECT date_trunc('week', c."createdAt") AS week, percentile_cont(0.5) WITHIN GROUP (ORDER BY ${ANSWER_MS}) AS p50,
             percentile_cont(0.95) WITHIN GROUP (ORDER BY ${ANSWER_MS}) AS p95
      FROM ${answers} GROUP BY 1 ORDER BY 1`,
    // The meter writes one voice_minutes row per settled call, id "call:<id>"; calls from the last 10 minutes are not in yet.
    prisma.$queryRaw<[{ usd: number | null }]>`
      SELECT sum(u."amountUsd")::float8 AS usd FROM "UsageEvent" u JOIN "Call" c ON u.id = 'call:' || c.id
      WHERE u."organizationId" = ${scope.organizationId} AND ${inPeriod}`,
  ]);

  const nameOf = await employeeNames(scope, employees.map((e) => e.employeeId));
  const latencyOf = (rows: { key: string; p50: number | null; p95: number | null }[], key: string) => {
    const row = rows.find((r) => r.key === key);
    return { p50Ms: ms(row?.p50 ?? null), p95Ms: ms(row?.p95 ?? null) };
  };
  const toTotals = (t: Record<keyof CallTotals, number | null>): CallTotals => ({
    calls: t.calls ?? 0,
    connected: t.connected ?? 0,
    outbound: t.outbound ?? 0,
    outboundConnected: t.outboundConnected ?? 0,
    conversations: t.conversations ?? 0,
    interested: t.interested ?? 0,
    callback: t.callback ?? 0,
    avgTalkSec: t.avgTalkSec === null ? null : Math.round(t.avgTalkSec),
  });
  return {
    days,
    now: toTotals(now),
    before: toTotals(previous),
    leadStatuses: statuses
      .filter((s): s is { status: LeadStatus; count: number } => (LEAD_STATUSES as readonly string[]).includes(s.status))
      .sort((a, b) => b.count - a.count),
    heatmap,
    byEmployee: employees
      .map((e) => ({ ...e, name: nameOf(e.employeeId), ...latencyOf(employeeLatency, e.employeeId) }))
      .sort((a, b) => b.calls - a.calls),
    byProvider: providers.map((p) => ({ ...p, ...latencyOf(providerLatency, p.provider) })).sort((a, b) => b.calls - a.calls),
    latencyWeekly: weekly.map((w) => ({ week: w.week.toISOString().slice(0, 10), p50Ms: ms(w.p50), p95Ms: ms(w.p95) })),
    lineSpendUsd: spend.usd,
  };
}

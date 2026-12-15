// WhatsApp insights: sent, delivered, read, replied and failed from the outbound ChannelMessage log, by template.
import { prisma, Prisma } from "@workforce/database";
import { MAX_INSIGHT_DAYS, whatsappInsightsQuery, type WhatsAppInsights } from "@workforce/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "./auth.ts";

const DAY_MS = 86_400_000;

/** `to` is exclusive. Same-tenant only: the caller passes the verified scope. */
export async function whatsappInsights(scope: { organizationId: string; workspaceId: string }, from: Date, to: Date, employeeId?: string): Promise<WhatsAppInsights> {
  const who = employeeId ? Prisma.sql`AND m."employeeId" = ${employeeId}` : Prisma.empty;
  const base = Prisma.sql`m."organizationId" = ${scope.organizationId} AND m."workspaceId" = ${scope.workspaceId} AND m.channel = 'whatsapp'
    AND m.direction = 'OUTBOUND' AND m."createdAt" >= ${from} AND m."createdAt" < ${to} ${who}`;
  // Left us: SENT, DELIVERED, READ, or FAILED after the provider took it (it has its id).
  const SENT = Prisma.sql`(m.status IN ('SENT', 'DELIVERED', 'READ') OR (m.status = 'FAILED' AND m."providerMessageId" IS NOT NULL))`;
  const REPLIED = Prisma.sql`EXISTS (SELECT 1 FROM "ChannelMessage" i WHERE i."organizationId" = m."organizationId" AND i."channelId" = m."channelId"
    AND i.direction = 'INBOUND' AND i."from" = m."to" AND i."createdAt" > m."createdAt" AND i."createdAt" <= m."createdAt" + interval '24 hours')`;
  const [rows, errors] = await Promise.all([
    prisma.$queryRaw<{ template: string | null; sent: number; delivered: number; read: number; replied: number; failed: number }[]>`
      SELECT m.template, count(*) FILTER (WHERE ${SENT})::int AS sent,
             count(*) FILTER (WHERE m.status IN ('DELIVERED', 'READ'))::int AS delivered,
             count(*) FILTER (WHERE m.status = 'READ')::int AS read,
             count(*) FILTER (WHERE ${SENT} AND ${REPLIED})::int AS replied,
             count(*) FILTER (WHERE m.status = 'FAILED')::int AS failed
      FROM "ChannelMessage" m WHERE ${base} GROUP BY 1`,
    prisma.$queryRaw<{ error: string; count: number }[]>`
      SELECT coalesce(m.error, 'Unknown') AS error, count(*)::int AS count FROM "ChannelMessage" m
      WHERE ${base} AND m.status = 'FAILED' GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 5`,
  ]);
  const sum = (k: "sent" | "delivered" | "read" | "replied" | "failed") => rows.reduce((n, r) => n + r[k], 0);
  const sent = sum("sent");
  const rate = (n: number) => (sent === 0 ? 0 : n / sent);
  const [delivered, read, replied] = [sum("delivered"), sum("read"), sum("replied")];
  return {
    sent, delivered, read, replied, failed: sum("failed"),
    rates: { delivered: rate(delivered), read: rate(read), replied: rate(replied) },
    topErrors: errors,
    byTemplate: rows.flatMap(({ template, ...r }) => (template ? [{ template, ...r }] : [])).sort((a, b) => b.sent - a.sent),
  };
}

/** The range check shared by the dashboard and /v1 routes. */
export function insightRange(q: { from: string; to: string }) {
  const from = new Date(`${q.from}T00:00:00Z`);
  const to = new Date(`${q.to}T00:00:00Z`);
  if (to <= from) throw httpError(400, "`to` must be after `from`");
  if (to.getTime() - from.getTime() > MAX_INSIGHT_DAYS * DAY_MS) throw httpError(400, `At most ${MAX_INSIGHT_DAYS} days`);
  return { from, to };
}

export function whatsappInsightsRoutes(app: FastifyInstance, authenticate: Authenticate) {
  const { member, inWorkspace } = guards(authenticate);
  app.get("/workspaces/:workspaceId/whatsapp/insights", async (req) => {
    const { workspaceId } = z.object({ workspaceId: z.string().min(1) }).parse(req.params);
    const q = whatsappInsightsQuery.parse(req.query);
    const scope = await inWorkspace(member(req), workspaceId);
    const { from, to } = insightRange(q);
    return whatsappInsights(scope, from, to, q.employeeId);
  });
}

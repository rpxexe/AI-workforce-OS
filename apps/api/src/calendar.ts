// The built-in calendar's meetings (written by the calendar_book_meeting tool), for the dashboard's Calendar page.
import { prisma, type Prisma } from "@workforce/database";
import { calendarQuerySchema, type CalendarEventInfo } from "@workforce/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, type Authenticate } from "./auth.ts";
import { within } from "./employees.ts";
import { employeeNames } from "./quality.ts";

const params = z.object({ workspaceId: z.string().min(1) });

export function calendarRoutes(app: FastifyInstance, authenticate: Authenticate) {
  const { member, inWorkspace } = guards(authenticate);

  // Meetings starting in the range, earliest first. Members read; the calendar has no edits yet.
  app.get("/workspaces/:workspaceId/calendar", async (req): Promise<{ data: CalendarEventInfo[] }> => {
    const { workspaceId } = params.parse(req.params);
    const { from, to } = calendarQuerySchema.parse(req.query);
    return { data: await calendarEvents(await inWorkspace(member(req), workspaceId), from, to) };
  });
}

type Tenant = { organizationId: string; workspaceId: string };

/** Meetings starting in [from, to), earliest first (at most 1000). */
export const calendarEvents = (scope: Tenant, from: string, to: string) => eventsWhere(scope, { startsAt: { gte: new Date(from), lt: new Date(to) } });

/** One meeting of the workspace, or null. */
export const calendarEvent = async (scope: Tenant, id: string) => (await eventsWhere(scope, { id }))[0] ?? null;

async function eventsWhere(scope: Tenant, where: Prisma.CalendarEventWhereInput): Promise<CalendarEventInfo[]> {
  const rows = await prisma.calendarEvent.findMany({
    where: { ...within(scope), ...where },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
    take: 1000,
  });
  const customerIds = [...new Set(rows.map((r) => r.customerId).filter((id): id is string => id !== null))];
  const [nameOf, customers] = await Promise.all([
    employeeNames(within(scope), rows.map((r) => r.employeeId)),
    prisma.customer.findMany({
      where: { ...within(scope), id: { in: customerIds } },
      select: { id: true, externalId: true, profile: { select: { name: true } } },
    }),
  ]);
  const customerOf = new Map(customers.map((c) => [c.id, { id: c.id, name: c.profile?.name ?? c.externalId }]));
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    startsAt: r.startsAt.toISOString(),
    endsAt: r.endsAt.toISOString(),
    timezone: r.timezone,
    attendeeName: r.attendeeName,
    attendeeEmail: r.attendeeEmail,
    notes: r.notes,
    employee: { id: r.employeeId, name: nameOf(r.employeeId) },
    customer: (r.customerId && customerOf.get(r.customerId)) || null,
    conversationId: r.conversationId,
    canceledAt: r.canceledAt?.toISOString() ?? null,
    callbackPhone: r.callbackPhone,
    callbackStatus: r.callbackStatus,
    meetingUrl: r.meetingUrl,
  }));
}

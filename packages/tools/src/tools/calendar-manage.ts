import { prisma } from "@workforce/database";
import { toolConfigSchemas } from "@workforce/shared";
import { z } from "zod";
import { defineTool, ToolError, type ExternalEventRef, type ToolContext } from "../types.ts";
import { assertWorkingHours } from "./callback.ts";
import { busyTimes, localTime, reminderAt, slot, workingSlots, zonedTime } from "./calendar.ts";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM, 24-hour");
// 12 s: room for Google Calendar (sign-in, busy read, update) when the workspace has one connected.
const common = { retry: { attempts: 1, backoffMs: 0 }, timeoutMs: 12_000 } as const;
const scopeOf = (ctx: ToolContext<unknown>) => ({ organizationId: ctx.organizationId, workspaceId: ctx.workspaceId });

/** The booking's copy on an external calendar, or null when it has none. */
const externalRef = (e: { externalEventId: string | null; externalProvider: string | null }) =>
  e.externalEventId && e.externalProvider ? ({ provider: e.externalProvider, id: e.externalEventId } as ExternalEventRef) : null;

/** The customer's own live booking, by id or by local start time. Never another customer's. */
async function findOwn(ctx: ToolContext<unknown>, input: { eventId?: string; date?: string; time?: string }) {
  if (!ctx.customerId) throw new ToolError("This conversation has no identified customer");
  let startsAt: Date | undefined;
  if (!input.eventId) {
    if (!input.date || !input.time) throw new ToolError("Give the eventId, or the date and time of the booking");
    startsAt = zonedTime(input.date, input.time, ctx.timezone) ?? undefined;
    if (!startsAt) throw new ToolError(`${input.date} ${input.time} is not a valid time in ${ctx.timezone}`);
  }
  const event = await prisma.calendarEvent.findFirst({
    where: {
      workspaceId: ctx.workspaceId,
      organizationId: ctx.organizationId,
      customerId: ctx.customerId,
      canceledAt: null,
      ...(input.eventId ? { id: input.eventId } : { startsAt }),
    },
  });
  if (!event) throw new ToolError("No booking of this customer at that time");
  return event;
}

const lookup = {
  eventId: z.string().optional().describe("Id from the booking result"),
  date: date.optional().describe("Local date of the existing booking, when no eventId"),
  time: time.optional().describe("Local start time of the existing booking, when no eventId"),
};

export const calendarAvailabilityTool = defineTool({
  name: "calendar_check_availability",
  title: "Calendar: check availability",
  description:
    "List the free and busy times on one date in the company's local time. Use it before offering the customer a time, or when they ask what is open.",
  input: z.object({ date, durationMinutes: z.number().int().min(15).max(240).default(30) }),
  output: z.object({ date: z.string(), timezone: z.string(), busy: z.array(slot), free: z.array(slot) }),
  config: toolConfigSchemas.calendar_check_availability,
  permissions: ["calendar:read"],
  ...common,
  async execute(input, ctx) {
    const { timezone } = ctx;
    const from = zonedTime(input.date, "00:00", timezone);
    const to = zonedTime(input.date, "23:59", timezone);
    if (!from || !to) throw new ToolError(`${input.date} is not a valid date in ${timezone}`);
    const dayEnd = new Date(to.getTime() + 60_000);
    const busy = await busyTimes(ctx, from, dayEnd);
    // Clipped to the day: a Google event can start the day before or run past midnight.
    const hm = (at: Date) => localTime(at, timezone).slice(11);
    return {
      date: input.date,
      timezone,
      busy: busy.map((b) => ({ start: b.startsAt < from ? "00:00" : hm(b.startsAt), end: b.endsAt >= dayEnd ? "24:00" : hm(b.endsAt) })),
      free: ctx.workingHours ? workingSlots(input.date, ctx.workingHours, busy, input.durationMinutes) : [],
    };
  },
});

export const calendarRescheduleTool = defineTool({
  name: "calendar_reschedule",
  title: "Calendar: reschedule a booking",
  description:
    "Move the customer's existing booking to a new date and time (company local time). Identify the booking by eventId, or by its current date and time. If the new time is taken, the result lists the busy slots: offer another time.",
  input: z.object({ ...lookup, newDate: date, newTime: time }),
  output: z.discriminatedUnion("status", [
    z.object({ status: z.literal("rescheduled"), eventId: z.string(), start: z.string(), end: z.string(), timezone: z.string() }),
    z.object({ status: z.literal("conflict"), busy: z.array(slot), timezone: z.string() }),
  ]),
  config: toolConfigSchemas.calendar_reschedule,
  permissions: ["calendar:write"],
  ...common,
  async execute(input, ctx) {
    const event = await findOwn(ctx, input);
    const { timezone } = ctx;
    const startsAt = zonedTime(input.newDate, input.newTime, timezone);
    if (!startsAt) throw new ToolError(`${input.newDate} ${input.newTime} is not a valid time in ${timezone}`);
    if (startsAt.getTime() < Date.now()) throw new ToolError(`${input.newDate} ${input.newTime} (${timezone}) is in the past`);
    const endsAt = new Date(startsAt.getTime() + (event.endsAt.getTime() - event.startsAt.getTime()));
    if (event.callbackPhone) assertWorkingHours(ctx.workingHours, input.newDate, input.newTime, endsAt, timezone);
    const busy = await busyTimes(ctx, startsAt, endsAt, event.id);
    if (busy.length > 0)
      return { status: "conflict" as const, busy: busy.map((b) => ({ start: localTime(b.startsAt, timezone), end: localTime(b.endsAt, timezone) })), timezone };
    // Same reminder lead time as the original booking.
    const lead = event.reminderAt ? Math.round((event.startsAt.getTime() - event.reminderAt.getTime()) / 60_000) : 0;
    await prisma.calendarEvent.updateMany({
      where: { id: event.id, workspaceId: ctx.workspaceId, organizationId: ctx.organizationId },
      data: { startsAt, endsAt, timezone, reminderAt: reminderAt(startsAt, event.attendeeEmail ?? undefined, lead), reminderSentAt: null },
    });
    const ref = externalRef(event);
    if (ref) {
      const moved = await ctx.services?.calendar?.move(scopeOf(ctx), ref, startsAt, endsAt);
      if (moved === "lost" || (moved && (moved.id !== ref.id || moved.provider !== ref.provider)))
        await prisma.calendarEvent.updateMany({
          where: { id: event.id, workspaceId: ctx.workspaceId, organizationId: ctx.organizationId },
          data: moved === "lost" ? { externalEventId: null, externalProvider: null } : { externalEventId: moved.id, externalProvider: moved.provider },
        });
    }
    return { status: "rescheduled" as const, eventId: event.id, start: localTime(startsAt, timezone), end: localTime(endsAt, timezone), timezone };
  },
});

export const calendarCancelTool = defineTool({
  name: "calendar_cancel",
  title: "Calendar: cancel a booking",
  description: "Cancel the customer's existing booking. Identify it by eventId, or by its date and time (company local time). Confirm with the customer first.",
  input: z.object(lookup),
  output: z.object({ status: z.literal("canceled"), eventId: z.string(), start: z.string(), timezone: z.string() }),
  config: toolConfigSchemas.calendar_cancel,
  permissions: ["calendar:write"],
  ...common,
  async execute(input, ctx) {
    const event = await findOwn(ctx, input);
    await prisma.calendarEvent.updateMany({
      where: { id: event.id, workspaceId: ctx.workspaceId, organizationId: ctx.organizationId },
      data: { canceledAt: new Date(), reminderAt: null },
    });
    const ref = externalRef(event);
    if (ref) await ctx.services?.calendar?.cancel(scopeOf(ctx), ref);
    return { status: "canceled" as const, eventId: event.id, start: localTime(event.startsAt, event.timezone), timezone: event.timezone };
  },
});

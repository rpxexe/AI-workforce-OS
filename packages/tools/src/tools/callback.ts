import { prisma } from "@workforce/database";
import { toolConfigSchemas } from "@workforce/shared";
import { z } from "zod";
import { customerPhone } from "../recipient.ts";
import { defineTool, ToolError, type ToolContext } from "../types.ts";
import { localTime, workingSlots, zonedTime } from "./calendar.ts";

export const CALLBACK_MINUTES = 15;

/** The callback must start and end inside one working-hours slot of its day. */
export function assertWorkingHours(workingHours: ToolContext<unknown>["workingHours"], date: string, time: string, endsAt: Date, timezone: string) {
  // shortcut: with no working hours set the employee is treated as always available
  if (!workingHours) return;
  const end = localTime(endsAt, timezone);
  const inside = end.slice(0, 10) === date && workingSlots(date, workingHours, [], CALLBACK_MINUTES).some((s) => s.start <= time && s.end >= end.slice(11));
  if (!inside) throw new ToolError("That time is outside working hours: offer a time inside them");
}

export const callbackTool = defineTool({
  name: "schedule_callback",
  title: "Call: schedule a callback",
  description:
    "Schedule a phone call back to the current customer at a date and time in the company's local time, within working hours. The number is chosen for you. If the number comes from the customer's profile rather than the call, read it back and get their confirmation before using this. Use it when the customer asks to be called later.",
  input: z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM, 24-hour"),
    reason: z.string().trim().min(1).max(300),
  }),
  // `to` must stay in the output: the executor stores it and customerPhone reads it for the one-number-per-conversation rule.
  output: z.object({ eventId: z.string(), to: z.string(), verified: z.boolean(), start: z.string(), timezone: z.string() }),
  config: toolConfigSchemas.schedule_callback,
  permissions: ["call:schedule"],
  retry: { attempts: 1, backoffMs: 0 },
  timeoutMs: 5_000,
  async execute({ date, time, reason }, ctx) {
    const { timezone } = ctx;
    const { to, verified } = await customerPhone(ctx, "schedule_callback");
    const startsAt = zonedTime(date, time, timezone);
    if (!startsAt) throw new ToolError(`${date} ${time} is not a valid time in ${timezone}`);
    if (startsAt.getTime() < Date.now()) throw new ToolError(`${date} ${time} (${timezone}) is in the past`);
    const endsAt = new Date(startsAt.getTime() + CALLBACK_MINUTES * 60_000);
    assertWorkingHours(ctx.workingHours, date, time, endsAt, timezone);
    const clash = await prisma.calendarEvent.findFirst({
      where: { workspaceId: ctx.workspaceId, canceledAt: null, startsAt: { lt: endsAt }, endsAt: { gt: startsAt } },
      orderBy: { startsAt: "asc" },
    });
    if (clash) throw new ToolError(`${date} ${time} (${timezone}) clashes with a booking at ${localTime(clash.startsAt, timezone)}: offer another time`);
    const event = await prisma.calendarEvent.create({
      data: {
        organizationId: ctx.organizationId,
        workspaceId: ctx.workspaceId,
        employeeId: ctx.employeeId,
        customerId: ctx.customerId,
        conversationId: ctx.conversationId,
        title: `Callback: ${reason}`,
        startsAt,
        endsAt,
        timezone,
        notes: reason,
        callbackPhone: to,
      },
    });
    return { eventId: event.id, to, verified, start: localTime(startsAt, timezone), timezone };
  },
});

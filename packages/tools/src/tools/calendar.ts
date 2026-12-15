import { prisma } from "@workforce/database";
import { toolConfigSchemas } from "@workforce/shared";
import { z } from "zod";
import { defineTool, ToolError, type ToolContext } from "../types.ts";

/** Milliseconds between `timeZone`'s wall clock and UTC at instant `at`. */
const offsetMs = (at: Date, timeZone: string) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second")) - at.getTime();
};

/** "2026-11-18 15:00" in `timeZone`. */
export const localTime = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short", timeStyle: "short" }).format(at);

/** The instant a wall-clock date and time in `timeZone` refers to, or null if that time does not exist there. */
export function zonedTime(date: string, time: string, timeZone: string) {
  const wall = new Date(`${date}T${time}:00Z`);
  if (Number.isNaN(wall.getTime())) return null;
  // Twice, so a guess on the wrong side of a daylight-saving change corrects itself.
  let at = new Date(wall.getTime() - offsetMs(wall, timeZone));
  at = new Date(wall.getTime() - offsetMs(at, timeZone));
  // Rejects dates like 2026-02-30 and times skipped by daylight saving.
  return localTime(at, timeZone) === `${date} ${time}` ? at : null;
}

export const slot = z.object({ start: z.string(), end: z.string() });

const DAY_INDEX = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** Working-hours gaps on `date` (local) that no busy interval touches and that are at least `minutes` long, as HH:MM pairs. */
export function workingSlots(
  date: string,
  hours: { timezone: string; days: { day: string; enabled: boolean; start: string; end: string }[] },
  busy: { startsAt: Date; endsAt: Date }[],
  minutes: number,
) {
  const noon = zonedTime(date, "12:00", hours.timezone);
  if (!noon) return [];
  const dayName = DAY_INDEX[new Date(`${date}T00:00:00Z`).getUTCDay()];
  const day = hours.days.find((d) => d.day === dayName);
  if (!day?.enabled) return [];
  const open = zonedTime(date, day.start, hours.timezone);
  const close = zonedTime(date, day.end, hours.timezone);
  if (!open || !close) return [];
  const free: { start: string; end: string }[] = [];
  const hm = (at: Date) => localTime(at, hours.timezone).slice(11);
  let cursor = open.getTime();
  const gap = (to: number) => {
    if (to - cursor >= minutes * 60_000) free.push({ start: hm(new Date(cursor)), end: hm(new Date(to)) });
  };
  for (const b of [...busy].sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime())) {
    if (b.endsAt.getTime() <= cursor) continue;
    if (b.startsAt.getTime() >= close.getTime()) break;
    gap(b.startsAt.getTime());
    cursor = Math.max(cursor, b.endsAt.getTime());
  }
  gap(close.getTime());
  return free;
}

/** When to remind the attendee, or null: no email, reminders off, or the reminder time already passed. */
export function reminderAt(startsAt: Date, email: string | undefined, minutes: number, now = Date.now()) {
  if (!email || minutes <= 0) return null;
  const at = startsAt.getTime() - minutes * 60_000;
  return at > now ? new Date(at) : null;
}

/**
 * Busy times overlapping [from, to), earliest first: the built-in calendar's live bookings (except `except`) and the
 * workspace's connected Google Calendar (none when not connected or when Google fails).
 */
export async function busyTimes(ctx: ToolContext<unknown>, from: Date, to: Date, except?: string) {
  const scope = { organizationId: ctx.organizationId, workspaceId: ctx.workspaceId };
  const [own, external] = await Promise.all([
    prisma.calendarEvent.findMany({
      where: { workspaceId: ctx.workspaceId, canceledAt: null, startsAt: { lt: to }, endsAt: { gt: from }, ...(except ? { id: { not: except } } : {}) },
      select: { startsAt: true, endsAt: true },
    }),
    ctx.services?.calendar?.busy(scope, from, to) ?? [],
  ]);
  return [...own, ...external].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

export const calendarTool = defineTool({
  name: "calendar_book_meeting",
  title: "Calendar: book meetings",
  description:
    "Book a meeting with the customer in the company calendar. Use it when the customer asks to book, schedule or set up a meeting or call. Give the date and time in the company's local time, worked out from the current date in your instructions (\"tomorrow at 3 PM\" is tomorrow's date and 15:00). If the time is taken, the result lists the busy slots: offer the customer another time. If the result has a meetingUrl (a Google Meet link), give it to the customer.",
  input: z.object({
    title: z.string().trim().min(1).max(200).describe("Short title, e.g. 'Enterprise plan demo with Rahul'"),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").describe("Local date, YYYY-MM-DD"),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM, 24-hour").describe("Local start time, HH:MM, 24-hour"),
    durationMinutes: z.number().int().min(15).max(240).default(30),
    attendeeName: z.string().trim().max(200).optional(),
    attendeeEmail: z.email().optional(),
    notes: z.string().trim().max(2000).optional(),
  }),
  output: z.discriminatedUnion("status", [
    z.object({ status: z.literal("booked"), eventId: z.string(), start: z.string(), end: z.string(), timezone: z.string(), meetingUrl: z.string().optional() }),
    z.object({ status: z.literal("conflict"), busy: z.array(slot), timezone: z.string() }),
  ]),
  config: toolConfigSchemas.calendar_book_meeting,
  permissions: ["calendar:write"],
  // Room for Google Calendar (sign-in, busy read, copy) when the workspace has one connected.
  timeoutMs: 12_000,
  // Not repeated: a retry after a timeout could book twice.
  retry: { attempts: 1, backoffMs: 0 },

  async execute(input, ctx) {
    const { timezone } = ctx;
    const startsAt = zonedTime(input.date, input.time, timezone);
    if (!startsAt) throw new ToolError(`${input.date} ${input.time} is not a valid time in ${timezone}`);
    if (startsAt.getTime() < Date.now()) throw new ToolError(`${input.date} ${input.time} (${timezone}) is in the past`);
    const endsAt = new Date(startsAt.getTime() + input.durationMinutes * 60_000);

    // shortcut: two bookings for the same slot at the same instant can both pass this check; add an exclusion constraint when a real calendar is not used instead
    const busy = await busyTimes(ctx, startsAt, endsAt);
    if (busy.length > 0)
      return {
        status: "conflict" as const,
        busy: busy.map((b) => ({ start: localTime(b.startsAt, timezone), end: localTime(b.endsAt, timezone) })),
        timezone,
      };

    const event = await prisma.calendarEvent.create({
      data: {
        organizationId: ctx.organizationId,
        workspaceId: ctx.workspaceId,
        employeeId: ctx.employeeId,
        customerId: ctx.customerId,
        conversationId: ctx.conversationId,
        title: input.title,
        startsAt,
        endsAt,
        timezone,
        attendeeName: input.attendeeName,
        attendeeEmail: input.attendeeEmail,
        notes: input.notes,
        // The attendee gets a reminder email before the meeting (sent by the meeting-reminders sweep), if there is time.
        reminderAt: reminderAt(startsAt, input.attendeeEmail, ctx.config.reminderMinutes),
      },
    });
    const copy = await ctx.services?.calendar?.push(
      { organizationId: ctx.organizationId, workspaceId: ctx.workspaceId },
      { id: event.id, title: input.title, notes: input.notes, attendee: [input.attendeeName, input.attendeeEmail].filter(Boolean).join(", ") || null, attendeeEmail: input.attendeeEmail, timezone, startsAt, endsAt },
    );
    if (copy)
      await prisma.calendarEvent.updateMany({
        where: { id: event.id, workspaceId: ctx.workspaceId, organizationId: ctx.organizationId },
        data: { externalEventId: copy.ref.id, externalProvider: copy.ref.provider, meetingUrl: copy.meetingUrl },
      });
    return {
      status: "booked" as const,
      eventId: event.id,
      start: localTime(startsAt, timezone),
      end: localTime(endsAt, timezone),
      timezone,
      ...(copy?.meetingUrl ? { meetingUrl: copy.meetingUrl } : {}),
    };
  },
});

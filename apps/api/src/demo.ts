// The public Book a demo page (/demo): free slots, the booking itself (no account), and the list platform admins read.
// The team and the visitor are emailed through the platform's Resend (test mode without it: logged, not sent).
import { prisma } from "@workforce/database";
import { DEMO_SLOT_MINUTES, demoRequestSchemaFor, type DemoBooked, type DemoRequest, type DemoSlots } from "@workforce/shared";
import type { Mailer } from "@workforce/tools";
import type { FastifyInstance, FastifyBaseLogger } from "fastify";
import { httpError } from "./auth.ts";
import { demoConfirmationEmail, demoTeamEmail } from "./email-templates.ts";
import type { DemoCalendar } from "./google-calendar.ts";
import { platformAdmin } from "./platform/auth.ts";
import type { Counter } from "./shared.ts";

const HOUR_MS = 3_600_000;
// shortcut: fixed team hours (weekdays 10:00 to 18:00 in DEMO_TIMEZONE); move to platform settings if they need changing.
const OPEN_HOUR = 10;
const CLOSE_HOUR = 18;
const DAYS_AHEAD = 14;
const LEAD_MS = 2 * HOUR_MS;
const BOOKINGS_PER_HOUR = 5;

/** How far `timeZone` is ahead of UTC at instant `t`, in ms. */
const offsetMs = (t: number, timeZone: string) => {
  const p: Record<string, number> = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(t)
      .map((x) => [x.type, Number(x.value)]),
  );
  return Date.UTC(p.year!, p.month! - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000;
};

/** The instant a wall-clock time in `timeZone` happens (checked twice, for days the offset changes). */
const zoned = (y: number, m: number, d: number, h: number, min: number, timeZone: string) => {
  const wall = Date.UTC(y, m, d, h, min);
  const first = wall - offsetMs(wall, timeZone);
  return wall - offsetMs(first, timeZone);
};

/** Every bookable slot start from `now` on, minus the taken ones: weekdays, team hours, at least two hours ahead. */
export function demoSlots(now: Date, timeZone: string, taken: Set<number> = new Set()): Date[] {
  const today = new Date(now.getTime() + offsetMs(now.getTime(), timeZone)); // its UTC fields are the team's calendar date
  const out: Date[] = [];
  for (let i = 0; i < DAYS_AHEAD; i++) {
    const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + i));
    if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
    for (let min = OPEN_HOUR * 60; min < CLOSE_HOUR * 60; min += DEMO_SLOT_MINUTES) {
      const t = zoned(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), Math.floor(min / 60), min % 60, timeZone);
      if (t >= now.getTime() + LEAD_MS && !taken.has(t)) out.push(new Date(t));
    }
  }
  return out;
}

type Row = Awaited<ReturnType<typeof prisma.demoRequest.findFirstOrThrow>>;
const toDemoRequest = (r: Row): DemoRequest => ({
  id: r.id,
  name: r.name,
  email: r.email,
  company: r.company,
  phone: r.phone,
  teamSize: r.teamSize,
  useCase: r.useCase,
  startsAt: r.startsAt.toISOString(),
  timezone: r.timezone,
  meetingUrl: r.meetingUrl,
  calendarUrl: r.calendarUrl,
  createdAt: r.createdAt.toISOString(),
});

export function demoRoutes(
  app: FastifyInstance,
  deps: {
    count: Counter;
    mailer: Mailer;
    /** The team's Google Calendar (google-calendar.ts); null when not connected: bookings then have no Meet link. */
    calendar: DemoCalendar | null;
    timeZone: string;
    /** Refuse personal mailboxes (Gmail, Yahoo…); DEMO_REQUIRE_WORK_EMAIL=true. Off while testing with personal addresses. */
    workEmailOnly: boolean;
    notifyEmail: string | null;
    dashboardOrigin: string;
    /** Demos the team can run at the same time (DEMO_SLOT_CAPACITY); a slot leaves the list once that many book it. */
    capacity: number;
    log: FastifyBaseLogger;
  },
) {
  const { count, mailer, calendar, timeZone, workEmailOnly, notifyEmail, dashboardOrigin, capacity, log } = deps;
  const schema = demoRequestSchemaFor({ workEmailOnly });

  app.get("/demo/slots", async (): Promise<DemoSlots> => {
    const now = new Date();
    const booked = await prisma.demoRequest.groupBy({ by: ["startsAt"], where: { startsAt: { gte: now } }, _count: { _all: true } });
    const full = new Set(booked.filter((b) => b._count._all >= capacity).map((b) => b.startsAt.getTime()));
    return { timezone: timeZone, workEmailOnly, slots: demoSlots(now, timeZone, full).map((d) => d.toISOString()) };
  });

  /** The event on the team calendar, with a Meet link. A failure is logged and the booking stands without one. */
  const addToCalendar = async (row: Row): Promise<Row> => {
    if (!calendar) return row;
    try {
      const event = await calendar.createEvent({
        requestId: row.id,
        title: `Avoxbot demo: ${row.company}`,
        description: [
          `${row.name} <${row.email}>`,
          row.phone ? `Phone: ${row.phone}` : null,
          `Company: ${row.company} (${row.teamSize} people)`,
          `Their time zone: ${row.timezone}`,
          row.useCase ? `\nWants to see:\n${row.useCase}` : null,
        ]
          .filter(Boolean)
          .join("\n"),
        startsAt: row.startsAt,
        endsAt: new Date(row.startsAt.getTime() + DEMO_SLOT_MINUTES * 60_000),
      });
      return await prisma.demoRequest.update({ where: { id: row.id }, data: { calendarEventId: event.eventId, calendarUrl: event.calendarUrl, meetingUrl: event.meetingUrl } });
    } catch (err) {
      log.error({ err, demoRequestId: row.id }, "Demo could not be added to Google Calendar");
      return row;
    }
  };

  app.post("/demo/requests", async (req, reply) => {
    const { website, phone, useCase, startsAt: iso, ...input } = schema.parse(req.body);
    if (website) return reply.code(201).send({ startsAt: iso, meetingUrl: null } satisfies DemoBooked); // a bot: looks booked, nothing saved
    const { count: used } = await count(`demo:${req.ip}`, HOUR_MS);
    if (used > BOOKINGS_PER_HOUR) throw httpError(429, "Too many bookings from your network; try again in an hour");
    const startsAt = new Date(iso);
    if (!demoSlots(new Date(), timeZone).some((s) => s.getTime() === startsAt.getTime())) throw httpError(400, "That time is not available; pick another one");
    // The lock (keyed on the start) makes count-then-insert atomic, so parallel bookings cannot overfill a slot.
    let row = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BigInt(startsAt.getTime())})`;
      if ((await tx.demoRequest.count({ where: { startsAt } })) >= capacity) return null;
      return tx.demoRequest.create({ data: { ...input, phone: phone || null, useCase: useCase || null, startsAt, ip: req.ip } });
    });
    if (!row) throw httpError(409, "Someone just booked that time; pick another one");
    row = await addToCalendar(row);
    // shortcut: sent inline, not as a retried job; a failed send is logged and the booking still stands (it is in the platform list).
    const booking = { ...row, minutes: DEMO_SLOT_MINUTES };
    const emails = [
      { to: row.email, ...demoConfirmationEmail({ ...booking, contactEmail: notifyEmail }), idempotencyKey: `demo:${row.id}:visitor` },
      ...(notifyEmail
        ? [{ to: notifyEmail, ...demoTeamEmail({ ...booking, teamTimezone: timeZone, adminUrl: `${dashboardOrigin}/platform/demo-requests`, calendarUrl: row.calendarUrl }), idempotencyKey: `demo:${row.id}:team` }]
        : []),
    ];
    void Promise.all(
      emails.map((e) =>
        mailer
          .send(e)
          .then(({ testMode }) => testMode && log.info({ to: e.to, subject: e.subject }, "Demo email (test mode, not sent)"))
          .catch((err: unknown) => log.error({ err, demoRequestId: row.id }, "Demo email could not be sent")),
      ),
    );
    if (!notifyEmail) log.warn({ demoRequestId: row.id }, "DEMO_NOTIFY_EMAIL is not set: the team is not emailed about demos");
    return reply.code(201).send({ startsAt: row.startsAt.toISOString(), meetingUrl: row.meetingUrl } satisfies DemoBooked);
  });

  app.get("/platform/demo-requests", async (req): Promise<DemoRequest[]> => {
    await platformAdmin(req);
    const rows = await prisma.demoRequest.findMany({ orderBy: { startsAt: "desc" }, take: 500 });
    return rows.map(toDemoRequest);
  });
}

export const demoTimeZoneFromEnv = () => process.env.DEMO_TIMEZONE || "Asia/Kolkata";
export const demoCapacityFromEnv = () => Math.max(1, Math.floor(Number(process.env.DEMO_SLOT_CAPACITY)) || 1);

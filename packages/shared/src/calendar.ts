// The built-in calendar: meetings the calendar_book_meeting tool booked, shown on the dashboard's Calendar page.
import { z } from "zod";

/** `GET /workspaces/:id/calendar`: meetings starting in [from, to), at most 62 days. */
export const calendarQuerySchema = z
  .object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) })
  .refine((q) => new Date(q.to) > new Date(q.from), { message: "`to` must be after `from`", path: ["to"] })
  .refine((q) => new Date(q.to).getTime() - new Date(q.from).getTime() <= 62 * 86_400_000, { message: "At most 62 days at a time", path: ["to"] });

export type CalendarEventInfo = {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  /** The employee's time zone the meeting was booked in. */
  timezone: string;
  attendeeName: string | null;
  attendeeEmail: string | null;
  notes: string | null;
  employee: { id: string; name: string };
  customer: { id: string; name: string } | null;
  conversationId: string | null;
  canceledAt: string | null;
  callbackPhone: string | null;
  /** placed or failed once the sweep has handled a callback; null before. */
  callbackStatus: string | null;
};

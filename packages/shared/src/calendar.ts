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
  /** The Google Meet link, when the booking was copied to the workspace's Google Calendar. */
  meetingUrl: string | null;
};

/** `GET /workspaces/:id/calendar/google`: the workspace's Google Calendar connection. */
export type GoogleCalendarStatus = {
  /** False when the server has no Google OAuth client (GOOGLE_CALENDAR_CLIENT_ID/_SECRET) or no AI_CREDENTIALS_KEY. */
  available: boolean;
  connection: { email: string; connectedAt: string; lastError: string | null; lastErrorAt: string | null } | null;
};

/** `POST /calendar/google/finish`: what Google sent back to the dashboard's Calendar page. */
export const googleCalendarFinishSchema = z.object({ code: z.string().min(1).max(2000), state: z.string().min(1).max(2000) });

/** `POST /workspaces/:id/calendar/external`: connect a Cal.com or Calendly account with its API key or token. */
export const externalCalendarConnectSchema = z.object({ provider: z.enum(["calcom", "calendly"]), token: z.string().trim().min(10).max(500) });
/** `PATCH /workspaces/:id/calendar/external`: the event type bookings are made on. */
export const externalCalendarEventTypeSchema = z.object({ eventTypeId: z.string().min(1) });

/** `GET /workspaces/:id/calendar/external`: the workspace's Cal.com or Calendly connection (never the token). */
export type ExternalCalendarStatus = {
  connection: {
    provider: "calcom" | "calendly";
    label: string;
    eventType: { id: string; name: string } | null;
    connectedAt: string;
    lastError: string | null;
    lastErrorAt: string | null;
  } | null;
};

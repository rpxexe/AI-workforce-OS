// Cal.com API v2 over plain fetch. Docs: https://cal.com/docs/api-reference/v2/bookings/get-all-bookings (also .../create-a-booking, .../reschedule-a-booking, .../cancel-a-booking, .../event-types/get-all-event-types, .../me/get-my-profile)
import type { CalendarAdapter } from "./calendar-sync.ts";
import { CalendarError } from "./google-calendar.ts";

const API = "https://api.cal.com/v2";
const TIMEOUT_MS = 8000;
// cal-api-version is per endpoint (the docs say an older behaviour applies without it).
const V = { bookingsList: "2026-05-01", bookings: "2026-02-25", eventTypes: "2026-06-12", me: "2024-08-13" };

export function calComCalendar(o: { apiKey: string; eventTypeId: string | null; fetch?: typeof fetch }) {
  const fetcher = o.fetch ?? fetch;
  const call = async <T>(method: string, path: string, version: string, json?: unknown): Promise<T> => {
    const res = await fetcher(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${o.apiKey}`, "cal-api-version": version, ...(json ? { "content-type": "application/json" } : {}) },
      body: json ? JSON.stringify(json) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } | string; message?: string };
    if (!res.ok) {
      const e = body.error;
      throw new CalendarError(`Cal.com refused: ${(typeof e === "string" ? e : e?.message) ?? body.message ?? res.status}`, res.status === 401);
    }
    return body;
  };

  const adapter: CalendarAdapter = {
    provider: "calcom",
    async busy(from, to) {
      // afterStart/beforeEnd are the only range filters, and they drop bookings that straddle an edge: widen by a day, keep the overlaps.
      const q = new URLSearchParams({ status: "upcoming", afterStart: new Date(from.getTime() - 86_400_000).toISOString(), beforeEnd: new Date(to.getTime() + 86_400_000).toISOString() });
      // shortcut: first page only (default page size), follow pagination.nextCursor if a range ever holds more bookings
      const body = await call<{ data?: { uid: string; start: string; end: string }[] }>("GET", `/bookings?${q}`, V.bookingsList);
      return (body.data ?? []).map((b) => ({ startsAt: new Date(b.start), endsAt: new Date(b.end), id: b.uid })).filter((b) => b.endsAt > from && b.startsAt < to);
    },
    async create(e) {
      if (!o.eventTypeId || !e.attendeeEmail) return null;
      const body = await call<{ data?: { uid?: string; meetingUrl?: string | null; location?: string | null } }>("POST", "/bookings", V.bookings, {
        start: e.startsAt.toISOString(),
        eventTypeId: Number(o.eventTypeId),
        attendee: { name: e.attendee ?? e.attendeeEmail, email: e.attendeeEmail, timeZone: e.timezone },
        metadata: { workforceEventId: e.id },
      });
      const b = body.data;
      if (!b?.uid) throw new CalendarError("Cal.com returned no booking");
      return { id: b.uid, meetingUrl: b.meetingUrl ?? (b.location?.startsWith("http") ? b.location : null) };
    },
    async move(id, startsAt) {
      const body = await call<{ data?: { uid?: string } }>("POST", `/bookings/${encodeURIComponent(id)}/reschedule`, V.bookings, { start: startsAt.toISOString() });
      if (!body.data?.uid) throw new CalendarError("Cal.com returned no booking");
      return body.data.uid;
    },
    async cancel(id) {
      await call("POST", `/bookings/${encodeURIComponent(id)}/cancel`, V.bookings, {});
    },
  };

  return {
    ...adapter,
    async me() {
      const { data } = await call<{ data?: { username?: string | null; email?: string } }>("GET", "/me", V.me);
      return { label: data?.username || data?.email || "Cal.com account" };
    },
    async eventTypes() {
      const { data } = await call<{ data?: { id: number; title: string }[] }>("GET", "/event-types", V.eventTypes);
      return (data ?? []).map((t) => ({ id: String(t.id), name: t.title }));
    },
  };
}

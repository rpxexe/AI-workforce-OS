// Calendly API v2 over plain fetch. Docs: https://developer.calendly.com/api-docs (OpenAPI: https://developer.calendly.com/openapi/calendly-api.yaml): users/me, event_types, user_busy_times, Scheduling API POST /invitees, scheduled_events/{uuid}/cancellation
import type { CalendarAdapter } from "./calendar-sync.ts";
import { CalendarError } from "./google-calendar.ts";

const API = "https://api.calendly.com";
const TIMEOUT_MS = 8000;
const WEEK_MS = 7 * 86_400_000;
const uuidOf = (uri: string) => uri.split("/").pop() ?? uri;

export function calendlyCalendar(o: { token: string; userUri: string | null; eventTypeUri: string | null; fetch?: typeof fetch }) {
  const fetcher = o.fetch ?? fetch;
  const call = async <T>(method: string, path: string, json?: unknown): Promise<T> => {
    const res = await fetcher(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${o.token}`, ...(json ? { "content-type": "application/json" } : {}) },
      body: json ? JSON.stringify(json) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as T & { message?: string; title?: string };
    if (!res.ok) {
      if (res.status === 403 && path === "/invitees") throw new CalendarError("Your Calendly plan cannot book through the API: busy times only", false, "expected");
      throw new CalendarError(`Calendly refused: ${body.message ?? body.title ?? res.status}`, res.status === 401);
    }
    return body;
  };
  const me = async () => {
    const { resource } = await call<{ resource: { uri: string; name?: string; email?: string } }>("GET", "/users/me");
    return { label: resource.email || resource.name || "Calendly account", userUri: resource.uri };
  };
  const userUri = async () => o.userUri ?? (await me()).userUri;

  type Booking = Parameters<CalendarAdapter["create"]>[0];
  const create = async (e: Pick<Booking, "attendee" | "attendeeEmail" | "timezone" | "startsAt">) => {
    if (!o.eventTypeUri || !e.attendeeEmail) return null;
    const body = await call<{ resource?: { event?: string } }>("POST", "/invitees", {
      event_type: o.eventTypeUri,
      start_time: e.startsAt.toISOString(),
      invitee: { name: e.attendee ?? e.attendeeEmail, email: e.attendeeEmail, timezone: e.timezone },
    });
    if (!body.resource?.event) throw new CalendarError("Calendly returned no event");
    const id = uuidOf(body.resource.event);
    // The booking response carries no meeting link: read it from the event, best effort.
    const meetingUrl = await call<{ resource?: { location?: { join_url?: string } } }>("GET", `/scheduled_events/${id}`)
      .then((r) => r.resource?.location?.join_url ?? null)
      .catch(() => null);
    return { id, meetingUrl };
  };

  const adapter: CalendarAdapter = {
    provider: "calendly",
    async busy(from, to) {
      const user = await userUri();
      // The API refuses a range over 7 days and a start in the past.
      // Windows run in parallel so the total stays within one request timeout.
      const windows: Promise<{ startsAt: Date; endsAt: Date; id?: string }[]>[] = [];
      for (let t = Math.max(from.getTime(), Date.now()); t < to.getTime(); t += WEEK_MS) {
        const q = new URLSearchParams({ user, start_time: new Date(t).toISOString(), end_time: new Date(Math.min(t + WEEK_MS, to.getTime())).toISOString() });
        windows.push(
          call<{ collection?: { start_time: string; end_time: string; event?: { uri: string } }[] }>("GET", `/user_busy_times?${q}`).then(({ collection = [] }) =>
            collection.map((b) => ({ startsAt: new Date(b.start_time), endsAt: new Date(b.end_time), ...(b.event?.uri ? { id: uuidOf(b.event.uri) } : {}) })),
          ),
        );
      }
      return (await Promise.all(windows)).flat();
    },
    create: (e) => create(e),
    // Calendly cannot reschedule over the API: read the invitee, cancel, book again.
    async move(id, startsAt) {
      const { collection = [] } = await call<{ collection?: { name?: string; email: string; timezone?: string }[] }>("GET", `/scheduled_events/${id}/invitees?count=1`);
      const who = collection[0];
      if (!who || !o.eventTypeUri) throw new CalendarError("Calendly booking cannot be moved: invitee or event type unknown");
      await adapter.cancel(id);
      try {
        const made = await create({ attendee: who.name, attendeeEmail: who.email, timezone: who.timezone ?? "UTC", startsAt });
        if (!made) throw new CalendarError("Calendly booking could not be moved");
        return made.id;
      } catch (err) {
        throw new CalendarError(`Calendly cancelled the old booking but could not book the new time: ${err instanceof Error ? err.message : "unknown error"}`, false, "lost");
      }
    },
    async cancel(id) {
      await call("POST", `/scheduled_events/${encodeURIComponent(id)}/cancellation`, {});
    },
  };

  return {
    ...adapter,
    me,
    async eventTypes() {
      const q = new URLSearchParams({ user: await userUri(), active: "true" });
      const { collection = [] } = await call<{ collection?: { uri: string; name: string }[] }>("GET", `/event_types?${q}`);
      return collection.map((t) => ({ id: t.uri, name: t.name }));
    },
  };
}

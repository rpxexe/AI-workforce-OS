// Google Calendar over plain fetch (no SDK), signed in as one Google account through an OAuth refresh token (works for
// Gmail and Workspace calendars, and lets Google create Meet links, which service accounts cannot without domain-wide
// delegation). Used for demo bookings (the team's calendar, from .env) and for workspaces' own calendars
// (calendar-sync.ts). No attendees and sendUpdates=none: Google sends no email; people get only our own emails.
import { zonedTime } from "@workforce/tools";

export type CalendarEvent = { eventId: string; meetingUrl: string | null; calendarUrl: string | null };
export type NewEvent = {
  requestId: string;
  title: string;
  description: string;
  startsAt: Date;
  endsAt: Date;
  /** Our own event id, stored on the Google copy so busy reads can leave our own events out. */
  workforceEventId?: string;
};
export type DemoCalendar = { createEvent(e: NewEvent): Promise<CalendarEvent> };
export type GoogleCalendar = DemoCalendar & {
  /** Busy times in [from, to): events that block time, minus the ones we put there (they are in our own calendar). */
  busy(from: Date, to: Date): Promise<{ startsAt: Date; endsAt: Date }[]>;
  moveEvent(eventId: string, startsAt: Date, endsAt: Date): Promise<void>;
  deleteEvent(eventId: string): Promise<void>;
};

type Config = { clientId: string; clientSecret: string; refreshToken: string; calendarId: string };
type Fetch = typeof fetch;
const TIMEOUT_MS = 4000;
const API = "https://www.googleapis.com/calendar/v3";

/** A calendar provider's own refusal (any adapter), with its message (never a token). `revoked`: the refresh token no longer works. */
export class CalendarError extends Error {
  revoked: boolean;
  /** `lost`: the old booking is gone and the new one failed. `expected`: how this account is set up (not an alert). */
  kind?: "lost" | "expected";
  constructor(message: string, revoked = false, kind?: "lost" | "expected") {
    super(message);
    this.revoked = revoked;
    this.kind = kind;
  }
}

type GoogleEvent = {
  status?: string;
  transparency?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  attendees?: { self?: boolean; responseStatus?: string }[];
  extendedProperties?: { private?: Record<string, string> };
};

export function googleCalendar(config: Config, fetcher: Fetch = fetch): GoogleCalendar {
  let token: { value: string; expiresAt: number } | null = null;

  const accessToken = async () => {
    if (token && token.expiresAt > Date.now() + 60_000) return token.value;
    const res = await fetcher("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", client_id: config.clientId, client_secret: config.clientSecret, refresh_token: config.refreshToken }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
    if (!res.ok || !body.access_token)
      throw body.error === "invalid_grant"
        ? new CalendarError("Google access was removed or has expired: connect Google Calendar again", true)
        : new CalendarError(`Google sign-in failed: ${body.error ?? res.status}`);
    token = { value: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 };
    return token.value;
  };

  const call = async <T>(method: string, path: string, json?: unknown): Promise<T> => {
    const res = await fetcher(`${API}/calendars/${encodeURIComponent(config.calendarId)}${path}`, {
      method,
      headers: { authorization: `Bearer ${await accessToken()}`, ...(json ? { "content-type": "application/json" } : {}) },
      body: json ? JSON.stringify(json) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
    // A deleted event answers 410 Gone (already deleted) or 404: the outcome we wanted.
    if (method === "DELETE" && (res.status === 404 || res.status === 410)) return body;
    if (!res.ok) throw new CalendarError(`Google Calendar refused: ${body.error?.message ?? res.status}`);
    return body;
  };

  return {
    async createEvent({ requestId, title, description, startsAt, endsAt, workforceEventId }) {
      const body = await call<{ id?: string; htmlLink?: string; hangoutLink?: string; conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] } }>(
        "POST",
        "/events?conferenceDataVersion=1&sendUpdates=none",
        {
          summary: title,
          description,
          start: { dateTime: startsAt.toISOString() },
          end: { dateTime: endsAt.toISOString() },
          // The request id makes a retried call return the same Meet room instead of a second one.
          conferenceData: { createRequest: { requestId, conferenceSolutionKey: { type: "hangoutsMeet" } } },
          ...(workforceEventId ? { extendedProperties: { private: { workforceEventId } } } : {}),
        },
      );
      if (!body.id) throw new CalendarError("Google Calendar returned no event");
      const video = body.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri;
      return { eventId: body.id, meetingUrl: body.hangoutLink ?? video ?? null, calendarUrl: body.htmlLink ?? null };
    },

    async busy(from, to) {
      const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "250" });
      // shortcut: first 250 events only (one day or one slot is asked for); page with nextPageToken if longer ranges are read
      const body = await call<{ timeZone?: string; items?: GoogleEvent[] }>("GET", `/events?${q}`);
      const zone = body.timeZone ?? "UTC";
      // All-day events carry a date, not a time: they block that day from midnight in the calendar's zone.
      const at = (t?: { dateTime?: string; date?: string }) => (t?.dateTime ? new Date(t.dateTime) : t?.date ? zonedTime(t.date, "00:00", zone) : null);
      return (body.items ?? []).flatMap((e) => {
        if (e.status === "cancelled" || e.transparency === "transparent" || e.extendedProperties?.private?.workforceEventId) return [];
        if (e.attendees?.some((a) => a.self && a.responseStatus === "declined")) return [];
        const startsAt = at(e.start);
        const endsAt = at(e.end);
        // All-day events can sit outside the range once placed in the calendar's zone.
        return startsAt && endsAt && startsAt < to && endsAt > from ? [{ startsAt, endsAt }] : [];
      });
    },

    async moveEvent(eventId, startsAt, endsAt) {
      await call("PATCH", `/events/${encodeURIComponent(eventId)}?sendUpdates=none`, { start: { dateTime: startsAt.toISOString() }, end: { dateTime: endsAt.toISOString() } });
    },

    async deleteEvent(eventId) {
      await call("DELETE", `/events/${encodeURIComponent(eventId)}?sendUpdates=none`);
    },
  };
}

/** From .env: GOOGLE_CALENDAR_CLIENT_ID, _CLIENT_SECRET, _REFRESH_TOKEN, and DEMO_CALENDAR_ID (default: the account's own calendar). */
export function demoCalendarFromEnv(env = process.env): DemoCalendar | null {
  const { GOOGLE_CALENDAR_CLIENT_ID: clientId, GOOGLE_CALENDAR_CLIENT_SECRET: clientSecret, GOOGLE_CALENDAR_REFRESH_TOKEN: refreshToken } = env;
  if (!clientId || !clientSecret || !refreshToken) return null;
  return googleCalendar({ clientId, clientSecret, refreshToken, calendarId: env.DEMO_CALENDAR_ID || "primary" });
}

// ---- Connecting a workspace's own Google account (OAuth authorization code flow) ----

export const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";
export type GoogleOAuth = { clientId: string; clientSecret: string; redirectUri: string };

/** Google's consent page. `prompt=consent` so Google always returns a refresh token, also when reconnecting. */
export const consentUrl = (o: GoogleOAuth, state: string) =>
  `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: o.clientId,
    redirect_uri: o.redirectUri,
    response_type: "code",
    scope: `openid email ${CALENDAR_SCOPE}`,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  })}`;

/** Trades the code from the consent page for a refresh token and the account's email. */
export async function exchangeCode(o: GoogleOAuth, code: string, fetcher: Fetch = fetch): Promise<{ refreshToken: string; email: string }> {
  const res = await fetcher("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: o.clientId, client_secret: o.clientSecret, redirect_uri: o.redirectUri }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = (await res.json().catch(() => ({}))) as { refresh_token?: string; id_token?: string; scope?: string; error?: string; error_description?: string };
  if (!res.ok) throw new CalendarError(`Google refused the sign-in: ${body.error_description ?? body.error ?? res.status}`);
  // Google lets people untick the calendar permission on the consent page.
  if (!body.scope?.split(" ").includes(CALENDAR_SCOPE)) throw new CalendarError("Calendar access was not allowed: connect again and tick the calendar permission");
  if (!body.refresh_token) throw new CalendarError("Google returned no refresh token: connect again");
  // The ID token came straight from Google over TLS, so its payload is read without checking the signature (Google's guidance).
  const payload = JSON.parse(Buffer.from(body.id_token?.split(".")[1] ?? "", "base64url").toString() || "{}") as { email?: string };
  return { refreshToken: body.refresh_token, email: payload.email ?? "Google account" };
}

/** Best effort: Google forgets the grant. A failure is ignored (the token is deleted on our side either way). */
export async function revokeToken(refreshToken: string, fetcher: Fetch = fetch) {
  await fetcher(`https://oauth2.googleapis.com/revoke?${new URLSearchParams({ token: refreshToken })}`, { method: "POST", signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => {});
}

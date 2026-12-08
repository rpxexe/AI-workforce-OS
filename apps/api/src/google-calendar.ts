// Demo bookings on the team's Google Calendar, with a Google Meet link. Plain fetch: no SDK.
// Signs in as one Google account through an OAuth refresh token (works for Gmail and Workspace calendars, and lets
// Google create Meet links, which service accounts cannot without domain-wide delegation).
// No attendees and sendUpdates=none: Google sends no email; the visitor gets only our own confirmation.

export type CalendarEvent = { eventId: string; meetingUrl: string | null; calendarUrl: string | null };
export type DemoCalendar = {
  createEvent(e: { requestId: string; title: string; description: string; startsAt: Date; endsAt: Date }): Promise<CalendarEvent>;
};

type Config = { clientId: string; clientSecret: string; refreshToken: string; calendarId: string };
type Fetch = typeof fetch;

export function googleCalendar(config: Config, fetcher: Fetch = fetch): DemoCalendar {
  let token: { value: string; expiresAt: number } | null = null;

  const accessToken = async () => {
    if (token && token.expiresAt > Date.now() + 60_000) return token.value;
    const res = await fetcher("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", client_id: config.clientId, client_secret: config.clientSecret, refresh_token: config.refreshToken }),
      signal: AbortSignal.timeout(8000),
    });
    const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
    if (!res.ok || !body.access_token) throw new Error(`Google sign-in failed: ${body.error ?? res.status}`);
    token = { value: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 };
    return token.value;
  };

  return {
    async createEvent({ requestId, title, description, startsAt, endsAt }) {
      const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(config.calendarId)}/events?conferenceDataVersion=1&sendUpdates=none`;
      const res = await fetcher(url, {
        method: "POST",
        headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json" },
        body: JSON.stringify({
          summary: title,
          description,
          start: { dateTime: startsAt.toISOString() },
          end: { dateTime: endsAt.toISOString() },
          // The request id makes a retried call return the same Meet room instead of a second one.
          conferenceData: { createRequest: { requestId, conferenceSolutionKey: { type: "hangoutsMeet" } } },
        }),
        signal: AbortSignal.timeout(8000),
      });
      const body = (await res.json().catch(() => ({}))) as {
        id?: string;
        htmlLink?: string;
        hangoutLink?: string;
        conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
        error?: { message?: string };
      };
      if (!res.ok || !body.id) throw new Error(`Google Calendar refused the event: ${body.error?.message ?? res.status}`);
      const video = body.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri;
      return { eventId: body.id, meetingUrl: body.hangoutLink ?? video ?? null, calendarUrl: body.htmlLink ?? null };
    },
  };
}

/** From .env: GOOGLE_CALENDAR_CLIENT_ID, _CLIENT_SECRET, _REFRESH_TOKEN, and DEMO_CALENDAR_ID (default: the account's own calendar). */
export function demoCalendarFromEnv(env = process.env): DemoCalendar | null {
  const { GOOGLE_CALENDAR_CLIENT_ID: clientId, GOOGLE_CALENDAR_CLIENT_SECRET: clientSecret, GOOGLE_CALENDAR_REFRESH_TOKEN: refreshToken } = env;
  if (!clientId || !clientSecret || !refreshToken) return null;
  return googleCalendar({ clientId, clientSecret, refreshToken, calendarId: env.DEMO_CALENDAR_ID || "primary" });
}

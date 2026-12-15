// A workspace's own Google Calendar: an admin connects one Google account per workspace on the Calendar page; the
// calendar tools then read its busy times (so employees never double-book the team) and copy each booking to it with
// a Google Meet link (no attendees, so Google emails nobody).
//
// Connecting: the API signs a state (organization, workspace, user, expiry) and returns Google's consent URL. Google
// sends the browser back to the dashboard's /calendar page with a code, and the dashboard posts code and state here.
// The finish call must come from the same signed-in admin, so a consent link sent by someone else cannot attach the
// clicker's calendar to another workspace.
import { createHmac, timingSafeEqual } from "node:crypto";
import { prisma } from "@workforce/database";
import { openCredentials, sealCredentials } from "@workforce/providers";
import { externalCalendarConnectSchema, externalCalendarEventTypeSchema, googleCalendarFinishSchema, type ExternalCalendarStatus, type GoogleCalendarStatus } from "@workforce/shared";
import type { CalendarSync, ExternalEventRef } from "@workforce/tools";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "./auth.ts";
import { calComCalendar } from "./cal-com.ts";
import { calendlyCalendar } from "./calendly.ts";
import { consentUrl, exchangeCode, googleCalendar, CalendarError, revokeToken, type GoogleOAuth } from "./google-calendar.ts";

type Scope = { organizationId: string; workspaceId: string };

/** One external calendar a workspace can have connected: Google, Cal.com or Calendly. */
export type CalendarAdapter = {
  provider: ExternalEventRef["provider"];
  /** `id`: the provider's event id, when it tells (used to drop the copies of our own bookings). */
  busy(from: Date, to: Date): Promise<{ startsAt: Date; endsAt: Date; id?: string }[]>;
  create(e: { id: string; title: string; notes?: string | null; attendee?: string | null; attendeeEmail?: string | null; timezone: string; startsAt: Date; endsAt: Date }): Promise<{ id: string; meetingUrl: string | null } | null>;
  /** The id now holding the booking. */
  move(id: string, startsAt: Date, endsAt: Date): Promise<string>;
  cancel(id: string): Promise<void>;
};

const googleAdapter = (c: ReturnType<typeof googleCalendar>): CalendarAdapter => ({
  provider: "google",
  busy: (from, to) => c.busy(from, to),
  async create(e) {
    const description = ["Booked by your AI employee.", e.attendee ? `With: ${e.attendee}` : "", e.notes ?? ""].filter(Boolean).join("\n\n");
    const made = await c.createEvent({ requestId: e.id, title: e.title, description, startsAt: e.startsAt, endsAt: e.endsAt, workforceEventId: e.id });
    return { id: made.eventId, meetingUrl: made.meetingUrl };
  },
  // Google patches in place: the id stays.
  async move(id, startsAt, endsAt) {
    await c.moveEvent(id, startsAt, endsAt);
    return id;
  },
  cancel: (id) => c.deleteEvent(id),
});
const PROVIDER_NAMES: Record<CalendarAdapter["provider"], string> = { google: "Google Calendar", calcom: "Cal.com", calendly: "Calendly" };

type ExternalRow = NonNullable<Awaited<ReturnType<typeof prisma.externalCalendarConnection.findFirst>>>;
type ExternalConfig = { eventTypeId?: string; eventTypeName?: string; userUri?: string };
const externalConfig = (row: ExternalRow) => (row.config ?? {}) as ExternalConfig;

/** The vendor client for an external connection row, its token opened (and re-sealed when sealed with the previous secret). */
async function externalClient(row: ExternalRow, config: CalendarSyncConfig & { secret: string }) {
  const { credentials, stale } = openCredentials(row.encryptedToken, { current: config.secret, previous: config.previousSecret });
  if (stale) await prisma.externalCalendarConnection.updateMany({ where: { id: row.id }, data: { encryptedToken: sealCredentials(credentials, config.secret) } });
  const token = credentials.token ?? "";
  const c = externalConfig(row);
  return row.provider === "calendly"
    ? calendlyCalendar({ token, userUri: c.userUri ?? null, eventTypeUri: c.eventTypeId ?? null, fetch: config.fetch })
    : calComCalendar({ apiKey: token, eventTypeId: c.eventTypeId ?? null, fetch: config.fetch });
}

export type CalendarSyncConfig = {
  /** null: Google Calendar is not offered (no GOOGLE_CALENDAR_CLIENT_ID/_SECRET, or no AI_CREDENTIALS_KEY). */
  oauth: GoogleOAuth | null;
  secret: string | null;
  previousSecret?: string | null;
  fetch?: typeof fetch;
  log: FastifyBaseLogger;
};

const STATE_TTL_MS = 15 * 60_000;
const stateBody = z.object({ o: z.string(), w: z.string(), u: z.string(), e: z.number() });
const sign = (body: string, secret: string) => createHmac("sha256", secret).update(`google-calendar:${body}`).digest("base64url");

export function signState(s: z.infer<typeof stateBody>, secret: string) {
  const body = Buffer.from(JSON.stringify(s)).toString("base64url");
  return `${body}.${sign(body, secret)}`;
}

/** The state's contents, or null when it was not signed by us or has expired. */
export function readState(state: string, secret: string, now = Date.now()) {
  const [body = "", mac = ""] = state.split(".");
  const want = Buffer.from(sign(body, secret));
  const got = Buffer.from(mac);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  let json: unknown = null;
  try {
    json = JSON.parse(Buffer.from(body, "base64url").toString());
  } catch {
    return null;
  }
  const parsed = stateBody.safeParse(json);
  return parsed.success && parsed.data.e > now ? parsed.data : null;
}

export function calendarSync(config: CalendarSyncConfig): CalendarSync & { forget(workspaceId: string): void } {
  const { oauth, secret, log } = config;
  const clients = new Map<string, { key: string; client: CalendarAdapter }>();

  type Found = { client: CalendarAdapter; row: { id: string; lastError: string | null }; external: boolean };
  const clientFor = async (scope: Scope): Promise<Found | null> => {
    if (!secret) return null;
    const where = { workspaceId: scope.workspaceId, organizationId: scope.organizationId };
    const google = oauth ? await prisma.googleCalendarConnection.findFirst({ where }) : null;
    if (google) {
      const key = `google:${google.encryptedToken}:${google.calendarId}`;
      const cached = clients.get(google.workspaceId);
      if (cached?.key === key) return { row: google, client: cached.client, external: false };
      const { credentials, stale } = openCredentials(google.encryptedToken, { current: secret, previous: config.previousSecret });
      if (stale)
        await prisma.googleCalendarConnection.updateMany({ where: { id: google.id }, data: { encryptedToken: sealCredentials(credentials, secret) } });
      const client = googleAdapter(googleCalendar({ ...oauth!, refreshToken: credentials.refreshToken ?? "", calendarId: google.calendarId }, config.fetch));
      clients.set(google.workspaceId, { key, client });
      return { row: google, client, external: false };
    }
    const row = await prisma.externalCalendarConnection.findFirst({ where });
    if (!row) return null;
    const key = `${row.provider}:${row.encryptedToken}:${JSON.stringify(row.config)}`;
    const cached = clients.get(row.workspaceId);
    if (cached?.key === key) return { row, client: cached.client, external: true };
    const client = await externalClient(row, { ...config, secret });
    clients.set(row.workspaceId, { key, client });
    return { row, client, external: true };
  };

  /** Runs `work` on the workspace's calendar. Never throws: a failure is logged and kept on the connection for the dashboard. */
  const withCalendar = async <T>(scope: Scope, what: string, fallback: T, work: (c: CalendarAdapter) => Promise<T>): Promise<T> => {
    let found: Found | null = null;
    const mark = (data: { lastError: string | null; lastErrorAt: Date | null }) =>
      found!.external
        ? prisma.externalCalendarConnection.updateMany({ where: { id: found!.row.id }, data })
        : prisma.googleCalendarConnection.updateMany({ where: { id: found!.row.id }, data });
    try {
      found = await clientFor(scope);
      if (!found) return fallback;
      const result = await work(found.client);
      if (found.row.lastError) await mark({ lastError: null, lastErrorAt: null });
      return result;
    } catch (err) {
      const name = found ? PROVIDER_NAMES[found.client.provider] : "The calendar";
      if (err instanceof CalendarError && err.kind === "expected") {
        log.info({ workspaceId: scope.workspaceId }, `${name}: ${what} skipped: ${err.message}`);
        // The calendar works, it just cannot do this: an old error no longer holds.
        if (found?.row.lastError) await mark({ lastError: null, lastErrorAt: null }).catch(() => {});
        return fallback;
      }
      log.warn({ err, workspaceId: scope.workspaceId }, `${name}: ${what} failed`);
      const message = err instanceof CalendarError ? err.message : `${name} did not answer`;
      if (found) await mark({ lastError: `${what}: ${message}`.slice(0, 500), lastErrorAt: new Date() }).catch(() => {});
      return fallback;
    }
  };

  const skipped = (scope: Scope, what: string, ref: ExternalEventRef, c: CalendarAdapter) => {
    log.info({ workspaceId: scope.workspaceId, refProvider: ref.provider, connected: c.provider }, `Skipped ${what}: the booking is on another calendar`);
    return null;
  };

  return {
    busy: (scope, from, to) =>
      withCalendar(scope, "Reading busy times", [], async (c) => {
        const found = await c.busy(from, to);
        if (!found.some((b) => b.id)) return found;
        // Drop the provider's copies of our own bookings: they are already in our own calendar.
        const ids = found.flatMap((b) => (b.id ? [b.id] : []));
        const own = new Set(
          (await prisma.calendarEvent.findMany({ where: { organizationId: scope.organizationId, workspaceId: scope.workspaceId, canceledAt: null, externalEventId: { in: ids } }, select: { externalEventId: true } })).map((e) => e.externalEventId),
        );
        return found.filter((b) => !b.id || !own.has(b.id));
      }),
    push: (scope, e) =>
      withCalendar(scope, "Copying a booking", null, async (c) => {
        const made = await c.create(e);
        return made && { ref: { provider: c.provider, id: made.id }, meetingUrl: made.meetingUrl };
      }),
    move: async (scope, ref, startsAt, endsAt) => {
      let lost = false;
      const moved = await withCalendar<ExternalEventRef | null>(scope, "Moving a booking", null, async (c) => {
        if (ref.provider !== c.provider) return skipped(scope, "move", ref, c);
        try {
          return { provider: c.provider, id: await c.move(ref.id, startsAt, endsAt) };
        } catch (err) {
          lost = err instanceof CalendarError && err.kind === "lost";
          throw err;
        }
      });
      return moved ?? (lost ? "lost" : null);
    },
    cancel: (scope, ref) =>
      withCalendar(scope, "Canceling a booking", undefined, async (c) => {
        if (ref.provider === c.provider) await c.cancel(ref.id);
        else skipped(scope, "cancel", ref, c);
      }),
    forget: (workspaceId) => void clients.delete(workspaceId),
  };
}

const params = z.object({ workspaceId: z.string().min(1) });

/** A serializable connect that lost a race with the other calendar's connect (P2034) is a 409, not a 500. */
const raced = (err: unknown): never => {
  if ((err as { code?: string } | null)?.code === "P2034") throw httpError(409, "Another calendar was connected at the same time: refresh the page and try again");
  throw err;
};

export function calendarSyncRoutes(app: FastifyInstance, authenticate: Authenticate, config: CalendarSyncConfig, sync: ReturnType<typeof calendarSync>) {
  const { member, admin, inWorkspace } = guards(authenticate);
  const { oauth, secret } = config;

  const status = async (scope: Scope): Promise<GoogleCalendarStatus> => {
    const row = await prisma.googleCalendarConnection.findFirst({ where: { workspaceId: scope.workspaceId, organizationId: scope.organizationId } });
    return {
      available: Boolean(oauth && secret),
      connection: row && {
        email: row.email,
        connectedAt: row.createdAt.toISOString(),
        lastError: row.lastError,
        lastErrorAt: row.lastErrorAt?.toISOString() ?? null,
      },
    };
  };

  app.get("/workspaces/:workspaceId/calendar/google", async (req) => status(await inWorkspace(member(req), params.parse(req.params).workspaceId)));

  app.post("/workspaces/:workspaceId/calendar/google/connect", async (req) => {
    const scope = await inWorkspace(admin(req), params.parse(req.params).workspaceId);
    if (!oauth || !secret) throw httpError(503, "Google Calendar is not set up on this server");
    const state = signState({ o: scope.organizationId, w: scope.workspaceId, u: scope.userId, e: Date.now() + STATE_TTL_MS }, secret);
    return { url: consentUrl(oauth, state) };
  });

  app.post("/calendar/google/finish", async (req): Promise<GoogleCalendarStatus> => {
    const auth = admin(req);
    if (!oauth || !secret) throw httpError(503, "Google Calendar is not set up on this server");
    const { code, state } = googleCalendarFinishSchema.parse(req.body);
    const s = readState(state, secret);
    if (!s || s.u !== auth.userId || s.o !== auth.organizationId) throw httpError(400, "This Google sign-in has expired or was started by someone else: connect again");
    const scope = await inWorkspace(auth, s.w);
    let granted: Awaited<ReturnType<typeof exchangeCode>>;
    try {
      granted = await exchangeCode(oauth, code, config.fetch);
    } catch (err) {
      throw httpError(400, err instanceof CalendarError ? err.message : "Google did not answer: try again");
    }
    const data = { email: granted.email, encryptedToken: sealCredentials({ refreshToken: granted.refreshToken }, secret), lastError: null, lastErrorAt: null, createdBy: auth.userId };
    // A replaced token is not revoked: revoking ends the whole grant, also the new token when it is the same account.
    // Check and write in one serializable transaction, so a Cal.com/Calendly connect racing this one cannot leave both rows.
    await prisma.$transaction(
      async (tx) => {
        if (await tx.externalCalendarConnection.count({ where: { workspaceId: scope.workspaceId, organizationId: scope.organizationId } })) throw httpError(409, "Disconnect Cal.com or Calendly first");
        await tx.googleCalendarConnection.upsert({
          where: { workspaceId: scope.workspaceId },
          create: { organizationId: scope.organizationId, workspaceId: scope.workspaceId, ...data },
          // Only this organization's row: workspace ids are unique across organizations, so another's never matches here.
          update: data,
        });
      },
      { isolationLevel: "Serializable" },
    ).catch(raced);
    sync.forget(scope.workspaceId);
    return status(scope);
  });

  app.delete("/workspaces/:workspaceId/calendar/google", async (req): Promise<GoogleCalendarStatus> => {
    const scope = await inWorkspace(admin(req), params.parse(req.params).workspaceId);
    const row = await prisma.googleCalendarConnection.findFirst({ where: { workspaceId: scope.workspaceId, organizationId: scope.organizationId } });
    if (row) {
      await prisma.googleCalendarConnection.deleteMany({ where: { id: row.id, organizationId: scope.organizationId } });
      sync.forget(scope.workspaceId);
      // Revoking ends the account's whole grant, so not while another workspace still uses the same Google account.
      const shared = await prisma.googleCalendarConnection.count({ where: { email: row.email } });
      if (secret && shared === 0) {
        try {
          const { refreshToken } = openCredentials(row.encryptedToken, { current: secret, previous: config.previousSecret }).credentials;
          if (refreshToken) await revokeToken(refreshToken, config.fetch);
        } catch (err) {
          app.log.warn({ err, workspaceId: scope.workspaceId }, "Revoking the Google Calendar token failed");
        }
      }
    }
    return status(scope);
  });

  // Cal.com and Calendly: one API key or token per workspace, instead of Google.
  const externalWhere = (scope: Scope) => ({ workspaceId: scope.workspaceId, organizationId: scope.organizationId });
  const externalStatus = async (scope: Scope): Promise<ExternalCalendarStatus> => {
    const row = await prisma.externalCalendarConnection.findFirst({ where: externalWhere(scope) });
    if (!row) return { connection: null };
    const c = externalConfig(row);
    return {
      connection: {
        provider: row.provider === "calendly" ? "calendly" : "calcom",
        label: row.label,
        eventType: c.eventTypeId ? { id: c.eventTypeId, name: c.eventTypeName ?? c.eventTypeId } : null,
        connectedAt: row.createdAt.toISOString(),
        lastError: row.lastError,
        lastErrorAt: row.lastErrorAt?.toISOString() ?? null,
      },
    };
  };
  const refused = (err: unknown): never => {
    throw httpError(400, err instanceof CalendarError ? err.message : "The calendar service did not answer: try again");
  };
  const needSecret = () => {
    if (!secret) throw httpError(503, "Calendars are not set up on this server");
    return secret;
  };

  app.get("/workspaces/:workspaceId/calendar/external", async (req) => externalStatus(await inWorkspace(member(req), params.parse(req.params).workspaceId)));

  app.post("/workspaces/:workspaceId/calendar/external", async (req): Promise<ExternalCalendarStatus> => {
    const scope = await inWorkspace(admin(req), params.parse(req.params).workspaceId);
    const key = needSecret();
    const { provider, token } = externalCalendarConnectSchema.parse(req.body);
    let account: { label: string; userUri?: string };
    try {
      account = provider === "calendly" ? await calendlyCalendar({ token, userUri: null, eventTypeUri: null, fetch: config.fetch }).me() : await calComCalendar({ apiKey: token, eventTypeId: null, fetch: config.fetch }).me();
    } catch (err) {
      return refused(err);
    }
    const data = {
      provider,
      label: account.label,
      encryptedToken: sealCredentials({ token }, key),
      config: account.userUri ? { userUri: account.userUri } : {},
      lastError: null,
      lastErrorAt: null,
      createdBy: scope.userId,
    };
    await prisma.$transaction(
      async (tx) => {
        if (await tx.googleCalendarConnection.count({ where: externalWhere(scope) })) throw httpError(409, "Disconnect Google Calendar first");
        await tx.externalCalendarConnection.upsert({ where: { workspaceId: scope.workspaceId }, create: { organizationId: scope.organizationId, workspaceId: scope.workspaceId, ...data }, update: data });
      },
      { isolationLevel: "Serializable" },
    ).catch(raced);
    sync.forget(scope.workspaceId);
    return externalStatus(scope);
  });

  const connectedClient = async (scope: Scope) => {
    const key = needSecret();
    const row = await prisma.externalCalendarConnection.findFirst({ where: externalWhere(scope) });
    if (!row) throw httpError(404, "No Cal.com or Calendly account is connected");
    return { row, client: await externalClient(row, { ...config, secret: key }) };
  };

  app.get("/workspaces/:workspaceId/calendar/external/event-types", async (req) => {
    const { client } = await connectedClient(await inWorkspace(member(req), params.parse(req.params).workspaceId));
    return client.eventTypes().catch(refused);
  });

  app.patch("/workspaces/:workspaceId/calendar/external", async (req): Promise<ExternalCalendarStatus> => {
    const scope = await inWorkspace(admin(req), params.parse(req.params).workspaceId);
    const { eventTypeId } = externalCalendarEventTypeSchema.parse(req.body);
    const { row, client } = await connectedClient(scope);
    const chosen = (await client.eventTypes().catch(refused)).find((t) => t.id === eventTypeId);
    if (!chosen) throw httpError(400, "That event type is not on this account");
    await prisma.externalCalendarConnection.updateMany({ where: { id: row.id, organizationId: scope.organizationId }, data: { config: { ...externalConfig(row), eventTypeId: chosen.id, eventTypeName: chosen.name } } });
    sync.forget(scope.workspaceId);
    return externalStatus(scope);
  });

  app.delete("/workspaces/:workspaceId/calendar/external", async (req): Promise<ExternalCalendarStatus> => {
    const scope = await inWorkspace(admin(req), params.parse(req.params).workspaceId);
    await prisma.externalCalendarConnection.deleteMany({ where: externalWhere(scope) });
    sync.forget(scope.workspaceId);
    return externalStatus(scope);
  });
}

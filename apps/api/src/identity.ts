// Customer sign-in: Better Auth, run inside this API at /api/auth/* and reached through the dashboard's own address (its
// rewrites), so the session cookie belongs to the dashboard and is HttpOnly. The browser swaps that cookie for a 5-minute
// token (GET /api/auth/token) and sends it to every other route. A token only says which session and organization it is for:
// the session and the membership are read from the database on each request, so removing a member, changing a role or signing
// out applies to the next one. Platform admins do not sign in here (platform/auth.ts shares no code, table or secret with it).
import { prismaAdapter } from "better-auth/adapters/prisma";
import type { PlatformMail } from "./platform/defaults.ts";
import { prisma } from "@workforce/database";
import { orgRoleOf, type SignedIn } from "@workforce/shared";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { generateRandomString, verifyJWT, verifyPassword } from "better-auth/crypto";
import { fromNodeHeaders } from "better-auth/node";
import { jwt, organization } from "better-auth/plugins";
import type { GoogleOptions } from "better-auth/social-providers";
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Authenticate } from "./auth.ts";
import { SUSPENDED_MESSAGE, suspended } from "./suspension.ts";
import { changeEmailEmail, existingAccountEmail, invitationEmail, resetPasswordEmail, verifyEmailEmail, type RenderedEmail } from "./email-templates.ts";

const BASE_PATH = "/api/auth";
/** Says only that this browser is signed in, for choosing "Dashboard" or "Sign in" on the landing page. It grants nothing. */
const MARKER_COOKIE = "signed_in";
const DAY = 86_400;
const confirmation = z.object({ token: z.string().max(4096), password: z.string().max(128) });
/** Routes with their own credentials (API keys, visitor sessions, signatures, platform admins): a customer token means nothing there. */
const OTHER_CREDENTIALS = /^\/(v1|mcp|chat|widget|webhooks|hooks|platform|status|health)(\/|\?|$)/;

/** Tries per email address in 15 minutes, from all addresses together; the library's own limits count the caller's address. */
const PER_EMAIL: Record<string, number> = { "/sign-in/email": 20, "/request-password-reset": 5, "/send-verification-email": 5 };
/** Changes an organization's own people and name, so refused while it is suspended. */
const ORGANIZATION_WRITES = new Set(["/organization/invite-member", "/organization/update", "/organization/update-member-role", "/organization/remove-member"]);

async function limitPerEmail(path: string, email: string) {
  const key = `email|${path}|${email.toLowerCase()}`;
  const now = Date.now();
  const since = now - 15 * 60_000;
  // One statement, so requests at the same moment all count.
  const [row] = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO "AuthRateLimit" ("id", "key", "count", "lastRequest") VALUES (${generateRandomString(27)}, ${key}, 1, ${now})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "AuthRateLimit"."lastRequest" < ${since} THEN 1 ELSE "AuthRateLimit"."count" + 1 END,
      "lastRequest" = CASE WHEN "AuthRateLimit"."lastRequest" < ${since} THEN ${now} ELSE "AuthRateLimit"."lastRequest" END
    RETURNING "count"`;
  if (row!.count > PER_EMAIL[path]!) throw new APIError("TOO_MANY_REQUESTS", { message: "Too many tries for this email address. Wait 15 minutes and try again." });
}

/**
 * The person proved that this mailbox is theirs. Whoever signed up with it before may have been someone else, so other ways
 * into a not yet confirmed account end here.
 */
const confirmMailbox = (userId: string) =>
  prisma.$transaction(async (tx) => {
    const { count } = await tx.user.updateMany({ where: { id: userId, emailVerified: false }, data: { emailVerified: true } });
    if (count) await tx.authAccount.deleteMany({ where: { userId, providerId: { not: "credential" } } });
  });

export type IdentityOptions = {
  secret: string;
  dashboardOrigin: string;
  /** Never awaited by a request: how long an email takes would show whether an address has an account. */
  send: (mail: { to: string } & RenderedEmail) => Promise<void>;
  google?: GoogleOptions | null;
  log?: FastifyBaseLogger;
  /** False while an owner has closed sign-ups: only invited people get an account, and nobody creates an organization. */
  signupsOpen?: () => boolean;
};

export function customerIdentity({ secret, dashboardOrigin, send, google, log, signupsOpen = () => true }: IdentityOptions) {
  const post = async (to: string, email: RenderedEmail) => {
    void send({ to, ...email }).catch((err: unknown) => log?.error({ err }, "A sign-in email could not be sent"));
  };
  const organizationName = (name: unknown) => {
    if (typeof name !== "string" || !name.trim() || name.length > 100) throw new APIError("BAD_REQUEST", { message: "Give the organization a name of at most 100 characters" });
    return name.trim();
  };

  const assertMayJoin = async (email: string) => {
    if (signupsOpen()) return;
    const invited = await prisma.invitation.count({ where: { email: { equals: email, mode: "insensitive" }, status: "pending", expiresAt: { gt: new Date() } } });
    if (!invited) throw new APIError("FORBIDDEN", { code: "SIGNUPS_CLOSED", message: "New sign-ups are closed for now. Ask your team for an invitation, or try again later." });
  };

  /** The page that asks for the password before the address counts as confirmed (POST /confirm-email). */
  const confirmPage = (token: string, callbackURL: string | null) => {
    const page = new URL("/verify-email", dashboardOrigin);
    page.searchParams.set("token", token);
    const next = new URL(callbackURL ?? "/", dashboardOrigin).searchParams.get("next");
    if (next) page.searchParams.set("next", next);
    return page.href;
  };

  const auth = betterAuth({
    secret,
    baseURL: dashboardOrigin,
    basePath: BASE_PATH,
    trustedOrigins: [dashboardOrigin],
    // Where a sign-in link or a Google answer that cannot be read ends, instead of a page of the library.
    onAPIError: { errorURL: `${dashboardOrigin}/sign-in` },
    telemetry: { enabled: false },
    // Warnings only: the library's info lines name the emails people try.
    logger: { level: "warn", log: (level, message) => void log?.[level === "error" ? "error" : "warn"](`Sign-in: ${message}`) },
    database: prismaAdapter(prisma, { provider: "postgresql", transaction: true }),
    advanced: {
      // The address this server saw (the route below sets the header), never one the browser sent.
      ipAddress: { ipAddressHeaders: ["x-client-ip"] },
      // One underscore only: public/webhooks.ts takes "org_test_" for test data.
      database: { generateId: ({ model }) => `${model === "organization" ? "org_" : model === "user" ? "user_" : ""}${generateRandomString(27, "a-z", "A-Z", "0-9")}` },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      modelName: "authRateLimit",
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/sign-up/email": { window: 60, max: 5 },
        "/reset-password": { window: 60, max: 10 },
        "/organization/create": { window: 3600, max: 20 },
        "/organization/invite-member": { window: 60, max: 20 },
        // Asked all the time by every open page, and worth nothing without the session cookie.
        "/get-session": false,
        "/token": false,
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const body = (ctx.body ?? {}) as { email?: unknown; organizationId?: unknown };
        if (ctx.path in PER_EMAIL && typeof body.email === "string") await limitPerEmail(ctx.path, body.email);
        // Before the library looks the address up, so the answer is the same whether or not it has an account.
        if (ctx.path === "/sign-up/email" && typeof body.email === "string") await assertMayJoin(body.email);
        if (ORGANIZATION_WRITES.has(ctx.path)) {
          const id = body.organizationId ?? (await getSessionFromCtx(ctx))?.session.activeOrganizationId;
          if (typeof id === "string" && (await suspended(id))) throw new APIError("FORBIDDEN", { message: SUSPENDED_MESSAGE });
        }
        if (ctx.path === "/verify-email") {
          const { token, callbackURL } = ctx.query as { token: string; callbackURL?: string };
          const claims = await verifyJWT(token, secret);
          if (!claims) return; // the library says what is wrong with it
          // A link alone proves little: mail scanners open links, and the account may be someone else's sign-up with this address.
          if (!claims.updateTo) throw ctx.redirect(confirmPage(token, callbackURL ?? null));
          if (!(await getSessionFromCtx(ctx))) throw ctx.redirect(`${dashboardOrigin}/sign-in?next=${encodeURIComponent(`${BASE_PATH}/verify-email?${new URLSearchParams({ token, ...(callbackURL && { callbackURL }) })}`)}`);
        }
      }),
    },
    user: {
      modelName: "user",
      changeEmail: {
        enabled: true,
        // Confirmed from the current address first, so a borrowed browser cannot move the account away.
        sendChangeEmailConfirmation: ({ user, newEmail, url }) => post(user.email, changeEmailEmail({ newEmail, url })),
      },
    },
    session: { modelName: "authSession", expiresIn: 7 * DAY, updateAge: DAY, freshAge: 0 },
    // A Google account joins an existing one only when both sides have verified the email (the library's default).
    account: { modelName: "authAccount", encryptOAuthTokens: true },
    verification: { modelName: "authVerification", storeIdentifier: { default: "plain", overrides: { "reset-password": "hashed" } } },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: 3600,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: ({ user, url }) => post(user.email, resetPasswordEmail({ url })),
      // Other reset links still in the inbox end with this one; only they hold a user id as their value.
      onPasswordReset: async ({ user }) => {
        await prisma.authVerification.deleteMany({ where: { value: user.id } });
        await confirmMailbox(user.id);
      },
      onExistingUserSignUp: ({ user }) => post(user.email, existingAccountEmail({ url: `${dashboardOrigin}/sign-in` })),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      expiresIn: 3600,
      sendVerificationEmail: async ({ user, url, token }) => {
        const change = Boolean((await verifyJWT(token, secret))?.updateTo);
        await post(user.email, verifyEmailEmail({ url: change ? url : confirmPage(token, new URL(url).searchParams.get("callbackURL")) }));
      },
    },
    ...(google && { socialProviders: { google: { ...google, requireEmailVerification: true } } }),
    databaseHooks: {
      // Google sign-in creates accounts too.
      user: { create: { before: (user) => assertMayJoin(user.email) } },
      session: {
        create: {
          // People start in the organization they joined first; someone without one is asked to create or join one. A new password
          // replaces the session, which stays in its organization.
          before: async (session, ctx) => {
            const current = ctx?.context.session?.session.activeOrganizationId;
            const ids = (await prisma.member.findMany({ where: { userId: session.userId }, orderBy: { createdAt: "asc" }, select: { organizationId: true } })).map((m) => m.organizationId);
            return { data: { ...session, activeOrganizationId: ids.find((id) => id === current) ?? ids[0] ?? null } };
          },
        },
      },
    },
    plugins: [
      organization({
        schema: { organization: { modelName: "organization" }, member: { modelName: "member" }, invitation: { modelName: "invitation" } },
        membershipLimit: 10_000,
        invitationExpiresIn: 7 * DAY,
        cancelPendingInvitationsOnReInvite: true,
        requireEmailVerificationOnInvitation: true,
        // DELETE /organization (workspaces.ts) instead: it asks for the name and refuses while a subscription runs.
        disableOrganizationDeletion: true,
        sendInvitationEmail: ({ id, email, organization, inviter }) =>
          post(email, invitationEmail({ organizationName: organization.name, inviterName: inviter.user.name, url: `${dashboardOrigin}/accept-invitation?id=${id}` })),
        organizationHooks: {
          beforeCreateOrganization: async ({ organization }) => {
            if (!signupsOpen()) throw new APIError("FORBIDDEN", { code: "SIGNUPS_CLOSED", message: "New organizations cannot be created for now. Ask your team for an invitation, or try again later." });
            return { data: { name: organizationName(organization.name) } };
          },
          beforeUpdateOrganization: async ({ organization }) => {
            if (organization.name !== undefined) organizationName(organization.name);
          },
          // An invitation is worth what its sender may still do: a removed admin must not come back through one.
          beforeAcceptInvitation: async ({ invitation, organization }) => {
            if (await suspended(organization.id)) throw new APIError("FORBIDDEN", { message: SUSPENDED_MESSAGE });
            const sender = await prisma.member.findFirst({ where: { organizationId: organization.id, userId: invitation.inviterId, role: { in: ["owner", "admin"] } } });
            if (!sender) throw new APIError("FORBIDDEN", { message: "The person who invited you can no longer invite people. Ask for a new invitation." });
          },
          // Their open sessions leave the organization too, so the dashboard asks for another one.
          afterRemoveMember: async ({ member }) =>
            void (await prisma.authSession.updateMany({ where: { userId: member.userId, activeOrganizationId: member.organizationId }, data: { activeOrganizationId: null } })),
        },
      }),
      jwt({
        schema: { jwks: { modelName: "authKey" } },
        disableSettingJwtHeader: true,
        jwt: { expirationTime: "5m", definePayload: ({ session }) => ({ sid: session.id, org: (session.activeOrganizationId as string | null | undefined) ?? null }) },
      }),
    ],
  });

  const resolved = new WeakMap<FastifyRequest, ReturnType<Authenticate>>();

  /** Who a token belongs to right now: nobody once the session ended, without an organization once the membership did. */
  async function whoIs(token: string): Promise<ReturnType<Authenticate>> {
    const { payload } = await auth.api.verifyJWT({ body: { token } });
    const { sub, sid, org } = (payload ?? {}) as { sub?: string; sid?: unknown; org?: unknown };
    if (!sub || typeof sid !== "string") return {};
    const session = await prisma.authSession.findFirst({
      where: { id: sid, userId: sub, expiresAt: { gt: new Date() } },
      select: { user: { select: { members: { where: { organizationId: typeof org === "string" ? org : "" }, select: { role: true, organizationId: true, organization: { select: { name: true } } } } } } },
    });
    if (!session) return {};
    const member = session.user.members[0];
    if (!member) return { userId: sub };
    return { userId: sub, orgId: member.organizationId, orgSlug: member.organization.name, orgRole: orgRoleOf(member.role) };
  }

  return {
    auth,
    /** Reads what the request hook resolved; nobody when the request carried no valid token. */
    authenticate: ((req) => resolved.get(req) ?? {}) satisfies Authenticate,
    async register(app: FastifyInstance) {
      app.addHook("onRequest", async (req) => {
        const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
        if (token && !OTHER_CREDENTIALS.test(req.url) && !req.url.startsWith(`${BASE_PATH}/`)) resolved.set(req, await whoIs(token));
      });
      await app.register(async (routes) => {
        // The library reads the raw body itself.
        routes.removeAllContentTypeParsers();
        routes.addContentTypeParser("*", { parseAs: "string" }, (_req, body, done) => done(null, body));
        routes.get(`${BASE_PATH}/providers`, async () => ({ google: Boolean(google) }));
        // Everything the dashboard's frame needs, in one request. `disableRefresh`: renewing the session also renews its cookie,
        // which only the library's own routes send back (/token, asked every few minutes).
        routes.get(`${BASE_PATH}/me`, async (req, reply): Promise<SignedIn> => {
          reply.header("cache-control", "no-store");
          const current = await auth.api.getSession({ headers: fromNodeHeaders(req.headers), query: { disableRefresh: true } });
          if (!current) return { user: null, sessionId: null, orgId: null, organizations: [] };
          const { id, name, email, image } = current.user;
          const members = await prisma.member.findMany({ where: { userId: id }, orderBy: { createdAt: "asc" }, select: { role: true, organization: { select: { id: true, name: true } } } });
          const organizations = members.map((m) => ({ ...m.organization, role: m.role }));
          const active = current.session.activeOrganizationId;
          return { user: { id, name, email, image: image ?? null }, sessionId: current.session.id, orgId: organizations.find((o) => o.id === active)?.id ?? null, organizations };
        });
        /** Confirms a new address: the link from the mailbox and the account's password together. Then signs in. */
        routes.post(`${BASE_PATH}/confirm-email`, async (req, reply) => {
          const { token, password } = confirmation.parse(JSON.parse(String(req.body || "{}")));
          const claims = await verifyJWT(token, secret);
          const user = typeof claims?.email === "string" && !claims.updateTo ? await prisma.user.findUnique({ where: { email: claims.email }, include: { accounts: { where: { providerId: "credential" } } } }) : null;
          if (!user) return reply.code(400).send({ message: "This link no longer works. Sign in to get a new one." });
          const hash = user.accounts[0]?.password;
          if (!hash || !(await verifyPassword({ hash, password })))
            return reply.code(401).send({ message: "This is not the password of this account. Choose Forgot password to set a new one." });
          await confirmMailbox(user.id);
          return forward(req, reply, "/sign-in/email", JSON.stringify({ email: user.email, password }));
        });
        routes.route({
          method: ["GET", "POST"],
          url: `${BASE_PATH}/*`,
          handler: (req, reply) => forward(req, reply, req.url.slice(BASE_PATH.length), req.body),
        });

        async function forward(req: FastifyRequest, reply: FastifyReply, path: string, body: unknown) {
          const headers = fromNodeHeaders(req.headers);
          headers.set("x-client-ip", req.ip);
          headers.delete("content-length"); // of the browser's body, not always this one
          const res = await auth.handler(
            new Request(new URL(BASE_PATH + path, dashboardOrigin), { method: req.method, headers, ...(req.method === "POST" && typeof body === "string" && { body }) }),
          );
          reply.code(res.status);
          res.headers.forEach((value, key) => {
            if (key !== "set-cookie") reply.header(key, value);
          });
          const cookies = res.headers.getSetCookie();
          const session = cookies.findLast((c) => /^[^=]*session_token=/.test(c));
          if (session) {
            const secure = /;\s*secure/i.test(session) ? "; Secure" : "";
            const signedIn = !/^[^=]*=;/.test(session) && !/;\s*max-age=0\b/i.test(session);
            cookies.push(`${MARKER_COOKIE}=${signedIn ? 1 : ""}; Path=/; SameSite=Lax; Max-Age=${signedIn ? 7 * DAY : 0}${secure}`);
          }
          if (cookies.length) reply.header("set-cookie", cookies);
          return reply.header("cache-control", "no-store").send(res.body ? await res.text() : null);
        }
      });
    },
  };
}

/** Sign-in as configured in .env. Without an email provider, the links are in the log on a developer's machine and lost anywhere else. */
export function identityFromEnv({ dashboardOrigin, mail, log, signupsOpen }: { dashboardOrigin: string; mail: () => PlatformMail | null; log: FastifyBaseLogger; signupsOpen?: () => boolean }) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("BETTER_AUTH_SECRET is missing or shorter than 32 characters in .env (see .env.example)");
  const clientId = process.env.AUTH_GOOGLE_CLIENT_ID;
  const clientSecret = process.env.AUTH_GOOGLE_CLIENT_SECRET;
  const development = process.env.NODE_ENV !== "production" && new URL(dashboardOrigin).hostname === "localhost";
  return customerIdentity({
    secret,
    dashboardOrigin,
    google: clientId && clientSecret ? { clientId, clientSecret } : null,
    log,
    signupsOpen,
    async send({ to, subject, text, html }) {
      const via = mail();
      if (via) await via.sender.send({ address: via.from, to, subject, text, html });
      else if (development) log.warn(`No email provider (App settings, or RESEND_API_KEY and RESEND_FROM), so this email to ${to} was not sent: ${text}`);
      else log.error("No email provider (App settings, or RESEND_API_KEY and RESEND_FROM): nobody can verify an address, reset a password or be invited");
    },
  });
}

export type CustomerIdentity = ReturnType<typeof customerIdentity>;

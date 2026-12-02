// Needs the database from .env to be running (pnpm infra:up && pnpm db:migrate).
// Phase 19: platform administration. Its own sign-in (scrypt, TOTP, two-step login, recovery codes, lockout, per-IP limit,
// sessions, CSRF header), admin management and the CLI; what admins see (never secrets or customer content); suspension on
// every entry point; custom limits; deletion through Clerk and Clerk's webhook; the audit log.
import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { runTurn } from "@workforce/agent-runtime";
import { svixSignature } from "@workforce/channels";
import { prisma } from "@workforce/database";
import {
  defaultEmployeeConfig,
  type CreatedApiKey,
  type PlatformAdminInfo,
  type PlatformMe,
  type PlatformAuditPage,
  type PlatformEnrollmentLink,
  type PlatformOrganizationDetail,
  type PlatformOrganizationPage,
  type PlatformOrganizationSummary,
  type PlatformUsage,
  type PlatformSessionInfo,
  type Workspace,
} from "@workforce/shared";
import { queueDueEvaluations } from "@workforce/evaluation-worker";
import { buildApp } from "./app.ts";
import { quietInsights } from "./inbox.ts";
import { runCli } from "./platform/cli.ts";
import { base32, CODE_FAILED, currentStep, hashPassword, LOGIN_FAILED, matchStep, SESSION_COOKIE, totp, verifyPassword } from "./platform/auth.ts";
import { adminOf, deleteOrgs, headerAuth, newOrg } from "./testing.ts";

const tenant = newOrg();
const gone = newOrg();
const paying = newOrg();
const KEY = "platform-test-key-0123456789abcdef0123";
const webhookSecret = `whsec_${Buffer.from("platform-test-webhook").toString("base64")}`;
const run = randomUUID().slice(0, 8);
const emails = { first: `first-${run}@test.example`, second: `second-${run}@test.example`, locked: `locked-${run}@test.example`, logged: `logged-${run}@test.example` };
const PASSWORD = "correct horse battery staple";
const deletedInClerk: string[] = [];
/** A fresh address per run, so failed attempts from earlier runs (same database) never reach the per-IP limit. */
const IP = `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
const usedIps = [IP];
let app: Awaited<ReturnType<typeof buildApp>>;
let ws: string;
let staff: { cookie: string }; // the first admin's session

type H = Record<string, string>;
/** Writes carry X-Platform-Request: 1 as the dashboard sends it, unless `csrf` is false. */
const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, headers: H = {}, payload?: unknown, opts: { ip?: string; csrf?: boolean } = {}) =>
  app.inject({
    method,
    url,
    remoteAddress: opts.ip ?? IP,
    headers: { ...(method !== "GET" && opts.csrf !== false && { "x-platform-request": "1" }), ...headers },
    ...(payload !== undefined && { payload: payload as object }),
  });

const cookieOf = (res: Awaited<ReturnType<typeof call>>) => {
  const set = String(res.headers["set-cookie"]);
  assert.match(set, new RegExp(`^${SESSION_COOKIE}=[A-Za-z0-9_-]{43};`));
  for (const attr of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/api/platform"]) assert.ok(set.includes(attr), `cookie has ${attr}`);
  return { cookie: set.split(";")[0]! };
};

/** Follows an enrollment link as the dashboard does: password, then a code from the new authenticator. */
async function enroll(url: string) {
  const token = url.split("/platform/enroll/")[1]!;
  assert.equal((await call("GET", `/platform/auth/enroll/${token}`)).statusCode, 200);
  const start = await call("POST", `/platform/auth/enroll/${token}/start`, {}, { password: PASSWORD });
  assert.equal(start.statusCode, 200, start.body);
  const { secret, otpauthUri, qrDataUrl } = start.json<{ secret: string; otpauthUri: string; qrDataUrl: string }>();
  assert.ok(otpauthUri.startsWith(`otpauth://totp/AI%20Workforce%20OS:`) && otpauthUri.includes(`secret=${secret}&issuer=AI%20Workforce%20OS`));
  assert.match(qrDataUrl, /^data:image\/png;base64,/);
  const done = await call("POST", `/platform/auth/enroll/${token}/finish`, {}, { code: totp(secret, currentStep()) });
  assert.equal(done.statusCode, 200, done.body);
  return { token, secret, recoveryCodes: done.json<{ recoveryCodes: string[] }>().recoveryCodes, session: cookieOf(done) };
}

/** A code the server has not seen yet: moves the account's last accepted step back (tests sign in many times a minute). */
async function freshCode(email: string, secret: string) {
  await prisma.platformAdmin.update({ where: { email }, data: { totpLastStep: currentStep() - 2 } });
  return totp(secret, currentStep());
}

const login = (email: string, password = PASSWORD, ip?: string) => call("POST", "/platform/auth/login", {}, { email, password }, { ip });
async function signIn(email: string, secret: string) {
  const challenge = (await login(email)).json<{ challenge: string }>().challenge;
  const res = await call("POST", "/platform/auth/verify", {}, { challenge, code: await freshCode(email, secret) });
  assert.equal(res.statusCode, 200, res.body);
  return cookieOf(res);
}

const adminId = async (email: string) => (await prisma.platformAdmin.findUniqueOrThrow({ where: { email } })).id;

let first: Awaited<ReturnType<typeof enroll>>;
let lockedTotp: string; // the locked admin's authenticator secret

before(async () => {
  process.env.PLATFORM_AUTH_KEY = KEY; // for the CLI
  app = await buildApp({
    authenticate: headerAuth,
    logger: false,
    billing: { stripe: null, enforced: true },
    platform: {
      clerk: { deleteOrganization: async (id) => void deletedInClerk.push(id), members: async () => [{ name: "Asha Rao", email: "asha@example.com", role: "org:admin" }] },
      clerkWebhookSecret: webhookSecret,
      keys: { current: KEY },
    },
  });
  for (const org of [tenant, gone, paying]) await call("GET", "/workspaces", adminOf(org));
  ws = ((await call("GET", "/workspaces", adminOf(tenant))).json() as Workspace[])[0]!.id;
  const link = await runCli(["create-admin", "--email", emails.first, "--name", "First Admin"], () => {});
  first = await enroll(link.url);
  staff = first.session;
});

after(async () => {
  const ids = (await prisma.platformAdmin.findMany({ where: { email: { in: Object.values(emails) } }, select: { id: true } })).map((a) => a.id);
  await deleteOrgs(tenant, gone, paying);
  await prisma.platformAdmin.deleteMany({ where: { id: { in: ids } } });
  await prisma.platformAuditLog.deleteMany({ where: { OR: [{ organizationId: { in: [tenant, gone, paying] } }, { actorId: { in: ids } }, { ip: { in: usedIps } }] } });
  await app.close();
});

test("TOTP: RFC 6238 SHA-1 vectors; one step either side passes, two fail, a used step is refused", () => {
  const secret = base32(Buffer.from("12345678901234567890"));
  // RFC 6238 appendix B (8 digits); 6-digit codes are their last six digits.
  for (const [time, code] of [[59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"], [1234567890, "89005924"], [2000000000, "69279037"], [20000000000, "65353130"]] as const)
    assert.equal(totp(secret, Math.floor(time / 30)), code.slice(2));
  const now = Date.now();
  const step = currentStep(now);
  for (const s of [step - 1, step, step + 1]) assert.equal(matchStep(secret, totp(secret, s), null, now), s);
  for (const s of [step - 2, step + 2]) assert.equal(matchStep(secret, totp(secret, s), null, now), null);
  assert.equal(matchStep(secret, totp(secret, step), step, now), null, "a code from the last accepted step is refused");
});

test("scrypt: the stored format round-trips; a wrong password fails", async () => {
  const stored = await hashPassword(PASSWORD);
  assert.match(stored, /^scrypt\$32768\$8\$1\$[^$]+\$[^$]+$/);
  assert.equal(await verifyPassword(PASSWORD, stored), true);
  assert.equal(await verifyPassword("wrong password!!", stored), false);
  assert.equal(await verifyPassword(PASSWORD, null), false);
});

test("enrollment: bad links 404, weak passwords 400, a wrong code leaves the account unenrolled, the link works once", async () => {
  assert.equal((await call("GET", `/platform/auth/enroll/${"x".repeat(43)}`)).statusCode, 404);
  const invite = await call("POST", "/platform/admins", staff, { email: emails.second, name: "Second Admin" });
  assert.equal(invite.statusCode, 201);
  assert.equal((await call("POST", "/platform/admins", staff, { email: emails.second, name: "Again" })).statusCode, 409);
  const token = invite.json<PlatformEnrollmentLink>().url.split("/platform/enroll/")[1]!;
  for (const password of ["short", emails.second, "password1234"])
    assert.equal((await call("POST", `/platform/auth/enroll/${token}/start`, {}, { password })).statusCode, 400, password);
  await call("POST", `/platform/auth/enroll/${token}/start`, {}, { password: PASSWORD });
  assert.equal((await call("POST", `/platform/auth/enroll/${token}/finish`, {}, { code: "000000" })).statusCode, 400);
  assert.equal((await prisma.platformAdmin.findUniqueOrThrow({ where: { email: emails.second } })).enrolledAt, null);

  const second = await enroll(invite.json<PlatformEnrollmentLink>().url);
  assert.equal(second.recoveryCodes.length, 10);
  for (const c of second.recoveryCodes) assert.match(c, /^[a-z2-7]{4}-[a-z2-7]{4}$/);
  assert.equal((await call("GET", `/platform/auth/enroll/${token}`)).statusCode, 404, "the link is used up");

  const expired = await runCli(["reset-2fa", "--email", emails.second], () => {});
  await prisma.platformEnrollment.updateMany({ where: { adminId: await adminId(emails.second) }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await call("GET", `/platform/auth/enroll/${expired.url.split("/platform/enroll/")[1]}`)).statusCode, 404, "expired");
});

test("login: generic 401s, challenge single use, a recovery code works once; Clerk sessions and missing headers refused", async () => {
  for (const res of [await login(`nobody-${run}@test.example`), await login(emails.first, "wrong password!!")])
    assert.deepEqual([res.statusCode, res.json<{ error: string }>().error], [401, LOGIN_FAILED]);

  const challenge = (await login(emails.first)).json<{ challenge: string }>().challenge;
  const wrong = await call("POST", "/platform/auth/verify", {}, { challenge, code: "000000" });
  assert.deepEqual([wrong.statusCode, wrong.json<{ error: string }>().error], [401, CODE_FAILED]);
  const ok = await call("POST", "/platform/auth/verify", {}, { challenge, code: await freshCode(emails.first, first.secret) });
  cookieOf(ok);
  assert.equal((await call("POST", "/platform/auth/verify", {}, { challenge, code: await freshCode(emails.first, first.secret) })).statusCode, 401, "challenge reused");
  const stale = (await login(emails.first)).json<{ challenge: string }>().challenge;
  await prisma.platformLoginChallenge.updateMany({ where: { adminId: await adminId(emails.first), usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await call("POST", "/platform/auth/verify", {}, { challenge: stale, code: await freshCode(emails.first, first.secret) })).statusCode, 401, "challenge expired");

  const recovery = first.recoveryCodes[0]!;
  const viaRecovery = async () =>
    call("POST", "/platform/auth/verify", {}, { challenge: (await login(emails.first)).json<{ challenge: string }>().challenge, recoveryCode: recovery.toUpperCase() });
  cookieOf(await viaRecovery());
  assert.equal((await viaRecovery()).statusCode, 401, "a recovery code works once");
  await prisma.platformAdmin.update({ where: { email: emails.first }, data: { failedAttempts: 0, lockedUntil: null } });

  // A Clerk organization admin is nobody here; writes without the header are refused before anything else.
  for (const url of ["/platform/auth/me", "/platform/organizations", "/platform/organizations/summary", `/platform/organizations/${tenant}`, "/platform/usage?from=2026-01-01&to=2026-02-01", "/platform/health", "/platform/audit", "/platform/admins", "/platform/auth/sessions"])
    assert.equal((await call("GET", url, adminOf(tenant))).statusCode, 401, url);
  assert.equal((await call("POST", `/platform/organizations/${tenant}/suspend`, staff, { reason: "x" }, { csrf: false })).statusCode, 403);
  assert.equal((await call("GET", "/platform/auth/me", { cookie: `${SESSION_COOKIE}=forged` })).statusCode, 401);
});

test("lockout after 5 failures (same 401 with the right password), lifted after 15 minutes; the 21st failure from one IP is 429", async () => {
  const printed: string[] = [];
  const link = await runCli(["create-admin", "--email", emails.locked, "--name", "Locked Admin"], (line) => printed.push(line));
  assert.ok(printed.join("\n").includes(link.url), "the CLI prints the enrollment link");
  const locked = await enroll(link.url);
  lockedTotp = locked.secret;
  for (let i = 0; i < 5; i++) await login(emails.locked, "wrong password!!");
  const res = await login(emails.locked);
  assert.deepEqual([res.statusCode, res.json<{ error: string }>().error], [401, LOGIN_FAILED]);
  assert.ok((await prisma.platformAdmin.findUniqueOrThrow({ where: { email: emails.locked } })).lockedUntil);
  await prisma.platformAdmin.update({ where: { email: emails.locked }, data: { lockedUntil: new Date(Date.now() - 1000) } });
  await signIn(emails.locked, locked.secret);

  const ip = `10.255.${randomInt(256)}.${randomInt(1, 255)}`;
  usedIps.push(ip);
  for (let i = 0; i < 20; i++) assert.equal((await login(`nobody-${run}@test.example`, "x", ip)).statusCode, 401);
  const limited = await login(emails.first, PASSWORD, ip);
  assert.equal(limited.statusCode, 429);
  assert.ok(Number(limited.headers["retry-after"]) > 0);
});

test("sessions: idle and absolute expiry, logout, password change ends others, disabled admins, own 2FA and last admin protected", async () => {
  const s1 = await signIn(emails.first, first.secret);
  const s2 = await signIn(emails.first, first.secret);
  const sessions = (await call("GET", "/platform/auth/sessions", s1)).json<PlatformSessionInfo[]>();
  assert.ok(sessions.filter((s) => s.current).length === 1 && sessions.length >= 2);

  const idle = await signIn(emails.first, first.secret);
  const [latest] = await prisma.platformSession.findMany({ where: { adminId: await adminId(emails.first) }, orderBy: { createdAt: "desc" }, take: 1 });
  await prisma.platformSession.update({ where: { id: latest!.id }, data: { lastSeenAt: new Date(Date.now() - 31 * 60_000) } });
  assert.equal((await call("GET", "/platform/auth/me", idle)).statusCode, 401, "idle 31 minutes");
  const old = await signIn(emails.first, first.secret);
  const [newest] = await prisma.platformSession.findMany({ where: { adminId: await adminId(emails.first) }, orderBy: { createdAt: "desc" }, take: 1 });
  await prisma.platformSession.update({ where: { id: newest!.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await call("GET", "/platform/auth/me", old)).statusCode, 401, "8 hours absolute");

  const out = await signIn(emails.first, first.secret);
  assert.equal((await call("POST", "/platform/auth/logout", out)).statusCode, 200);
  assert.equal((await call("GET", "/platform/auth/me", out)).statusCode, 401);

  const changed = await call("POST", "/platform/auth/password", s1, { currentPassword: PASSWORD, newPassword: PASSWORD, code: await freshCode(emails.first, first.secret) });
  assert.equal(changed.statusCode, 200, changed.body);
  assert.equal((await call("GET", "/platform/auth/me", s1)).statusCode, 200);
  assert.equal((await call("GET", "/platform/auth/me", s2)).statusCode, 401, "other sessions end");
  assert.equal((await call("GET", "/platform/auth/me", staff)).statusCode, 401);
  staff = s1;

  const regen = await call("POST", "/platform/auth/recovery-codes", staff, { code: await freshCode(emails.first, first.secret) });
  assert.equal(regen.json<{ recoveryCodes: string[] }>().recoveryCodes.length, 10);
  first.recoveryCodes = regen.json<{ recoveryCodes: string[] }>().recoveryCodes;

  const me = await adminId(emails.first);
  assert.equal((await call("POST", `/platform/admins/${me}/reset-2fa`, staff)).statusCode, 400, "not your own 2FA");
  const lockedId = await adminId(emails.locked);
  const lockedSession = await signIn(emails.locked, lockedTotp);
  assert.equal((await call("POST", `/platform/admins/${lockedId}/disable`, staff)).statusCode, 200);
  assert.equal((await call("GET", "/platform/auth/me", lockedSession)).statusCode, 401, "a disabled admin's session ends");
  assert.equal((await login(emails.locked)).statusCode, 401);
  assert.equal((await call("POST", `/platform/admins/${lockedId}/enable`, staff)).statusCode, 200);
  const list = (await call("GET", "/platform/admins", staff)).json<PlatformAdminInfo[]>();
  assert.equal(list.find((a) => a.email === emails.locked)?.status, "ACTIVE");
  // Marketplace reviewer: off by default, granted and revoked by any admin, audited, shown on /me.
  assert.equal(list.find((a) => a.email === emails.locked)?.marketplaceReviewer, false);
  assert.equal((await call("POST", `/platform/admins/${me}/marketplace-reviewer`, staff, { enabled: "yes" })).statusCode, 400);
  assert.equal((await call("POST", `/platform/admins/${me}/marketplace-reviewer`, staff, { enabled: true }, { csrf: false })).statusCode, 403);
  assert.equal((await call("POST", `/platform/admins/${me}/marketplace-reviewer`, staff, { enabled: true })).statusCode, 200);
  assert.equal((await call("GET", "/platform/auth/me", staff)).json<PlatformMe>().admin.marketplaceReviewer, true);
  assert.equal((await call("POST", `/platform/admins/${me}/marketplace-reviewer`, staff, { enabled: false })).statusCode, 200);
  assert.equal((await call("GET", "/platform/marketplace/review", staff)).statusCode, 403, "revoked at once");
  const reviewerLog = await prisma.platformAuditLog.findMany({ where: { actorId: me, action: { startsWith: "marketplace_reviewer_" } }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(reviewerLog.map((r) => r.action), ["marketplace_reviewer_granted", "marketplace_reviewer_revoked"]);
  // The last-active-admin rule, when the development database has no other admins.
  const others = await prisma.platformAdmin.count({ where: { status: "ACTIVE", email: { notIn: [emails.first] } } });
  await prisma.platformAdmin.updateMany({ where: { email: { in: [emails.second, emails.locked] } }, data: { status: "DISABLED" } });
  if (others === 2) assert.equal((await call("POST", `/platform/admins/${me}/disable`, staff)).statusCode, 409);
  await prisma.platformAdmin.updateMany({ where: { email: { in: [emails.second, emails.locked] } }, data: { status: "ACTIVE" } });

  // Reset 2FA by another admin: sessions end, the old authenticator stops working, a new link is issued.
  const reset = await call("POST", `/platform/admins/${lockedId}/reset-2fa`, staff);
  assert.equal(reset.statusCode, 200);
  assert.match(reset.json<PlatformEnrollmentLink>().url, /\/platform\/enroll\//);
  assert.equal((await login(emails.locked)).statusCode, 401, "not enrolled any more");
});

test("organizations: paging, search, filters, summary; detail has members and hints, never secrets or customer content", async () => {
  await prisma.providerConnection.create({
    data: { organizationId: tenant, providerType: "llm", providerId: "openai", displayName: "OpenAI main", encryptedCredentials: "v2:sealed-secret", credentialHints: { apiKey: "…abcd" }, createdBy: "user_admin" },
  });
  const res = await call("GET", `/platform/organizations/${tenant}`, staff);
  const detail = res.json<PlatformOrganizationDetail>();
  assert.deepEqual(detail.members, [{ name: "Asha Rao", email: "asha@example.com", role: "org:admin" }]);
  assert.deepEqual(detail.providers.map((p) => [p.name, p.hints.apiKey]), [["OpenAI main", "…abcd"]]);
  assert.deepEqual(detail.workspaceList.map((w) => w.name), ["Default"]);
  assert.equal(detail.audit[0]?.action, "viewed_detail");
  for (const forbidden of [/sealed-secret/, /encryptedCredentials/, /passwordHash/, /totpSecret/, /keyHash/, /"secret"/, /tokenHash/]) assert.doesNotMatch(res.body, forbidden);

  const page = (await call("GET", `/platform/organizations?q=${tenant}`, staff)).json<PlatformOrganizationPage>();
  assert.deepEqual(page.data.map((o) => [o.id, o.status, o.plan]), [[tenant, "ACTIVE", "free"]]);
  const one = (await call("GET", "/platform/organizations?limit=1", staff)).json<PlatformOrganizationPage>();
  assert.equal(one.data.length, 1);
  assert.ok(one.nextCursor);
  const next = (await call("GET", `/platform/organizations?limit=1&cursor=${encodeURIComponent(one.nextCursor!)}`, staff)).json<PlatformOrganizationPage>();
  assert.notEqual(next.data[0]?.id, one.data[0]?.id);
  assert.equal((await call("GET", `/platform/organizations?q=${tenant}&plan=growth`, staff)).json<PlatformOrganizationPage>().data.length, 0);
  assert.equal((await call("GET", `/platform/organizations?q=${tenant}&status=suspended`, staff)).json<PlatformOrganizationPage>().data.length, 0);
  const summary = (await call("GET", "/platform/organizations/summary", staff)).json<PlatformOrganizationSummary>();
  assert.equal(summary.total, summary.active + summary.suspended);
  assert.equal(Object.values(summary.byPlan).reduce((a, b) => a + b, 0), summary.total);
  assert.equal((await call("GET", "/platform/usage?from=2026-01-01&to=2027-06-01", staff)).statusCode, 400, "more than 366 days");
  // The trend has one row per day of the range (zeros included), in order.
  const usage = (await call("GET", "/platform/usage?from=2026-01-01&to=2026-01-08", staff)).json<PlatformUsage>();
  assert.deepEqual(usage.daily.map((d) => d.date), ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05", "2026-01-06", "2026-01-07"]);
  assert.equal((await call("GET", "/platform/health", staff)).statusCode, 200);
});

test("log lines never carry a password, authenticator secret, code, recovery code, challenge, session or enrollment token", async () => {
  const lines: string[] = [];
  const main = app;
  app = await buildApp({ authenticate: headerAuth, logger: { stream: { write: (line) => void lines.push(line) } }, platform: { clerk: null, clerkWebhookSecret: null, keys: { current: KEY } } });
  try {
    const email = emails.logged;
    const link = (await call("POST", "/platform/admins", staff, { email, name: "Logged Admin" })).json<PlatformEnrollmentLink>();
    const enrolled = await enroll(link.url);
    const challenge = (await login(email)).json<{ challenge: string }>().challenge;
    const code = await freshCode(email, enrolled.secret);
    const session = cookieOf(await call("POST", "/platform/auth/verify", {}, { challenge, code }));
    await call("POST", "/platform/auth/verify", {}, { challenge: (await login(email)).json<{ challenge: string }>().challenge, recoveryCode: enrolled.recoveryCodes[0] });
    await call("POST", "/platform/auth/password", session, { currentPassword: PASSWORD, newPassword: `${PASSWORD} two`, code: await freshCode(email, enrolled.secret) });
    await login(email, "wrong password!!");
    assert.ok(lines.length > 10, "requests were logged");
    const log = lines.join("\n");
    for (const s of [PASSWORD, enrolled.secret, enrolled.token, challenge, session.cookie.split("=")[1]!, ...enrolled.recoveryCodes])
      assert.ok(!log.includes(s), `the log contains ${s.slice(0, 4)}…`);
    // Six digits can occur in timestamps by chance; a logged code would be a quoted value.
    assert.ok(!log.includes(`"${code}"`), "the log contains the code");
  } finally {
    await app.close();
    app = main;
  }
});

/** Field names that would carry customer content or secrets; none may appear anywhere in a platform admin's response. */
const FORBIDDEN_KEYS = new Set([
  "content",
  "text",
  "transcript",
  "value",
  "profile",
  "messages",
  "memories",
  "secret",
  "keyHash",
  "encryptedSecret",
  "encryptedCredentials",
  "passwordHash",
  "totpSecretSealed",
  "pendingSecretSealed",
  "tokenHash",
  "codeHash",
  "challengeHash",
]);
/** Paths of fields that carry text or structure; counts and flags (a number named `messages`) carry no content. */
const keysOf = (v: unknown, path = ""): string[] =>
  Array.isArray(v)
    ? v.flatMap((x, i) => keysOf(x, `${path}[${i}]`))
    : v && typeof v === "object"
      ? Object.entries(v).flatMap(([k, x]) => [...(typeof x === "number" || typeof x === "boolean" || x === null ? [] : [`${path}.${k}`]), ...keysOf(x, `${path}.${k}`)])
      : [];

test("no platform response carries messages, memory, profiles, document text, transcripts, secrets or key hashes", async () => {
  const mark = `leak-${run}`;
  const created = await call("POST", `/workspaces/${ws}/employees`, adminOf(tenant), { ...defaultEmployeeConfig(), name: "Ava", role: "Support" });
  assert.equal(created.statusCode, 201, created.body);
  const employeeId = created.json<{ id: string }>().id;
  try {
    const conversation = await prisma.conversation.create({ data: { organizationId: tenant, workspaceId: ws, employeeId, title: `${mark}-title`, createdBy: "user_admin" } });
    await prisma.conversationMessage.create({ data: { organizationId: tenant, workspaceId: ws, conversationId: conversation.id, role: "USER", content: `${mark}-message` } });
    const customer = await prisma.customer.create({ data: { organizationId: tenant, workspaceId: ws, externalId: `${mark}-customer` } });
    await prisma.customerProfile.create({ data: { customerId: customer.id, name: `${mark}-profile`, email: `${mark}@customer.example` } });
    await prisma.customerMemory.create({ data: { customerId: customer.id, category: "fact", key: "budget", value: `${mark}-memory` } });
    const source = await prisma.knowledgeSource.create({ data: { organizationId: tenant, workspaceId: ws, name: "Docs", createdBy: "user_admin" } });
    const document = await prisma.knowledgeDocument.create({ data: { organizationId: tenant, workspaceId: ws, sourceId: source.id, name: "faq.txt", kind: "txt", sizeBytes: 10, createdBy: "user_admin" } });
    await prisma.knowledgeChunk.create({ data: { id: randomUUID(), organizationId: tenant, workspaceId: ws, sourceId: source.id, documentId: document.id, index: 0, content: `${mark}-document` } });
    const callRow = await prisma.call.create({
      data: { organizationId: tenant, workspaceId: ws, employeeId, employeeVersion: 1, direction: "INBOUND", status: "COMPLETED", from: "+15550001", to: "+15550002", greeting: `${mark}-greeting` },
    });
    await prisma.callTranscript.create({ data: { callId: callRow.id, speaker: "CUSTOMER", text: `${mark}-transcript`, offsetMs: 0 } });
    await prisma.webhookEndpoint.create({ data: { organizationId: tenant, workspaceId: ws, url: "https://hooks.example/x", encryptedSecret: `${mark}-webhook-secret`, createdBy: "user_admin" } });
    const apiKey = (await call("POST", "/developer/api-keys", adminOf(tenant), { name: "Scan", workspaceId: ws, scopes: ["employees:read"] })).json<CreatedApiKey>();
    const keyHash = (await prisma.apiKey.findFirstOrThrow({ where: { organizationId: tenant, name: "Scan" } })).hash;

    const today = new Date().toISOString().slice(0, 10);
    const urls = [
      "/platform/auth/me",
      "/platform/auth/sessions",
      "/platform/admins",
      "/platform/organizations",
      `/platform/organizations?q=${tenant}`,
      "/platform/organizations/summary",
      `/platform/organizations/${tenant}`,
      `/platform/usage?from=2026-01-01&to=${today}T23:59:59Z`,
      "/platform/health",
      "/platform/audit",
      `/platform/audit?organizationId=${tenant}`,
    ];
    for (const url of urls) {
      const res = await call("GET", url, staff);
      assert.equal(res.statusCode, 200, `${url}: ${res.body}`);
      for (const needle of [mark, apiKey.secret, keyHash, KEY, first.secret, ...first.recoveryCodes])
        assert.ok(!res.body.includes(needle), `${url} leaks ${needle === mark ? "customer content" : "a secret"}`);
      for (const path of keysOf(res.json())) assert.ok(!FORBIDDEN_KEYS.has(path.split(".").at(-1)!.replace(/\[\d+\]$/, "")), `${url} has the field ${path}`);
    }
  } finally {
    // The later tests count conversations and employees (the Free plan allows one).
    await prisma.call.deleteMany({ where: { organizationId: tenant } });
    await prisma.conversation.deleteMany({ where: { organizationId: tenant } });
    await prisma.aiEmployee.deleteMany({ where: { id: employeeId } });
    await prisma.platformAuditLog.deleteMany({ where: { organizationId: tenant } });
  }
});

test("suspension: reads allowed, writes 403, /v1 403 organization_suspended, no AI answer and nothing saved; reinstating restores", async () => {
  await prisma.platformAuditLog.deleteMany({ where: { organizationId: tenant } });
  const key = (await call("POST", "/developer/api-keys", adminOf(tenant), { name: "Integration", workspaceId: ws, scopes: ["employees:read", "employees:write"] })).json<CreatedApiKey>();
  // For the sweeps: a quiet conversation with an AI reply. For the hook: a workflow with a webhook URL.
  const created = await call("POST", `/workspaces/${ws}/employees`, adminOf(tenant), { ...defaultEmployeeConfig(), name: "Ava", role: "Support" });
  assert.equal(created.statusCode, 201, created.body);
  const employeeId = created.json<{ id: string }>().id;
  try {
    const quiet = await prisma.conversation.create({ data: { organizationId: tenant, workspaceId: ws, employeeId, title: "Quiet", createdBy: "user_admin" } });
    await prisma.conversationMessage.create({ data: { organizationId: tenant, workspaceId: ws, conversationId: quiet.id, role: "ASSISTANT", content: "Hello" } });
    const hookToken = `hook-${run}`;
    const workflow = await prisma.workflow.create({ data: { organizationId: tenant, workspaceId: ws, name: "Hook", hookToken, createdBy: "user_admin" } });
    const hook = () => app.inject({ method: "POST", url: `/hooks/workflows/${workflow.id}/${hookToken}`, payload: {} });

    assert.equal((await call("POST", `/platform/organizations/${tenant}/suspend`, staff, {})).statusCode, 400, "a reason is required");
    assert.equal((await call("POST", `/platform/organizations/${tenant}/suspend`, staff, { reason: "Unpaid invoices" })).statusCode, 200);
    assert.equal((await call("POST", `/platform/organizations/${tenant}/suspend`, staff, { reason: "Again" })).statusCode, 409);

    assert.equal((await call("GET", "/workspaces", adminOf(tenant))).statusCode, 200, "reads work");
    const write = await call("POST", "/workspaces", adminOf(tenant), { name: "Second" });
    assert.deepEqual([write.statusCode, write.json<{ error: string }>().error], [403, "This organization is suspended. Contact support."]);
    const bearer = { authorization: `Bearer ${key.secret}` };
    assert.equal((await call("GET", "/v1/employees", bearer)).statusCode, 200);
    const v1 = await call("POST", "/v1/employees", bearer, { ...defaultEmployeeConfig(), name: "Ava", role: "Support" });
    assert.deepEqual([v1.statusCode, v1.json<{ error: { type: string } }>().error.type], [403, "organization_suspended"]);

    const before = await prisma.conversation.count({ where: { organizationId: tenant } });
    const provider = { name: "never", stream: () => { throw new Error("the model must not be called"); } };
    const events = [];
    for await (const e of runTurn({ provider, organizationId: tenant, workspaceId: ws, employeeId: "e", userMessage: "hi", employee: defaultEmployeeConfig(), timeoutMs: 1000 } as never)) events.push(e);
    assert.deepEqual(events.map((e) => [e.type, (e as { kind?: string }).kind]), [["error", "suspended"]]);
    assert.equal(await prisma.conversation.count({ where: { organizationId: tenant } }), before, "nothing saved");

    assert.equal((await hook()).statusCode, 403, "workflow hook");
    assert.deepEqual(await quietInsights({ idleMs: 0, organizationId: tenant }), [], "the insights sweep skips it");
    assert.deepEqual(await queueDueEvaluations({ idleMs: 0, organizationId: tenant }), [], "the evaluation sweep skips it");

    assert.equal((await call("GET", `/platform/organizations/${tenant}`, staff)).json<PlatformOrganizationDetail>().health, "suspended");
    assert.equal((await call("POST", `/platform/organizations/${tenant}/reinstate`, staff)).statusCode, 200);
    assert.equal((await call("POST", `/platform/organizations/${tenant}/reinstate`, staff)).statusCode, 409);
    assert.equal((await call("POST", "/workspaces", adminOf(tenant), { name: "Second" })).statusCode, 201, "writes work again");
    assert.notEqual((await hook()).statusCode, 403, "the hook is no longer refused (this workflow is unpublished)");
    assert.deepEqual((await quietInsights({ idleMs: 0, organizationId: tenant })).map((r) => r.conversationId), [quiet.id], "the insights sweep sees it again");

    // suspend, viewed_detail, reinstate: one row each (refused attempts write none).
    const audit = (await call("GET", `/platform/audit?organizationId=${tenant}`, staff)).json<PlatformAuditPage>().data;
    assert.deepEqual(audit.map((a) => a.action).reverse(), ["suspend", "viewed_detail", "reinstate"]);
    // Audit paging: one row per page, newest first, no row twice.
    const p1 = (await call("GET", `/platform/audit?organizationId=${tenant}&limit=1`, staff)).json<PlatformAuditPage>();
    const p2 = (await call("GET", `/platform/audit?organizationId=${tenant}&limit=1&cursor=${encodeURIComponent(p1.nextCursor!)}`, staff)).json<PlatformAuditPage>();
    assert.deepEqual([...p1.data, ...p2.data].map((a) => a.action), ["reinstate", "viewed_detail"]);
    // Category filter: only that category's actions; an unknown category is a 400.
    const orgOnly = (await call("GET", `/platform/audit?organizationId=${tenant}&category=organizations`, staff)).json<PlatformAuditPage>().data;
    assert.deepEqual(orgOnly.map((a) => a.action).reverse(), ["suspend", "viewed_detail", "reinstate"]);
    assert.equal((await call("GET", `/platform/audit?organizationId=${tenant}&category=signins`, staff)).json<PlatformAuditPage>().data.length, 0);
    assert.equal((await call("GET", "/platform/audit?category=nope", staff)).statusCode, 400);
  } finally {
    // The later tests count employees (the Free plan allows one); a failed assertion must not leave the organization suspended.
    await prisma.organization.update({ where: { id: tenant }, data: { status: "ACTIVE", suspendedAt: null, suspendedReason: null, suspendedBy: null } });
    await prisma.workflow.deleteMany({ where: { organizationId: tenant } });
    await prisma.conversation.deleteMany({ where: { organizationId: tenant } });
    await prisma.aiEmployee.deleteMany({ where: { id: employeeId } });
  }
});

test("custom limits replace the plan's, are enforced, cleared with null; invalid values 400", async () => {
  const create = () => call("POST", `/workspaces/${ws}/employees`, adminOf(tenant), { ...defaultEmployeeConfig(), name: "Ava", role: "Support" });
  assert.equal((await call("PUT", `/platform/organizations/${tenant}/limits`, staff, { overrides: { employees: -1 } })).statusCode, 400);
  assert.equal((await call("PUT", `/platform/organizations/${tenant}/limits`, staff, { overrides: { employees: 1.5 } })).statusCode, 400);
  assert.equal((await call("PUT", `/platform/organizations/${tenant}/limits`, staff, { overrides: { employees: 0 } })).statusCode, 200);
  const blocked = await create();
  assert.equal(blocked.statusCode, 402);
  const employees = (await call("GET", `/platform/organizations/${tenant}`, staff)).json<PlatformOrganizationDetail>().limits.find((l) => l.key === "employees")!;
  assert.deepEqual([employees.limit, employees.planLimit, employees.custom], [0, 1, true]);
  assert.equal((await call("PUT", `/platform/organizations/${tenant}/limits`, staff, { overrides: { employees: null } })).statusCode, 200);
  assert.equal((await create()).statusCode, 201, "back on the plan's limit");
});

test("delete: name typed back, active subscriptions refused, Clerk called, its signed webhook deletes the rows (idempotent)", async () => {
  const name = (await prisma.organization.findUniqueOrThrow({ where: { id: gone } })).name;
  assert.equal((await call("DELETE", `/platform/organizations/${gone}`, staff, { confirmName: "nope" })).statusCode, 400);
  await prisma.billingAccount.upsert({ where: { organizationId: paying }, create: { organizationId: paying, plan: "growth", status: "active", stripeSubscriptionId: "sub_test" }, update: {} });
  const payingName = (await prisma.organization.findUniqueOrThrow({ where: { id: paying } })).name;
  assert.equal((await call("DELETE", `/platform/organizations/${paying}`, staff, { confirmName: payingName })).statusCode, 409);
  assert.equal((await call("DELETE", `/platform/organizations/${gone}`, staff, { confirmName: name })).statusCode, 202);
  assert.deepEqual(deletedInClerk, [gone]);
  assert.equal(await prisma.organization.count({ where: { id: gone } }), 1, "rows wait for Clerk's webhook");

  const body = JSON.stringify({ type: "organization.deleted", data: { id: gone, deleted: true } });
  const ts = String(Math.floor(Date.now() / 1000));
  const post = (signature: string, at = ts) =>
    app.inject({ method: "POST", url: "/webhooks/clerk", headers: { "content-type": "application/json", "svix-id": "msg_1", "svix-timestamp": at, "svix-signature": signature }, payload: body });
  assert.equal((await post("v1,bad")).statusCode, 400);
  const stale = String(Math.floor(Date.now() / 1000) - 600);
  assert.equal((await post(`v1,${svixSignature(webhookSecret, "msg_1", stale, body)}`, stale)).statusCode, 400, "older than 5 minutes");
  const signed = `v1,${svixSignature(webhookSecret, "msg_1", ts, body)}`;
  assert.equal((await post(signed)).statusCode, 200);
  assert.equal(await prisma.organization.count({ where: { id: gone } }), 0);
  assert.equal((await post(signed)).statusCode, 200, "a second delivery is harmless");

  const audit = (await call("GET", `/platform/audit?organizationId=${gone}`, staff)).json<PlatformAuditPage>().data;
  assert.deepEqual(audit.map((a) => a.action), ["deleted", "delete_requested"]);
  assert.equal(audit[0]!.actorId, "clerk-webhook");
  assert.equal(audit[1]!.organizationName, name);
});

// Phase 19: platform admins' own sign-in, independent of the customers' sign-in (a compromise there never grants platform access).
// Email + password (scrypt) + a 6-digit authenticator code (TOTP, RFC 6238), mandatory; 10 single-use recovery codes.
// Login is two steps (password -> challenge -> code). Sessions: an opaque random token in an HttpOnly, Secure, SameSite=Strict
// cookie, stored only as its SHA-256; 30 min idle, 8 h at most. Only node:crypto; secrets sealed under PLATFORM_AUTH_KEY.
import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { Prisma, prisma } from "@workforce/database";
import { openCredentials, sealKey } from "@workforce/providers";
import {
  PLATFORM_REQUEST_HEADER,
  PLATFORM_PERMISSION_IDS,
  adminPermissionsSchema,
  marketplaceReviewerSchema,
  platformCodeSchema,
  platformEnrollFinishSchema,
  platformEnrollStartSchema,
  platformInviteSchema,
  platformLoginSchema,
  platformPasswordSchema,
  platformVerifySchema,
  type PlatformAdminInfo,
  type PlatformEnrollmentLink,
  type PlatformEnrollmentStart,
  type PlatformMe,
  type PlatformPermission,
  type PlatformRole,
  type PlatformSessionInfo,
} from "@workforce/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import QRCode from "qrcode";
import { z } from "zod";
import { httpError } from "../auth.ts";

export const SESSION_COOKIE = "platform_session";
const IDLE_MS = 30 * 60_000;
const ABSOLUTE_MS = 8 * 3_600_000;
const SEEN_WRITE_MS = 60_000;
const CHALLENGE_MS = 5 * 60_000;
const ENROLL_MS = 24 * 3_600_000;
const WINDOW_MS = 15 * 60_000;
const MAX_ACCOUNT_FAILURES = 5;
const MAX_IP_FAILURES = 20;
const LOCK_MS = 15 * 60_000;
const RECOVERY_CODES = 10;
const ISSUER = "AI Workforce OS";
export const LOGIN_FAILED = "Email or password is incorrect";
export const CODE_FAILED = "Code is incorrect";

/** PLATFORM_AUTH_KEY (and the previous one while rotating); null turns every /platform/auth route off (503). */
export type PlatformKeys = { current: string; previous?: string | null };

export const platformKeysFromEnv = (): PlatformKeys | null => {
  const current = process.env.PLATFORM_AUTH_KEY ?? "";
  return current.length >= 32 ? { current, previous: process.env.PLATFORM_AUTH_KEY_PREVIOUS || null } : null;
};

export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const randomToken = () => randomBytes(32).toString("base64url");
/** Timing-safe equality of two hex SHA-256 digests (or any equal-length strings). */
const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// ---- passwords (scrypt) ----

const SCRYPT = { N: 2 ** 15, r: 8, p: 1 };
// N=2^15, r=8 needs 32 MiB, exactly Node's default maxmem, which scrypt refuses; allow twice that.
const MAXMEM = 64 * 1024 * 1024;
const scryptAsync = (password: string, salt: Buffer, options: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 64, { ...options, maxmem: MAXMEM }, (err, key) => (err ? reject(err) : resolve(key))));

export async function hashPassword(password: string) {
  const salt = randomBytes(32);
  const key = await scryptAsync(password, salt, SCRYPT);
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64"), key.toString("base64")].join("$");
}

/** Hashed when the email is unknown, so an unknown email costs the same work as a wrong password. */
let decoy: Promise<string> | undefined;

export async function verifyPassword(password: string, stored: string | null | undefined) {
  const [scheme, N, r, p, salt, hash] = (stored ?? (await (decoy ??= hashPassword(randomToken())))).split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const key = await scryptAsync(password, Buffer.from(salt, "base64"), { N: Number(N), r: Number(r), p: Number(p) });
  return stored != null && key.length === expected.length && timingSafeEqual(key, expected);
}

const COMMON_PASSWORDS = new Set([
  "123456789012", "1234567890123", "password1234", "password12345", "passwordpassword", "qwertyuiop12", "qwertyuiopas",
  "iloveyou1234", "letmein12345", "welcome12345", "administrator", "admin1234567", "changeme1234", "abcdefghijkl",
  "aaaaaaaaaaaa", "111111111111", "000000000000", "trustno11234", "monkey123456", "dragon123456", "football1234",
  "baseball1234", "sunshine1234", "princess1234", "superman1234", "qwerty123456", "1q2w3e4r5t6y", "zaq12wsxcde3",
]);

/** The password rules (length is also in the shared schema): not the email, not a well-known password. */
export function passwordProblem(password: string, email: string) {
  if (password.length < 12 || password.length > 128) return "Use 12 to 128 characters";
  const lower = password.toLowerCase();
  if (lower === email.toLowerCase() || lower === email.toLowerCase().split("@")[0]) return "Do not use your email address as the password";
  if (COMMON_PASSWORDS.has(lower)) return "This password is too common";
  return null;
}

// ---- TOTP (RFC 6238: HMAC-SHA1, 6 digits, 30-second steps) ----

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32(bytes: Buffer) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

function fromBase32(text: string) {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of text.replace(/=+$/, "").toUpperCase()) {
    const i = BASE32.indexOf(ch);
    if (i < 0) throw new Error("Invalid base32");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** The code for one 30-second step (RFC 4226 dynamic truncation). */
export function totp(secret: string, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", fromBase32(secret)).update(counter).digest();
  const offset = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

export const currentStep = (now = Date.now()) => Math.floor(now / 30_000);

/** The step the code belongs to (now, or one step either side for clock drift) and newer than `after`, or null. */
export function matchStep(secret: string, code: string, after: number | null, now = Date.now()) {
  const step = currentStep(now);
  let found: number | null = null;
  // Every candidate is compared, so the time taken does not depend on which one matched.
  for (const s of [step - 1, step, step + 1]) {
    const expected = Buffer.from(totp(secret, s));
    if (expected.length === code.length && timingSafeEqual(expected, Buffer.from(code)) && (after === null || s > after)) found = s;
  }
  return found;
}

export const otpauthUri = (secret: string, email: string) =>
  `otpauth://totp/${encodeURIComponent(ISSUER)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(ISSUER)}`;

const openSecret = (sealed: string, keys: PlatformKeys) => openCredentials(sealed, keys).credentials.apiKey!;

/** "abcd-efgh": 40 random bits each, in base32 letters (no 0/1/8/9 to confuse). */
const recoveryCode = () => base32(randomBytes(5)).toLowerCase().replace(/^(.{4})(.{4})$/, "$1-$2");
const normalizeRecovery = (code: string) => code.trim().toLowerCase().replace(/[^a-z2-7]/g, "");

async function replaceRecoveryCodes(db: Prisma.TransactionClient, adminId: string) {
  const codes = Array.from({ length: RECOVERY_CODES }, recoveryCode);
  await db.platformRecoveryCode.deleteMany({ where: { adminId } });
  await db.platformRecoveryCode.createMany({ data: codes.map((c) => ({ adminId, codeHash: sha256(normalizeRecovery(c)) })) });
  return codes;
}

// ---- audit ----

export type AuditInput = { actorId: string; action: string; ip?: string | null; organizationId?: string | null; detail?: Record<string, unknown> };

export const platformAudit = (db: Prisma.TransactionClient, a: AuditInput) =>
  db.platformAuditLog.create({
    data: { actorId: a.actorId, action: a.action, ip: a.ip ?? null, organizationId: a.organizationId ?? null, detail: (a.detail ?? {}) as Prisma.InputJsonValue },
  });

// ---- brute force (counted in the database, so it holds across API processes) ----

const since = (ms: number) => new Date(Date.now() - ms);

/** 429 once an address has failed 20 times in 15 minutes. */
async function guardIp(ip: string) {
  const failures = await prisma.platformAuditLog.count({ where: { ip, action: "login_failed", createdAt: { gte: since(WINDOW_MS) } } });
  if (failures >= MAX_IP_FAILURES) throw Object.assign(httpError(429, "Too many attempts. Try again later."), { retryAfterSec: WINDOW_MS / 1000 });
}

type AdminRow = Prisma.PlatformAdminGetPayload<object>;

const locked = (a: AdminRow) => Boolean(a.lockedUntil && a.lockedUntil > new Date());
/** Can sign in: active, enrolled, not locked. */
const usable = (a: AdminRow | null): a is AdminRow & { totpSecretSealed: string } =>
  Boolean(a && a.status === "ACTIVE" && a.enrolledAt && a.totpSecretSealed && !locked(a));

/** Records a failed attempt; the fifth for an account in 15 minutes (since its last login or lock) locks it for 15 minutes. */
async function fail(admin: AdminRow | null, ip: string, stage: string) {
  await platformAudit(prisma, { actorId: admin?.id ?? "unknown", action: "login_failed", ip, detail: { stage } });
  if (!admin || locked(admin)) return;
  const from = new Date(Math.max(since(WINDOW_MS).getTime(), admin.lastLoginAt?.getTime() ?? 0, admin.lockedUntil?.getTime() ?? 0));
  const failures = await prisma.platformAuditLog.count({ where: { actorId: admin.id, action: "login_failed", createdAt: { gte: from } } });
  if (failures >= MAX_ACCOUNT_FAILURES) {
    await prisma.platformAdmin.update({ where: { id: admin.id }, data: { failedAttempts: 0, lockedUntil: new Date(Date.now() + LOCK_MS) } });
    await platformAudit(prisma, { actorId: admin.id, action: "locked", ip, detail: { minutes: LOCK_MS / 60_000 } });
  } else await prisma.platformAdmin.update({ where: { id: admin.id }, data: { failedAttempts: failures } });
}

/** Accepts the code once: the step must be newer than the last one accepted, claimed in one statement. */
async function acceptTotp(admin: AdminRow & { totpSecretSealed: string }, code: string, keys: PlatformKeys) {
  if (!/^\d{6}$/.test(code)) return false;
  const { credentials, stale } = openCredentials(admin.totpSecretSealed, keys);
  const step = matchStep(credentials.apiKey!, code, admin.totpLastStep);
  if (step === null) return false;
  const { count } = await prisma.platformAdmin.updateMany({
    where: { id: admin.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
    // Opened with PLATFORM_AUTH_KEY_PREVIOUS: sealed again with the current key, so the old one can be removed once every admin signed in.
    data: { totpLastStep: step, ...(stale && { totpSecretSealed: sealKey(credentials.apiKey!, keys.current) }) },
  });
  return count === 1;
}

// ---- sessions ----

const cookieOf = (req: FastifyRequest) => {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === SESSION_COOKIE) return value.join("=");
  }
  return null;
};

// Path matches the dashboard proxy (next.config.ts rewrites /api/platform/* here), so the browser sees one site.
// shortcut: Secure always; browsers accept it on http://localhost, but a dashboard on plain http elsewhere cannot sign in.
const cookie = (value: string, maxAgeSec: number) => `${SESSION_COOKIE}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/api/platform; Max-Age=${maxAgeSec}`;

async function startSession(db: Prisma.TransactionClient, adminId: string, req: FastifyRequest) {
  const token = randomToken();
  await db.platformSession.create({
    data: { adminId, tokenHash: sha256(token), ip: req.ip, userAgent: req.headers["user-agent"]?.slice(0, 500) ?? null, expiresAt: new Date(Date.now() + ABSOLUTE_MS) },
  });
  return token;
}

const setCookie = (reply: FastifyReply, token: string) => reply.header("set-cookie", cookie(token, ABSOLUTE_MS / 1000));
const clearCookie = (reply: FastifyReply) => reply.header("set-cookie", cookie("", 0));

/** What an admin may do: an owner everything, staff what is stored (names this version does not know are dropped). */
const accessOf = (a: AdminRow): { role: PlatformRole; permissions: PlatformPermission[]; marketplaceReviewer: boolean } =>
  a.role === "OWNER"
    ? { role: "OWNER", permissions: [...PLATFORM_PERMISSION_IDS], marketplaceReviewer: true }
    : { role: "STAFF", permissions: PLATFORM_PERMISSION_IDS.filter((p) => a.permissions.includes(p)), marketplaceReviewer: a.marketplaceReviewer };

const toMe = (a: AdminRow): PlatformMe => ({ admin: { id: a.id, email: a.email, name: a.name, ...accessOf(a) } });

export type PlatformActor = { adminId: string; email: string; name: string; sessionId: string } & ReturnType<typeof accessOf>;

/** The signed-in platform admin (active and enrolled), or 401. Never reads the customers' session. */
export async function platformAdmin(req: FastifyRequest): Promise<PlatformActor> {
  const presented = cookieOf(req);
  if (!presented) throw httpError(401, "Sign in required");
  const session = await prisma.platformSession.findUnique({ where: { tokenHash: sha256(presented) }, include: { admin: true } });
  const now = Date.now();
  if (!session || session.expiresAt.getTime() <= now || now - session.lastSeenAt.getTime() > IDLE_MS || session.admin.status !== "ACTIVE" || !session.admin.enrolledAt) {
    if (session) await prisma.platformSession.deleteMany({ where: { id: session.id } });
    throw httpError(401, "Sign in required");
  }
  if (now - session.lastSeenAt.getTime() > SEEN_WRITE_MS) await prisma.platformSession.update({ where: { id: session.id }, data: { lastSeenAt: new Date(now) } });
  return { adminId: session.admin.id, email: session.admin.email, name: session.admin.name, sessionId: session.id, ...accessOf(session.admin) };
}

/** A signed-in owner, or 403. */
export async function platformOwner(req: FastifyRequest): Promise<PlatformActor> {
  const actor = await platformAdmin(req);
  if (actor.role !== "OWNER") throw httpError(403, "Only an owner can do this");
  return actor;
}

/** A signed-in platform admin an owner gave this permission (owners have them all), or 403. */
export async function platformPermission(req: FastifyRequest, permission: PlatformPermission): Promise<PlatformActor> {
  const actor = await platformAdmin(req);
  if (!actor.permissions.includes(permission)) throw httpError(403, "You do not have permission to do this. Ask an owner.");
  return actor;
}

/** The admin row of the session with a fresh authenticator code checked; a wrong one counts towards the lockout. */
export async function withCode(req: FastifyRequest, actor: PlatformActor, code: string, keys: PlatformKeys) {
  const admin = await prisma.platformAdmin.findUniqueOrThrow({ where: { id: actor.adminId } });
  if (!usable(admin) || !(await acceptTotp(admin, code, keys))) {
    await fail(admin, req.ip, "code");
    throw httpError(401, CODE_FAILED);
  }
  return admin;
}

/** A signed-in platform admin allowed to review the marketplace (set per admin on the Admins page), or 403. */
export async function marketplaceReviewer(req: FastifyRequest): Promise<PlatformActor> {
  const actor = await platformAdmin(req);
  if (!actor.marketplaceReviewer) throw httpError(403, "Only marketplace reviewers can do this");
  return actor;
}

/** Expired sessions (absolute or idle), challenges and enrollments; the 5-minute sweep. */
export async function deleteExpiredPlatformAuth() {
  const now = new Date();
  await prisma.platformSession.deleteMany({ where: { OR: [{ expiresAt: { lte: now } }, { lastSeenAt: { lt: since(IDLE_MS) } }] } });
  await prisma.platformLoginChallenge.deleteMany({ where: { expiresAt: { lte: now } } });
  await prisma.platformEnrollment.deleteMany({ where: { expiresAt: { lte: now } } });
}

// ---- enrollment ----

/** A new one-time enrollment link (24 h) for the admin; any earlier link stops working. */
export async function createEnrollment(db: Prisma.TransactionClient, adminId: string, dashboardOrigin: string): Promise<PlatformEnrollmentLink> {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + ENROLL_MS);
  await db.platformEnrollment.deleteMany({ where: { adminId } });
  await db.platformEnrollment.create({ data: { adminId, tokenHash: sha256(token), expiresAt } });
  return { url: `${dashboardOrigin}/platform/enroll/${token}`, expiresAt: expiresAt.toISOString() };
}

/** Clears the authenticator, recovery codes and sessions: the admin must enroll again with a new link. */
export async function resetTwoFactor(db: Prisma.TransactionClient, adminId: string, dashboardOrigin: string) {
  await db.platformAdmin.update({ where: { id: adminId }, data: { totpSecretSealed: null, totpLastStep: null, enrolledAt: null, failedAttempts: 0, lockedUntil: null } });
  await db.platformRecoveryCode.deleteMany({ where: { adminId } });
  await db.platformSession.deleteMany({ where: { adminId } });
  await db.platformLoginChallenge.deleteMany({ where: { adminId } });
  return createEnrollment(db, adminId, dashboardOrigin);
}

async function pendingEnrollment(token: string) {
  const row = await prisma.platformEnrollment.findUnique({ where: { tokenHash: sha256(token) }, include: { admin: true } });
  if (!row || row.usedAt || row.expiresAt <= new Date() || row.admin.status !== "ACTIVE") throw httpError(404, "This enrollment link is not valid or has expired");
  return row;
}

const toAdminInfo = (a: AdminRow): PlatformAdminInfo => ({
  id: a.id,
  email: a.email,
  name: a.name,
  status: a.status,
  enrolled: Boolean(a.enrolledAt),
  ...accessOf(a),
  lastLoginAt: a.lastLoginAt?.toISOString() ?? null,
  lockedUntil: locked(a) ? a.lockedUntil!.toISOString() : null,
  createdBy: a.createdBy,
  createdAt: a.createdAt.toISOString(),
});

const tokenParams = z.object({ token: z.string().min(20).max(200) });
const idParams = z.object({ id: z.string().min(1).max(200) });

// ---- routes ----

export function platformAuthRoutes(app: FastifyInstance, deps: { keys: PlatformKeys | null; dashboardOrigin: string }) {
  const { dashboardOrigin } = deps;
  const keys = () => deps.keys ?? (() => { throw httpError(503, "PLATFORM_AUTH_KEY is not set, so platform sign-in is off"); })();

  app.addHook("onRequest", async (req) => {
    if (!req.url.startsWith("/platform/")) return;
    // CSRF: SameSite=Strict, plus a custom header on every write (it forces a CORS preflight only DASHBOARD_ORIGIN passes).
    if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS" && req.headers[PLATFORM_REQUEST_HEADER] !== "1")
      throw httpError(403, "Missing X-Platform-Request header");
    if (req.url.startsWith("/platform/auth/") && req.method !== "OPTIONS") keys();
  });

  app.post("/platform/auth/login", async (req) => {
    await guardIp(req.ip);
    const { email, password } = platformLoginSchema.parse(req.body);
    const admin = await prisma.platformAdmin.findUnique({ where: { email: email.toLowerCase() } });
    const ok = await verifyPassword(password, admin?.passwordHash);
    if (!ok || !usable(admin)) {
      await fail(admin, req.ip, "password");
      throw httpError(401, LOGIN_FAILED);
    }
    const challenge = randomToken();
    await prisma.platformLoginChallenge.create({ data: { adminId: admin.id, challengeHash: sha256(challenge), expiresAt: new Date(Date.now() + CHALLENGE_MS) } });
    return { challenge };
  });

  app.post("/platform/auth/verify", async (req, reply): Promise<PlatformMe> => {
    await guardIp(req.ip);
    const body = platformVerifySchema.parse(req.body);
    const row = await prisma.platformLoginChallenge.findUnique({ where: { challengeHash: sha256(body.challenge) }, include: { admin: true } });
    const admin = row?.admin ?? null;
    if (!row || row.usedAt || row.expiresAt <= new Date() || !usable(admin)) {
      await fail(admin, req.ip, "code");
      throw httpError(401, CODE_FAILED);
    }
    let usedRecovery = false;
    if ("code" in body) {
      if (!(await acceptTotp(admin, body.code.replace(/\s/g, ""), keys()))) {
        await fail(admin, req.ip, "code");
        throw httpError(401, CODE_FAILED);
      }
    } else {
      const presented = sha256(normalizeRecovery(body.recoveryCode));
      const codes = await prisma.platformRecoveryCode.findMany({ where: { adminId: admin.id, usedAt: null } });
      let match: string | null = null;
      for (const c of codes) if (sameHash(c.codeHash, presented)) match = c.id;
      // Marked used in the statement that checks it is still unused, so two requests cannot both use it.
      const claimed = match ? (await prisma.platformRecoveryCode.updateMany({ where: { id: match, usedAt: null }, data: { usedAt: new Date() } })).count : 0;
      if (!claimed) {
        await fail(admin, req.ip, "recovery_code");
        throw httpError(401, CODE_FAILED);
      }
      usedRecovery = true;
    }
    const token = await prisma.$transaction(async (tx) => {
      const { count } = await tx.platformLoginChallenge.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
      if (!count) throw httpError(401, CODE_FAILED);
      await tx.platformAdmin.update({ where: { id: admin.id }, data: { failedAttempts: 0, lockedUntil: null, lastLoginAt: new Date(), lastLoginIp: req.ip } });
      if (usedRecovery) await platformAudit(tx, { actorId: admin.id, action: "recovery_code_used", ip: req.ip });
      await platformAudit(tx, { actorId: admin.id, action: "login_succeeded", ip: req.ip, detail: { method: usedRecovery ? "recovery_code" : "totp" } });
      return startSession(tx, admin.id, req);
    });
    setCookie(reply, token);
    return toMe(admin);
  });

  app.post("/platform/auth/logout", async (req, reply) => {
    const presented = cookieOf(req);
    if (presented) {
      const session = await prisma.platformSession.findUnique({ where: { tokenHash: sha256(presented) } });
      if (session) {
        await prisma.platformSession.delete({ where: { id: session.id } });
        await platformAudit(prisma, { actorId: session.adminId, action: "logout", ip: req.ip });
      }
    }
    clearCookie(reply);
    return { ok: true };
  });

  app.get("/platform/auth/me", async (req): Promise<PlatformMe> => {
    const { adminId: id, email, name, role, permissions, marketplaceReviewer } = await platformAdmin(req);
    return { admin: { id, email, name, role, permissions, marketplaceReviewer } };
  });

  // ---- enrollment (a link, not a session) ----

  app.get("/platform/auth/enroll/:token", async (req) => {
    const { token } = tokenParams.parse(req.params);
    return { email: (await pendingEnrollment(token)).admin.email };
  });

  app.post("/platform/auth/enroll/:token/start", async (req): Promise<PlatformEnrollmentStart> => {
    const { token } = tokenParams.parse(req.params);
    const { password } = platformEnrollStartSchema.parse(req.body);
    const row = await pendingEnrollment(token);
    const problem = passwordProblem(password, row.admin.email);
    if (problem) throw httpError(400, problem);
    const secret = base32(randomBytes(20));
    await prisma.$transaction([
      prisma.platformEnrollment.update({ where: { id: row.id }, data: { pendingSecretSealed: sealKey(secret, keys().current) } }),
      prisma.platformAdmin.update({ where: { id: row.adminId }, data: { passwordHash: await hashPassword(password) } }),
    ]);
    const uri = otpauthUri(secret, row.admin.email);
    // A 1-module quiet zone (the default 4 leaves a wide white border); 330 px stays sharp at 165 CSS px on 2x screens.
    return { otpauthUri: uri, qrDataUrl: await QRCode.toDataURL(uri, { margin: 1, width: 330 }), secret };
  });

  // Signs the person in too: the code just used cannot be used again, so a separate sign-in would wait for the next one.
  app.post("/platform/auth/enroll/:token/finish", async (req, reply) => {
    await guardIp(req.ip);
    const { token } = tokenParams.parse(req.params);
    const { code } = platformEnrollFinishSchema.parse(req.body);
    const row = await pendingEnrollment(token);
    if (!row.pendingSecretSealed || !row.admin.passwordHash) throw httpError(400, "Set a password first");
    const step = matchStep(openSecret(row.pendingSecretSealed, keys()), code, null);
    if (step === null) {
      await platformAudit(prisma, { actorId: row.adminId, action: "login_failed", ip: req.ip, detail: { stage: "enroll" } });
      throw httpError(400, "That code is not correct. Check the authenticator app's time and try the newest code.");
    }
    const { recoveryCodes, sessionToken } = await prisma.$transaction(async (tx) => {
      const { count } = await tx.platformEnrollment.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
      if (!count) throw httpError(404, "This enrollment link is not valid or has expired");
      await tx.platformAdmin.update({
        where: { id: row.adminId },
        data: { totpSecretSealed: row.pendingSecretSealed, totpLastStep: step, enrolledAt: new Date(), failedAttempts: 0, lockedUntil: null, lastLoginAt: new Date(), lastLoginIp: req.ip },
      });
      const codes = await replaceRecoveryCodes(tx, row.adminId);
      await platformAudit(tx, { actorId: row.adminId, action: "enrolled", ip: req.ip });
      return { recoveryCodes: codes, sessionToken: await startSession(tx, row.adminId, req) };
    });
    setCookie(reply, sessionToken);
    return { ...toMe(row.admin), recoveryCodes };
  });

  // ---- the signed-in admin's own account ----

  app.post("/platform/auth/password", async (req) => {
    const actor = await platformAdmin(req);
    const { currentPassword, newPassword, code } = platformPasswordSchema.parse(req.body);
    const admin = await prisma.platformAdmin.findUniqueOrThrow({ where: { id: actor.adminId } });
    if (!(await verifyPassword(currentPassword, admin.passwordHash))) {
      await fail(admin, req.ip, "password");
      throw httpError(401, "Current password is incorrect");
    }
    await withCode(req, actor, code, keys());
    const problem = passwordProblem(newPassword, admin.email);
    if (problem) throw httpError(400, problem);
    const hash = await hashPassword(newPassword);
    await prisma.$transaction(async (tx) => {
      await tx.platformAdmin.update({ where: { id: admin.id }, data: { passwordHash: hash } });
      await tx.platformSession.deleteMany({ where: { adminId: admin.id, id: { not: actor.sessionId } } });
      await platformAudit(tx, { actorId: admin.id, action: "password_changed", ip: req.ip });
    });
    return { ok: true };
  });

  app.post("/platform/auth/recovery-codes", async (req) => {
    const actor = await platformAdmin(req);
    const { code } = platformCodeSchema.parse(req.body);
    await withCode(req, actor, code, keys());
    const recoveryCodes = await prisma.$transaction(async (tx) => {
      const codes = await replaceRecoveryCodes(tx, actor.adminId);
      await platformAudit(tx, { actorId: actor.adminId, action: "recovery_codes_regenerated", ip: req.ip });
      return codes;
    });
    return { recoveryCodes };
  });

  app.get("/platform/auth/sessions", async (req): Promise<PlatformSessionInfo[]> => {
    const actor = await platformAdmin(req);
    const rows = await prisma.platformSession.findMany({ where: { adminId: actor.adminId, expiresAt: { gt: new Date() }, lastSeenAt: { gte: since(IDLE_MS) } }, orderBy: { lastSeenAt: "desc" } });
    return rows.map((s) => ({ id: s.id, ip: s.ip, userAgent: s.userAgent, createdAt: s.createdAt.toISOString(), lastSeenAt: s.lastSeenAt.toISOString(), current: s.id === actor.sessionId }));
  });

  app.delete("/platform/auth/sessions/:id", async (req) => {
    const actor = await platformAdmin(req);
    const { id } = idParams.parse(req.params);
    const { count } = await prisma.platformSession.deleteMany({ where: { id, adminId: actor.adminId } });
    if (!count) throw httpError(404, "Session not found");
    await platformAudit(prisma, { actorId: actor.adminId, action: "logout", ip: req.ip, detail: { sessionId: id } });
    return { ok: true };
  });

  // ---- platform admins: everyone sees them, only owners manage them ----

  app.get("/platform/admins", async (req): Promise<PlatformAdminInfo[]> => {
    await platformAdmin(req);
    return (await prisma.platformAdmin.findMany({ orderBy: { createdAt: "asc" } })).map(toAdminInfo);
  });

  app.post("/platform/admins", async (req, reply): Promise<PlatformEnrollmentLink> => {
    const actor = await platformOwner(req);
    const { email, name } = platformInviteSchema.parse(req.body);
    const normalized = email.toLowerCase();
    if (await prisma.platformAdmin.count({ where: { email: normalized } })) throw httpError(409, "This person is already a platform admin");
    const link = await prisma.$transaction(async (tx) => {
      const admin = await tx.platformAdmin.create({ data: { email: normalized, name, createdBy: actor.adminId } });
      await platformAudit(tx, { actorId: actor.adminId, action: "admin_invited", ip: req.ip, detail: { adminId: admin.id, email: normalized } });
      return createEnrollment(tx, admin.id, dashboardOrigin);
    });
    return reply.code(201).send(link);
  });

  /** The staff member to change. Owners are changed only on the server, so one stolen owner session cannot lock the others out. */
  const target = async (id: string) => {
    const admin = await prisma.platformAdmin.findUnique({ where: { id } });
    if (!admin) throw httpError(404, "Admin not found");
    if (admin.role === "OWNER") throw httpError(400, "An owner can only be changed on the server (platform:remove-owner, platform:reset-2fa)");
    return admin;
  };

  app.post("/platform/admins/:id/reset-2fa", async (req): Promise<PlatformEnrollmentLink> => {
    const actor = await platformOwner(req);
    const { id } = idParams.parse(req.params);
    const admin = await target(id);
    return prisma.$transaction(async (tx) => {
      await platformAudit(tx, { actorId: actor.adminId, action: "two_factor_reset", ip: req.ip, detail: { adminId: id, email: admin.email } });
      return resetTwoFactor(tx, id, dashboardOrigin);
    });
  });

  app.post("/platform/admins/:id/disable", async (req) => {
    const actor = await platformOwner(req);
    const { id } = idParams.parse(req.params);
    const admin = await target(id);
    if (admin.status === "DISABLED") return { ok: true };
    await prisma.$transaction(async (tx) => {
      await tx.platformAdmin.update({ where: { id }, data: { status: "DISABLED" } });
      await tx.platformSession.deleteMany({ where: { adminId: id } });
      await platformAudit(tx, { actorId: actor.adminId, action: "admin_disabled", ip: req.ip, detail: { adminId: id, email: admin.email } });
    });
    return { ok: true };
  });

  app.post("/platform/admins/:id/enable", async (req) => {
    const actor = await platformOwner(req);
    const { id } = idParams.parse(req.params);
    const admin = await target(id);
    if (admin.status === "ACTIVE") return { ok: true };
    await prisma.$transaction([
      prisma.platformAdmin.update({ where: { id }, data: { status: "ACTIVE", failedAttempts: 0, lockedUntil: null } }),
      prisma.platformAuditLog.create({ data: { actorId: actor.adminId, action: "admin_enabled", ip: req.ip, detail: { adminId: id, email: admin.email } } }),
    ]);
    return { ok: true };
  });

  app.delete("/platform/admins/:id", async (req) => {
    const actor = await platformOwner(req);
    const { id } = idParams.parse(req.params);
    const admin = await target(id);
    await prisma.$transaction(async (tx) => {
      // Sessions, codes and setup links go with the row. Not when they became an owner a moment ago.
      const { count } = await tx.platformAdmin.deleteMany({ where: { id, role: "STAFF" } });
      if (!count) throw httpError(409, "This admin was just changed. Reload and try again.");
      // The activity log reads the email of their past actions from here.
      await platformAudit(tx, { actorId: actor.adminId, action: "admin_deleted", ip: req.ip, detail: { adminId: id, email: admin.email } });
    });
    return { ok: true };
  });

  app.put("/platform/admins/:id/permissions", async (req) => {
    const actor = await platformOwner(req);
    const { id } = idParams.parse(req.params);
    const permissions = [...new Set(adminPermissionsSchema.parse(req.body).permissions)];
    const admin = await target(id);
    await prisma.$transaction(async (tx) => {
      await tx.platformAdmin.update({ where: { id }, data: { permissions } });
      await platformAudit(tx, { actorId: actor.adminId, action: "admin_permissions_changed", ip: req.ip, detail: { adminId: id, email: admin.email, before: admin.permissions, after: permissions } });
    });
    return { ok: true };
  });

  app.post("/platform/admins/:id/marketplace-reviewer", async (req) => {
    const actor = await platformOwner(req);
    const { id } = idParams.parse(req.params);
    const { enabled } = marketplaceReviewerSchema.parse(req.body);
    const admin = await target(id);
    if (admin.marketplaceReviewer === enabled) return { ok: true };
    await prisma.$transaction([
      prisma.platformAdmin.update({ where: { id }, data: { marketplaceReviewer: enabled } }),
      prisma.platformAuditLog.create({
        data: { actorId: actor.adminId, action: enabled ? "marketplace_reviewer_granted" : "marketplace_reviewer_revoked", ip: req.ip, detail: { adminId: id, email: admin.email } },
      }),
    ]);
    return { ok: true };
  });
}

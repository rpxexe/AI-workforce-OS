// Customer sign-in (identity.ts) through the real routes: who may sign in, what a token is worth, invitations, roles,
// rate limits and deleting an organization. Emails are caught in `outbox`; Google is replaced by its answers.
import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { prisma } from "@workforce/database";
import type { Workspace } from "@workforce/shared";
import Fastify from "fastify";
import { buildApp } from "./app.ts";
import { customerIdentity } from "./identity.ts";
import { liveRoutes } from "./live.ts";

const ORIGIN = "http://localhost:3000";
const PASSWORD = "correct horse battery";
const run = randomUUID().slice(0, 8);
const mail = (name: string) => `${name}-${run}@test.example`;
const outbox: { to: string; subject: string; text: string }[] = [];
/** What "Google" says about the person signing in; the id token is the email. */
const google: Record<string, { verified: boolean }> = {};
const lines: string[] = [];

/** What an owner sets on the platform's Settings page. */
let signupsOpen = true;

const identity = customerIdentity({
  signupsOpen: () => signupsOpen,
  // The app's own secret where there is one: the token key is kept in this database, sealed with the secret of whoever asked first,
  // and with another one the running app could not sign tokens any more.
  secret: process.env.BETTER_AUTH_SECRET || "test-secret-test-secret-test-secret",
  dashboardOrigin: ORIGIN,
  send: async (m) => void outbox.push(m),
  google: {
    clientId: "g",
    clientSecret: "g",
    verifyIdToken: async () => true,
    getUserInfo: async (t: { idToken?: string }) => {
      const email = t.idToken!;
      return { user: { name: "G", email, emailVerified: google[email]!.verified }, data: { sub: `g-${email}` } as never };
    },
  },
});
let app: Awaited<ReturnType<typeof buildApp>>;

const newIp = () => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;

/** A browser: keeps its cookies, has its own address, and swaps its session for an API token the way the dashboard does. */
function browser() {
  const jar = new Map<string, string>();
  const ip = newIp();
  const b = {
    jar,
    async auth(method: "GET" | "POST", path: string, body?: object, headers: Record<string, string> = {}) {
      const res = await app.inject({
        method,
        url: path.startsWith("/api/auth") ? path : `/api/auth${path}`,
        remoteAddress: ip,
        headers: { origin: ORIGIN, ...(jar.size && { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") }), ...headers },
        ...(body && { payload: body }),
      });
      for (const c of res.cookies) if (c.value && c.maxAge !== 0) jar.set(c.name, encodeURIComponent(c.value)); else jar.delete(c.name);
      return res;
    },
    async token() {
      const res = await b.auth("GET", "/token");
      return res.statusCode === 200 ? res.json<{ token: string }>().token : "";
    },
    async api(method: "GET" | "POST" | "DELETE" | "PATCH", url: string, body?: object, token?: string) {
      return app.inject({ method, url, headers: { authorization: `Bearer ${token ?? (await b.token())}` }, ...(body && { payload: body }) });
    },
  };
  return b;
}

const linkTo = (email: string) => {
  const url = outbox.filter((m) => m.to === email).at(-1)!.text.match(/https?:\/\/\S+/)![0];
  return url.slice(ORIGIN.length);
};

/** The page the confirmation link opens asks for the password chosen at sign-up, and sends both. */
const confirm = (b: Pick<ReturnType<typeof browser>, "auth">, email: string, password = PASSWORD) =>
  b.auth("POST", "/confirm-email", { token: new URL(linkTo(email), ORIGIN).searchParams.get("token")!, password });

/** Signs up, follows the link in the email and is signed in. */
async function person(name: string) {
  const b = browser();
  const email = mail(name);
  const res = await b.auth("POST", "/sign-up/email", { name, email, password: PASSWORD, callbackURL: "/" });
  assert.equal(res.statusCode, 200, res.body);
  const confirmed = await confirm(b, email);
  assert.equal(confirmed.statusCode, 200, confirmed.body);
  assert.ok(await b.token(), "signed in after verifying");
  return Object.assign(b, { email });
}
type Person = Awaited<ReturnType<typeof person>>;

async function createOrg(p: Person, name: string) {
  const res = await p.auth("POST", "/organization/create", { name, slug: randomUUID() });
  assert.equal(res.statusCode, 200, res.body);
  return res.json<{ id: string }>().id;
}
const invite = (from: Person, email: string, role = "member") => from.auth("POST", "/organization/invite-member", { email, role });
const accept = (p: { auth: Person["auth"] }, invitationId: string) => p.auth("POST", "/organization/accept-invitation", { invitationId });
async function join(owner: Person, p: Person, role = "member") {
  const res = await invite(owner, p.email, role);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal((await accept(p, res.json<{ id: string }>().id)).statusCode, 200);
  return prisma.member.findFirstOrThrow({ where: { user: { email: p.email } } });
}

let ann: Person, bob: Person, cat: Person;
let orgA: string, orgB: string, wsA: string, wsB: string;

before(async () => {
  app = await buildApp({ authenticate: identity.authenticate, identity, logger: { stream: { write: (l) => void lines.push(l) } } });
  [ann, bob, cat] = [await person("ann"), await person("bob"), await person("cat")];
  orgA = await createOrg(ann, "Org A");
  orgB = await createOrg(bob, "Org B");
  wsA = (await ann.api("GET", "/workspaces")).json<Workspace[]>()[0]!.id;
  wsB = (await bob.api("GET", "/workspaces")).json<Workspace[]>()[0]!.id;
});

after(async () => {
  const users = { email: { endsWith: `-${run}@test.example` } };
  await prisma.organization.deleteMany({ where: { members: { some: { user: users } } } });
  await prisma.user.deleteMany({ where: users });
  await app.close();
  await prisma.$disconnect();
});

test("new organizations: an org_ id without a second underscore, the creator is the owner, roles map to today's", async () => {
  assert.match(orgA, /^org_[A-Za-z0-9]+$/);
  assert.equal((await prisma.member.findFirstOrThrow({ where: { organizationId: orgA } })).role, "owner");
  assert.equal((await ann.api("POST", "/workspaces", { name: "Second" })).statusCode, 201);
});

test("another organization's data stays out of reach, also after trying to switch to it or naming it in a token", async () => {
  assert.equal((await ann.api("GET", `/workspaces/${wsA}/employees`)).statusCode, 200);
  assert.equal((await ann.api("GET", `/workspaces/${wsB}/employees`)).statusCode, 404);
  assert.equal((await ann.auth("POST", "/organization/set-active", { organizationId: orgB })).statusCode, 403);
  assert.ok([403, 404].includes((await ann.api("GET", `/workspaces/${wsB}/employees`)).statusCode));
  for (const path of [`/organization/get-full-organization?organizationId=${orgB}`, `/organization/list-members?organizationId=${orgB}`, `/organization/list-invitations?organizationId=${orgB}`])
    assert.ok((await ann.auth("GET", path)).statusCode >= 400, path);

  const session = await prisma.authSession.findFirstOrThrow({ where: { user: { email: ann.email } } });
  const { token } = await identity.auth.api.signJWT({ body: { payload: { sub: session.userId, sid: session.id, org: orgB } } });
  assert.equal((await ann.api("GET", `/workspaces/${wsB}/employees`, undefined, token)).statusCode, 403, "membership is checked, not believed");
  assert.equal((await ann.auth("POST", "/organization/set-active", { organizationId: orgA })).statusCode, 200);
});

test("a removed or demoted member loses access on the next request, with the token they already have", async () => {
  const dan = await person("dan");
  const member = await join(ann, dan, "admin");
  const token = await dan.token();
  assert.equal((await dan.api("POST", "/workspaces", { name: "By Dan" }, token)).statusCode, 201);
  assert.equal((await ann.auth("POST", "/organization/update-member-role", { memberId: member.id, role: "member" })).statusCode, 200);
  assert.equal((await dan.api("POST", "/workspaces", { name: "Again" }, token)).statusCode, 403);
  assert.equal((await dan.api("GET", "/workspaces", undefined, token)).statusCode, 200);
  assert.equal((await ann.auth("POST", "/organization/remove-member", { memberIdOrEmail: member.id })).statusCode, 200);
  assert.equal((await dan.api("GET", "/workspaces", undefined, token)).statusCode, 403);
  assert.equal((await prisma.authSession.findFirstOrThrow({ where: { userId: member.userId } })).activeOrganizationId, null, "their dashboard asks for an organization");
});

test("an invitation works only for the invited, verified email, once, before it expires", async () => {
  const eve = await person("eve");
  const invitation = (await invite(ann, eve.email)).json<{ id: string; expiresAt: string }>();
  const days = (Date.parse(invitation.expiresAt) - Date.now()) / 86_400_000;
  assert.ok(days > 6.9 && days <= 7, `${days} days`);
  assert.match(outbox.filter((m) => m.to === eve.email).at(-1)!.text, new RegExp(`/accept-invitation\\?id=${invitation.id}`));

  assert.equal((await accept(cat, invitation.id)).statusCode, 403, "another email");
  await prisma.user.update({ where: { email: eve.email }, data: { emailVerified: false } });
  assert.equal((await accept(eve, invitation.id)).statusCode, 403, "unverified");
  await prisma.user.update({ where: { email: eve.email }, data: { emailVerified: true } });
  assert.equal((await accept(eve, invitation.id)).statusCode, 200);
  assert.equal((await accept(eve, invitation.id)).statusCode, 400, "second use");

  const late = (await invite(ann, cat.email)).json<{ id: string }>();
  await prisma.invitation.update({ where: { id: late.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await accept(cat, late.id)).statusCode, 400, "expired");
});

test("expired, altered, foreign and signed-out tokens are refused; API keys and cookies are not identities here", async () => {
  const fay = await person("fay");
  await createOrg(fay, "Org F");
  const token = await fay.token();
  assert.equal((await fay.api("GET", "/workspaces", undefined, token)).statusCode, 200);

  const claims = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as Record<string, unknown> & { iat: number; exp: number };
  assert.equal(claims.exp - claims.iat, 300);
  assert.deepEqual(Object.keys(claims).sort(), ["aud", "exp", "iat", "iss", "org", "sid", "sub"], "no name or email in the token");
  const { token: expired } = await identity.auth.api.signJWT({ body: { payload: { ...claims, exp: Math.floor(Date.now() / 1000) - 60 } } });
  const [h, p, s] = token.split(".") as [string, string, string];
  const altered = `${h}.${Buffer.from(JSON.stringify({ ...claims, org: orgB })).toString("base64url")}.${s}`;
  const unsigned = `${Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url")}.${p}.`;
  for (const [why, bad] of Object.entries({ expired, altered, unsigned, junk: "a.b.c" })) assert.equal((await fay.api("GET", "/workspaces", undefined, bad)).statusCode, 401, why);

  const cookie = [...fay.jar].map(([k, v]) => `${k}=${v}`).join("; ");
  assert.equal((await app.inject({ method: "GET", url: "/workspaces", headers: { cookie } })).statusCode, 401, "the cookie alone opens nothing");
  assert.equal((await fay.auth("POST", "/sign-out")).statusCode, 200);
  assert.equal((await fay.api("GET", "/workspaces", undefined, token)).statusCode, 401, "signed out");
  assert.equal(fay.jar.has("signed_in"), false);
});

test("who am I: the user, their organizations with today's roles, the active one; nobody when signed out", async () => {
  type Me = { user: { email: string } | null; orgId: string | null; organizations: { id: string; name: string; role: string }[] };
  const me = (await bob.auth("GET", "/me")).json<Me>();
  assert.equal(me.user!.email, bob.email);
  assert.equal(me.orgId, orgB);
  assert.deepEqual(me.organizations, [{ id: orgB, name: "Org B", role: "owner" }]);
  const nobody = await browser().auth("GET", "/me");
  assert.deepEqual([nobody.statusCode, nobody.json<Me>().user], [200, null]);
});

test("the marker cookie says only that someone is signed in; the session cookie is HttpOnly", async () => {
  const b = browser();
  const res = await b.auth("POST", "/sign-in/email", { email: cat.email, password: PASSWORD });
  const marker = res.cookies.find((c) => c.name === "signed_in")!;
  assert.equal(marker.value, "1");
  assert.ok(!marker.httpOnly);
  assert.ok(res.cookies.find((c) => c.name.endsWith("session_token"))!.httpOnly);
});

test("unverified people cannot sign in; wrong password, unknown email and a taken email give nothing away", async () => {
  const b = browser();
  const email = mail("gus");
  await b.auth("POST", "/sign-up/email", { name: "Gus", email, password: PASSWORD });
  assert.equal((await b.auth("POST", "/sign-in/email", { email, password: PASSWORD })).statusCode, 403);
  assert.equal(await b.token(), "");

  const wrong = await b.auth("POST", "/sign-in/email", { email: cat.email, password: "not the password" });
  const unknown = await b.auth("POST", "/sign-in/email", { email: mail("nobody"), password: PASSWORD });
  assert.deepEqual([wrong.statusCode, wrong.body], [unknown.statusCode, unknown.body]);
  const known = await b.auth("POST", "/request-password-reset", { email: cat.email, redirectTo: "/reset-password" });
  const nobody = await b.auth("POST", "/request-password-reset", { email: mail("nobody"), redirectTo: "/reset-password" });
  assert.deepEqual([known.statusCode, known.body], [nobody.statusCode, nobody.body]);

  const taken = await b.auth("POST", "/sign-up/email", { name: "X", email: cat.email, password: PASSWORD });
  assert.deepEqual([taken.statusCode, taken.json<{ token: null }>().token], [200, null]);
  assert.match(outbox.filter((m) => m.to === cat.email).at(-1)!.subject, /already have an account/);
  assert.equal((await b.auth("POST", "/sign-up/email", { name: "S", email: mail("short"), password: "elevenchars" })).statusCode, 400);
});

test("signing up early with someone else's email gains nothing: the link alone confirms nothing, and a reset drops other ways in", async () => {
  const email = mail("victim");
  const mallory = browser();
  await mallory.auth("POST", "/sign-up/email", { name: "M", email, password: PASSWORD });
  const link = linkTo(email);
  assert.match(link, /^\/verify-email\?/, "a page of the dashboard, which a mail scanner can open safely");
  const token = new URL(link, ORIGIN).searchParams.get("token")!;
  // The library's own route would confirm on a plain GET.
  const opened = await browser().auth("GET", `/verify-email?token=${token}`);
  assert.equal(opened.cookies.length, 0);
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  assert.equal(user.emailVerified, false);

  const victim = browser();
  await victim.auth("POST", "/sign-up/email", { name: "V", email, password: "the victim's own password" });
  await victim.auth("POST", "/send-verification-email", { email, callbackURL: "/verify-email?next=%2Fcalls" });
  assert.match(linkTo(email), /next=%2Fcalls/);
  assert.equal((await confirm(victim, email, "the victim's own password")).statusCode, 401, "not the password this account has");
  assert.equal((await victim.auth("POST", "/confirm-email", { token: "junk", password: PASSWORD })).statusCode, 400);
  assert.equal((await victim.auth("POST", "/confirm-email", { password: PASSWORD })).statusCode, 400);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { email } })).emailVerified, false);

  // "Forgot password" proves the mailbox, so it confirms the address too, and nothing Mallory set up survives.
  await prisma.authAccount.create({ data: { id: `acc_${run}`, accountId: `g-m-${run}`, providerId: "google", userId: user.id } });
  await victim.auth("POST", "/request-password-reset", { email, redirectTo: "/reset-password" });
  const reset = /reset-password\/([^?]+)/.exec(linkTo(email))![1]!;
  assert.equal((await victim.auth("POST", "/reset-password", { token: reset, newPassword: "the victim's own password" })).statusCode, 200);
  assert.deepEqual((await prisma.authAccount.findMany({ where: { userId: user.id } })).map((a) => a.providerId), ["credential"]);
  assert.equal((await mallory.auth("POST", "/sign-in/email", { email, password: PASSWORD })).statusCode, 401);
  assert.equal((await victim.auth("POST", "/sign-in/email", { email, password: "the victim's own password" })).statusCode, 200);
});

test("a reset link works once and for an hour, ends every session and any other reset link", async () => {
  const hal = await person("hal");
  await createOrg(hal, "Org H");
  const token = await hal.token();
  const b = browser();
  const ask = async () => {
    await b.auth("POST", "/request-password-reset", { email: hal.email, redirectTo: "/reset-password" });
    return /reset-password\/([^?]+)/.exec(linkTo(hal.email))![1]!;
  };
  const reset = (t: string, newPassword = "a brand new password") => b.auth("POST", "/reset-password", { token: t, newPassword });
  const [first, second] = [await ask(), await ask()];
  assert.equal(await prisma.authVerification.count({ where: { identifier: { contains: second } } }), 0, "stored only as a hash");
  assert.equal((await reset(second)).statusCode, 200);
  assert.equal((await reset(second)).statusCode, 400, "used");
  assert.equal((await reset(first)).statusCode, 400, "the older link ended too");
  assert.equal((await hal.api("GET", "/workspaces", undefined, token)).statusCode, 401, "signed out everywhere");
  assert.equal((await b.auth("POST", "/sign-in/email", { email: hal.email, password: PASSWORD })).statusCode, 401);

  const third = await ask();
  await prisma.authVerification.updateMany({ where: { value: (await prisma.user.findUniqueOrThrow({ where: { email: hal.email } })).id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await reset(third)).statusCode, 400, "expired");
});

test("changing the email needs the current address, then the new one; until then nothing changes", async () => {
  const ned = await person("ned");
  const next = mail("ned-new");
  assert.equal((await ned.auth("POST", "/change-email", { newEmail: next, callbackURL: "/settings" })).statusCode, 200);
  assert.equal(outbox.some((m) => m.to === next), false, "the new address hears nothing yet");
  // Only in a browser signed in to this account: not a mail scanner, and not the person an address was taken from.
  for (const b of [browser(), cat]) await b.auth("GET", linkTo(ned.email));
  assert.equal(outbox.some((m) => m.to === next), false, "the link needs the account's own session");
  await ned.auth("GET", linkTo(ned.email));
  assert.equal(await prisma.user.count({ where: { email: next } }), 0);
  for (const b of [browser(), cat]) await b.auth("GET", linkTo(next));
  assert.equal(await prisma.user.count({ where: { email: next } }), 0);
  await ned.auth("GET", linkTo(next));
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { email: next } })).emailVerified, true);
  assert.equal(await prisma.user.count({ where: { email: ned.email } }), 0);
});

test("the last owner cannot leave or be demoted; a member cannot invite, change roles, rename or delete", async () => {
  const ivy = await person("ivy");
  const member = await join(bob, ivy);
  const owner = await prisma.member.findFirstOrThrow({ where: { organizationId: orgB, role: "owner" } });
  assert.equal((await bob.auth("POST", "/organization/leave", { organizationId: orgB })).statusCode, 400);
  assert.equal((await bob.auth("POST", "/organization/update-member-role", { memberId: owner.id, role: "admin" })).statusCode, 400);

  for (const [path, body] of [
    ["/organization/invite-member", { email: mail("zed"), role: "member" }],
    ["/organization/update-member-role", { memberId: member.id, role: "admin" }],
    ["/organization/remove-member", { memberIdOrEmail: owner.id }],
    ["/organization/update", { organizationId: orgB, data: { name: "Mine" } }],
  ] as const)
    assert.ok([400, 401, 403].includes((await ivy.auth("POST", path, body)).statusCode), path);
  assert.equal((await ivy.api("DELETE", "/organization", { confirmName: "Org B" })).statusCode, 403);

  // An admin is not an owner: no owner role for themselves, no deletion.
  await bob.auth("POST", "/organization/update-member-role", { memberId: member.id, role: "admin" });
  assert.equal((await ivy.auth("POST", "/organization/update-member-role", { memberId: member.id, role: "owner" })).statusCode, 403);
  assert.equal((await ivy.auth("POST", "/organization/update-member-role", { memberId: owner.id, role: "member" })).statusCode, 403);
  assert.equal((await ivy.api("DELETE", "/organization", { confirmName: "Org B" })).statusCode, 403);
});

test("deleting an organization: the owner, its name typed, no active subscription, and not through the library's own route", async () => {
  const jan = await person("jan");
  const org = await createOrg(jan, "Org J");
  await jan.api("GET", "/workspaces");
  assert.equal((await jan.auth("POST", "/organization/delete", { organizationId: org })).statusCode, 404);
  assert.equal((await jan.api("DELETE", "/organization", { confirmName: "nope" })).statusCode, 400);
  await prisma.billingAccount.upsert({ where: { organizationId: org }, create: { organizationId: org, plan: "growth", status: "active", stripeSubscriptionId: `sub_${run}` }, update: { plan: "growth", status: "active", stripeSubscriptionId: `sub_${run}` } });
  assert.equal((await jan.api("DELETE", "/organization", { confirmName: "Org J" })).statusCode, 409);
  await prisma.billingAccount.update({ where: { organizationId: org }, data: { status: "canceled" } });
  assert.equal((await jan.api("DELETE", "/organization", { confirmName: "Org J" })).statusCode, 200);
  assert.equal(await prisma.organization.count({ where: { id: org } }), 0);
  assert.equal((await jan.api("GET", "/workspaces")).statusCode, 403, "signed in, without an organization");
  const audit = await prisma.platformAuditLog.findMany({ where: { organizationId: org } });
  assert.deepEqual(audit.map((a) => a.action), ["deleted"]);
  await prisma.platformAuditLog.deleteMany({ where: { organizationId: org } });
});

test("rate limits count the real address, whatever address the browser claims", async () => {
  const b = browser();
  const codes: number[] = [];
  for (let i = 0; i < 12; i++) {
    const fake = newIp();
    codes.push((await b.auth("POST", "/sign-in/email", { email: mail("nobody"), password: PASSWORD }, { "x-forwarded-for": fake, "x-client-ip": fake, "x-real-ip": fake })).statusCode);
  }
  assert.deepEqual([codes[0], codes[9], codes[10], codes[11]], [401, 401, 429, 429]);
  assert.equal((await browser().auth("POST", "/sign-in/email", { email: mail("nobody"), password: PASSWORD })).statusCode, 401, "someone else is not affected");
});

test("guessing one account's password is limited whatever address it comes from; so are emails to one address", async () => {
  const email = mail("target");
  const tries: number[] = [];
  for (let i = 0; i < 22; i++) tries.push((await browser().auth("POST", "/sign-in/email", { email: i % 2 ? email : email.toUpperCase(), password: PASSWORD })).statusCode);
  assert.deepEqual([tries[0], tries[19], tries[20], tries[21]], [401, 401, 429, 429]);
  const asks: number[] = [];
  for (let i = 0; i < 7; i++) asks.push((await browser().auth("POST", "/request-password-reset", { email, redirectTo: "/reset-password" })).statusCode);
  assert.deepEqual([asks[4], asks[5]], [200, 429]);
});

test("a live event stream ends by itself, so it cannot outlast the access it was opened with", async () => {
  const bare = Fastify();
  const { userId } = await prisma.member.findFirstOrThrow({ where: { organizationId: orgA, role: "owner" } });
  liveRoutes(bare, () => ({ userId, orgId: orgA }), { subscribe: () => () => {} } as never, 50);
  const res = await bare.inject({ method: "GET", url: `/workspaces/${wsA}/events` });
  assert.match(res.body, /connected/);
  await bare.close();
});

test("an invitation ends with the rights of the person who sent it", async () => {
  const [pam, pat] = [await person("pam"), await person("pat")];
  const admin = await join(bob, pam, "admin");
  const invitation = (await invite(pam, pat.email, "admin")).json<{ id: string }>();
  await bob.auth("POST", "/organization/remove-member", { memberIdOrEmail: admin.id });
  assert.equal((await accept(pat, invitation.id)).statusCode, 403);
});

test("a suspended organization cannot invite, rename or change roles", async () => {
  const sue = await person("sue");
  const org = await createOrg(sue, "Org S");
  const early = (await invite(sue, cat.email)).json<{ id: string }>();
  const own = await prisma.member.findFirstOrThrow({ where: { organizationId: org } });
  await prisma.organization.update({ where: { id: org }, data: { status: "SUSPENDED" } });
  for (const [path, body] of [
    ["invite-member", { email: mail("x"), role: "member" }],
    ["invite-member", { email: cat.email, role: "member", resend: true }],
    ["update", { data: { name: "Spam" } }],
    ["update", { organizationId: org, data: { name: "Spam" } }],
    ["update-member-role", { memberId: own.id, role: "owner" }],
  ] as const)
    assert.equal((await sue.auth("POST", `/organization/${path}`, body)).statusCode, 403, path);
  assert.equal((await accept(cat, early.id)).statusCode, 403);
  assert.equal((await sue.auth("POST", "/organization/set-active", { organizationId: org })).statusCode, 200);
});

test("a new password keeps the organization the person is working in", async () => {
  const tom = await person("tom");
  await createOrg(tom, "Org T1");
  const second = await createOrg(tom, "Org T2");
  const res = await tom.auth("POST", "/change-password", { currentPassword: PASSWORD, newPassword: "another long password", revokeOtherSessions: true });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal((await tom.auth("GET", "/me")).json<{ orgId: string }>().orgId, second);
});

test("an organization can be added without a slug, as the version before this one did", async () => {
  const id = `org_plain${run}`;
  await prisma.$executeRaw`INSERT INTO "Organization" ("id", "name", "updatedAt") VALUES (${id}, 'Plain', now())`;
  await prisma.organization.delete({ where: { id } });
});

test("requests from other websites are refused", async () => {
  assert.equal((await cat.auth("POST", "/update-user", { name: "Hacked" }, { origin: "https://evil.example" })).statusCode, 403);
  assert.equal((await browser().auth("POST", "/request-password-reset", { email: cat.email, redirectTo: "https://evil.example" })).statusCode, 403);
});

test("Google: joins a verified account only when Google verified the email, never an unverified sign-up", async () => {
  assert.deepEqual((await browser().auth("GET", "/providers")).json(), { google: true });
  const withGoogle = async (email: string, verified: boolean) => {
    google[email] = { verified };
    const b = browser();
    await b.auth("POST", "/sign-in/social", { provider: "google", idToken: { token: email } });
    return Boolean(await b.token());
  };
  assert.equal(await withGoogle(mail("kim"), true), true, "a new person");
  assert.equal(await withGoogle(mail("lee"), false), false, "Google has not verified the email");
  assert.equal(await withGoogle(cat.email, false), false, "an existing account, not verified by Google");
  assert.equal(await withGoogle(cat.email, true), true, "an existing account");
  assert.equal(await prisma.user.count({ where: { email: cat.email } }), 1);
  // Someone signed up with another person's email and waits for them to arrive with Google.
  await browser().auth("POST", "/sign-up/email", { name: "Mallory", email: mail("max"), password: PASSWORD });
  assert.equal(await withGoogle(mail("max"), true), false);
});

test("passwords, tokens, cookies and links never reach the log", async () => {
  const log = lines.join("\n");
  assert.ok(log.includes("/api/auth/"), "requests are logged");
  for (const [what, secret] of [["password", PASSWORD], ["session", [...ann.jar.values()][0]!], ["token", "eyJ"]] as const) assert.ok(!log.includes(secret), what);
  assert.doesNotMatch(log, /reset-password\/[A-Za-z0-9]{8}/);
});

test("sign-ups closed: invited people still join; nobody else gets an account or a new organization, and the answer tells nothing", async () => {
  const guest = mail("closed-guest");
  assert.equal((await invite(ann, guest)).statusCode, 200);
  signupsOpen = false;
  try {
    const signUp = (email: string) => browser().auth("POST", "/sign-up/email", { name: "N", email, password: PASSWORD, callbackURL: "/" });
    const stranger = await signUp(mail("closed-stranger"));
    const existing = await signUp(ann.email);
    assert.equal(stranger.statusCode, 403, stranger.body);
    assert.deepEqual([existing.statusCode, existing.body], [stranger.statusCode, stranger.body], "an address with an account gets the same answer");
    const viaGoogle = mail("closed-google");
    google[viaGoogle] = { verified: true };
    assert.equal((await browser().auth("POST", "/sign-in/social", { provider: "google", idToken: { token: viaGoogle } })).statusCode, 403);
    assert.equal(await prisma.user.count({ where: { email: { in: [mail("closed-stranger"), viaGoogle] } } }), 0);
    assert.equal((await signUp(guest)).statusCode, 200);
    assert.equal((await bob.auth("POST", "/organization/create", { name: "Another", slug: randomUUID() })).statusCode, 403);
  } finally {
    signupsOpen = true;
  }
});

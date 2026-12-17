// Copying accounts from Clerk into our tables: a stand-in for Clerk's API, the real database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { prisma } from "@workforce/database";
import { applyImport, planImport, readClerk } from "./import-clerk.ts";

const run = randomUUID().slice(0, 8);
const id = (name: string) => `${name}_${run}`;
const mail = (name: string) => `${name}-${run}@test.example`;
const user = (name: string, status: string | null, more: object = {}) => ({
  id: id(name),
  first_name: name,
  last_name: null,
  primary_email_address_id: "e1",
  email_addresses: [
    { id: "e0", email_address: mail(`${name}-old`), verification: { status: "verified" } },
    { id: "e1", email_address: mail(name).toUpperCase(), verification: status ? { status } : null },
  ],
  image_url: "https://img.example/x",
  has_image: false,
  banned: false,
  created_at: 1_700_000_000_000,
  ...more,
});
const member = (name: string, role: string, created_at: number) => ({ role, created_at, public_user_data: { user_id: id(name) } });

const users = [user("ana", "verified"), user("ben", "unverified"), user("cy", null), user("eve", "verified", { banned: true }), user("taken", "verified")];
const orgs = [
  { id: id("org_one"), name: "One", created_by: id("ben"), created_at: 1_700_000_000_000 },
  { id: id("org_two"), name: "Two", created_by: id("ben"), created_at: 1_700_000_000_000 },
];
const members: Record<string, object[]> = {
  // Ben created both, and is no longer an admin of the second, where Cy became admin before Ana.
  [id("org_one")]: [member("ana", "org:admin", 1), member("ben", "org:admin", 2), member("cy", "org:member", 3), member("eve", "org:admin", 4)],
  [id("org_two")]: [member("ana", "org:admin", 9), member("ben", "org:member", 1), member("cy", "org:admin", 5)],
};
const asked: string[] = [];
const clerk = async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input));
  assert.equal(init?.method ?? "GET", "GET", "Clerk is only read");
  assert.equal(new Headers(init?.headers).get("authorization"), "Bearer sk_test");
  asked.push(url.pathname + url.search);
  const [from, size] = [Number(url.searchParams.get("offset")), Number(url.searchParams.get("limit"))];
  const path = url.pathname.replace("/v1/", "");
  const all = path === "users" ? users : path === "organizations" ? orgs : members[path.split("/")[1]!]!;
  const page = all.slice(from, from + size);
  return Response.json(path === "users" ? page : { data: page, total_count: all.length });
};

const roles = async (org: string) =>
  Object.fromEntries((await prisma.member.findMany({ where: { organizationId: id(org) } })).map((m) => [m.userId.split("_")[0], m.role]));

after(async () => {
  await prisma.organization.deleteMany({ where: { id: { in: orgs.map((o) => o.id) } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: `-${run}@test.example` } } });
  await prisma.$disconnect();
});

test("ids, roles and verified emails are kept; a second run changes nothing", async () => {
  // The first organization is already in our database, under the short name Clerk's session gave it.
  await prisma.organization.create({ data: { id: id("org_one"), name: "one-slug" } });
  await prisma.user.create({ data: { id: id("new"), name: "New", email: mail("taken") } });

  const data = await readClerk("sk_test", clerk, 2);
  assert.equal(data.users.length, users.length, "every page is read");
  const plan = await planImport(data);
  assert.equal(await prisma.member.count({ where: { organizationId: id("org_one") } }), 0, "planning writes nothing");
  assert.deepEqual(plan.skipped.map((s) => s.id).sort(), [id("eve"), id("taken")]);
  await applyImport(plan);

  const saved = Object.fromEntries((await prisma.user.findMany({ where: { id: { in: users.map((u) => u.id) } } })).map((u) => [u.id, u]));
  assert.deepEqual(Object.keys(saved).sort(), [id("ana"), id("ben"), id("cy")]);
  assert.equal(saved[id("ana")]!.email, mail("ana"), "the primary email, in lower case");
  assert.equal(saved[id("ana")]!.emailVerified, true);
  assert.equal(saved[id("ben")]!.emailVerified, false);
  assert.equal(saved[id("cy")]!.emailVerified, false);
  assert.equal(await prisma.authAccount.count({ where: { userId: { in: Object.keys(saved) } } }), 0, "no passwords");

  assert.deepEqual(await roles("org_one"), { ana: "admin", ben: "owner", cy: "member" }, "the creator is the owner");
  assert.deepEqual(await roles("org_two"), { ana: "admin", ben: "member", cy: "owner" }, "otherwise the first admin");
  assert.equal((await prisma.organization.findUniqueOrThrow({ where: { id: id("org_one") } })).name, "One");

  // Afterwards people change things here. Running it again must not bring the old state back.
  await prisma.member.deleteMany({ where: { organizationId: id("org_one"), userId: id("cy") } });
  await prisma.organization.update({ where: { id: id("org_one") }, data: { name: "Renamed" } });
  await prisma.user.update({ where: { id: id("ana") }, data: { name: "Ana B" } });
  const again = await planImport(await readClerk("sk_test", clerk));
  assert.deepEqual([again.users.length, again.organizations.length, again.members.length], [0, 0, 0]);
  await applyImport(again);
  assert.deepEqual(await roles("org_one"), { ana: "admin", ben: "owner" });
  assert.equal((await prisma.organization.findUniqueOrThrow({ where: { id: id("org_one") } })).name, "Renamed");
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: id("ana") } })).name, "Ana B");
});

test("a refusal from Clerk stops the import", async () => {
  await assert.rejects(readClerk("sk_test", async () => new Response("no", { status: 401 })), /Clerk answered 401/);
});

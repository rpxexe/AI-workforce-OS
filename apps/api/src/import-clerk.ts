// One-time copy of accounts from Clerk into our own sign-in tables, with the same ids, so data, roles and assignments stay
// linked. It only reads from Clerk, shows what it will write and asks first. Passwords are not copied: each person sets one
// through "Forgot password". Running it again adds only what is missing.
//
//   pnpm --filter @workforce/api auth:import-clerk      (CLERK_SECRET_KEY set in the shell for this run)
import { createInterface } from "node:readline/promises";
import { prisma } from "@workforce/database";
import { ADMIN_ROLE } from "@workforce/shared";

type ClerkUser = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  primary_email_address_id: string | null;
  email_addresses: { id: string; email_address: string; verification: { status?: string } | null }[];
  image_url?: string;
  has_image?: boolean;
  banned?: boolean;
  created_at: number;
};
type ClerkMember = { role: string; created_at: number; public_user_data: { user_id: string } };
type ClerkOrganization = { id: string; name: string; created_by?: string; created_at: number; members: ClerkMember[] };

export async function readClerk(key: string, request: typeof fetch = fetch, pageSize = 500) {
  const all = async <T>(path: string) => {
    const rows: T[] = [];
    for (;;) {
      const res = await request(`https://api.clerk.com/v1/${path}?limit=${pageSize}&offset=${rows.length}&order_by=%2Bcreated_at`, {
        headers: { authorization: `Bearer ${key}` },
      });
      if (!res.ok) throw new Error(`Clerk answered ${res.status} for ${path}`);
      const body = (await res.json()) as T[] | { data: T[] };
      const page = Array.isArray(body) ? body : body.data;
      rows.push(...page);
      if (page.length < pageSize) return rows;
    }
  };
  const users = await all<ClerkUser>("users");
  const organizations: ClerkOrganization[] = [];
  for (const o of await all<Omit<ClerkOrganization, "members">>("organizations"))
    organizations.push({ ...o, members: await all<ClerkMember>(`organizations/${o.id}/memberships`) });
  return { users, organizations };
}

/** What is missing in our tables. Writes nothing. */
export async function planImport(clerk: Awaited<ReturnType<typeof readClerk>>) {
  const skipped: { id: string; why: string }[] = [];
  const warnings: string[] = [];
  const ours = await prisma.user.findMany({ select: { id: true, email: true } });
  const known = new Set(ours.map((u) => u.id));
  const emails = new Set(ours.map((u) => u.email));

  const users = clerk.users.flatMap((u) => {
    if (known.has(u.id)) return [];
    const primary = u.email_addresses.find((e) => e.id === u.primary_email_address_id);
    const email = primary?.email_address.toLowerCase();
    const why = u.banned ? "banned in Clerk" : !email ? "no email address" : emails.has(email) ? `${email} already has an account here; invite it instead` : null;
    if (why || !email) {
      skipped.push({ id: u.id, why: why! });
      return [];
    }
    known.add(u.id);
    emails.add(email);
    return {
      id: u.id,
      name: [u.first_name, u.last_name].filter(Boolean).join(" ") || email.split("@")[0]!,
      email,
      emailVerified: primary!.verification?.status === "verified",
      image: u.has_image ? (u.image_url ?? null) : null,
      createdAt: new Date(u.created_at),
    };
  });

  // An organization that has members here was imported before. People may have been removed since, so it is left alone.
  const done = new Set((await prisma.member.groupBy({ by: ["organizationId"] })).map((m) => m.organizationId));
  const organizations = clerk.organizations.filter((o) => !done.has(o.id)).map((o) => ({ id: o.id, name: o.name, createdAt: new Date(o.created_at) }));
  const members = clerk.organizations
    .filter((o) => !done.has(o.id))
    .flatMap((o) => {
      const people = o.members.filter((m) => known.has(m.public_user_data.user_id)).sort((a, b) => a.created_at - b.created_at);
      const admins = people.filter((m) => m.role === ADMIN_ROLE);
      const owner = admins.find((m) => m.public_user_data.user_id === o.created_by) ?? admins[0];
      if (!owner) warnings.push(`${o.name} (${o.id}) has no admin to become its owner`);
      return people.map((m) => ({
        id: crypto.randomUUID(),
        organizationId: o.id,
        userId: m.public_user_data.user_id,
        role: m === owner ? "owner" : m.role === ADMIN_ROLE ? "admin" : "member",
        createdAt: new Date(m.created_at),
      }));
    });
  return { users, organizations, members, skipped, warnings };
}

/** All or nothing. */
export const applyImport = ({ users, organizations, members }: Awaited<ReturnType<typeof planImport>>) =>
  prisma.$transaction(
    async (tx) => {
      await tx.user.createMany({ data: users });
      for (const { id, name, createdAt } of organizations) await tx.organization.upsert({ where: { id }, create: { id, name, createdAt }, update: { name } });
      await tx.member.createMany({ data: members });
    },
    { timeout: 120_000 },
  );

async function main() {
  const key = process.env.CLERK_SECRET_KEY;
  if (!key) throw new Error("CLERK_SECRET_KEY must be set in the shell for this run");
  const plan = await planImport(await readClerk(key));
  const emails = new Map(plan.users.map((u) => [u.id, u.email]));
  console.log(`Database: ${new URL(process.env.DATABASE_URL!).host}`);
  console.log(`Clerk key: ${key.startsWith("sk_live_") ? "live" : "test"}\n`);
  for (const u of plan.users) console.log(`user          ${u.id}  ${u.email}${u.emailVerified ? "" : "  (email not verified)"}`);
  for (const o of plan.organizations) {
    console.log(`organization  ${o.id}  ${o.name}`);
    for (const m of plan.members) if (m.organizationId === o.id) console.log(`  ${m.role.padEnd(11)} ${emails.get(m.userId) ?? m.userId}`);
  }
  for (const s of plan.skipped) console.log(`skipped       ${s.id}  ${s.why}`);
  for (const w of plan.warnings) console.log(`warning       ${w}`);
  console.log(`\n${plan.users.length} users, ${plan.organizations.length} organizations, ${plan.members.length} memberships to write.`);
  if (!plan.users.length && !plan.organizations.length) return;
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await ask.question('Type "import" to write them: ');
  ask.close();
  if (answer.trim() !== "import") return console.log("Nothing written.");
  await applyImport(plan);
  console.log("Done. Ask everyone to open Forgot password and set a password.");
}

if (import.meta.main)
  main()
    .catch((err: unknown) => {
      console.error(err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());

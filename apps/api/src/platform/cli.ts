// Phase 19: the server-side CLI for platform admins. Nobody can sign up: the first admin is created here, and an admin who lost
// both the authenticator and the recovery codes, with no other admin to reset them, is reset here (break-glass). Each prints a
// one-time enrollment link (24 hours) to hand to the person, and writes an audit row (actor "cli").
//
//   pnpm --filter @workforce/api platform:create-admin --email you@example.com --name "Your Name"
//   pnpm --filter @workforce/api platform:reset-2fa --email you@example.com
import { parseArgs } from "node:util";
import { prisma } from "@workforce/database";
import { createEnrollment, platformAudit, platformKeysFromEnv, resetTwoFactor } from "./auth.ts";

export async function runCli(argv: string[], log: (line: string) => void = console.log) {
  const { positionals, values } = parseArgs({ args: argv, allowPositionals: true, options: { email: { type: "string" }, name: { type: "string" } } });
  const [command] = positionals;
  const email = values.email?.trim().toLowerCase();
  if (!email || (command !== "create-admin" && command !== "reset-2fa")) throw new Error('Usage: create-admin --email <email> --name "<name>" | reset-2fa --email <email>');
  // The API cannot enroll anyone without it, so a link made now would not work.
  if (!platformKeysFromEnv()) throw new Error("PLATFORM_AUTH_KEY (32+ characters) must be set: it seals the authenticator secrets");
  const origin = process.env.DASHBOARD_ORIGIN ?? "http://localhost:3000";
  const existing = await prisma.platformAdmin.findUnique({ where: { email } });
  const link = await prisma.$transaction(async (tx) => {
    if (command === "create-admin") {
      if (existing) throw new Error(`${email} is already a platform admin; use reset-2fa`);
      if (!values.name?.trim()) throw new Error("--name is required");
      const admin = await tx.platformAdmin.create({ data: { email, name: values.name.trim(), createdBy: "cli" } });
      await platformAudit(tx, { actorId: "cli", action: "admin_invited", detail: { adminId: admin.id, email } });
      return createEnrollment(tx, admin.id, origin);
    }
    if (!existing) throw new Error(`${email} is not a platform admin`);
    await platformAudit(tx, { actorId: "cli", action: "two_factor_reset", detail: { adminId: existing.id, email } });
    return resetTwoFactor(tx, existing.id, origin);
  });
  log(`Enrollment link for ${email} (valid 24 hours, once):\n${link.url}`);
  return link;
}

if (import.meta.main)
  runCli(process.argv.slice(2))
    .catch((err: unknown) => {
      console.error(err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());

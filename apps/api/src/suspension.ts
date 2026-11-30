// Phase 19: whether a platform admin has suspended an organization. Asked on every write by its members or API keys, every limit
// check, every public entry point and inbound message. A primary-key read, not cached, so a suspension or reinstatement applies
// to the very next request on every API process.
import { prisma } from "@workforce/database";

export const SUSPENDED_MESSAGE = "This organization is suspended. Contact support.";

export async function suspended(organizationId: string): Promise<boolean> {
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { status: true } });
  return org?.status === "SUSPENDED";
}

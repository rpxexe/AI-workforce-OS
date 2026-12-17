import { Prisma, prisma } from "@workforce/database";
import { deleteOrganizationSchema, workspaceSchema, type Workspace } from "@workforce/shared";
import type { FastifyInstance } from "fastify";
import { guards, httpError, type Authenticate } from "./auth.ts";
import { platformAudit } from "./platform/auth.ts";

const toWorkspace = (w: { id: string; name: string; createdAt: Date }): Workspace => ({
  id: w.id,
  name: w.name,
  createdAt: w.createdAt.toISOString(),
});

/** Subscription states that charge, or will. */
export const PAYING = ["active", "trialing", "past_due"];

/** Deletes files from the platform's own storage. Never fails: what stays is logged. */
export type DropFiles = (files: { storageConnectionId: string | null; storageKey: string | null }[]) => void;

/**
 * Deletes an organization and everything in it (every tenant table cascades), with its audit row, for its owner or a platform
 * admin. Its files in the platform's storage go too; the ones in its own storage are its own to keep.
 */
export async function deleteOrganization(id: string, confirmName: string, by: { actorId: string; ip: string }, dropFiles: DropFiles) {
  const places = (await prisma.platformProvider.findMany({ where: { type: "storage" }, select: { id: true } })).map((p) => p.id);
  const stored = { where: { organizationId: id, storageConnectionId: { in: places } }, select: { storageConnectionId: true, storageKey: true } } as const;
  const files = places.length > 0 ? (await Promise.all([prisma.knowledgeDocument.findMany(stored), prisma.callRecording.findMany(stored)])).flat() : [];
  await prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUnique({ where: { id }, include: { billingAccount: true } });
    if (!org) throw httpError(404, "Organization not found");
    if (confirmName.trim() !== org.name.trim()) throw httpError(400, "Type the organization's name to confirm");
    const a = org.billingAccount;
    // Deleting would drop the only link to a subscription Stripe keeps charging.
    if (a?.stripeSubscriptionId && PAYING.includes(a.status) && !a.cancelAtPeriodEnd)
      throw httpError(409, "This organization has an active subscription. Cancel it first.");
    await platformAudit(tx, { ...by, action: "deleted", organizationId: id, detail: { organizationName: org.name, plan: a?.plan ?? "free" } });
    await tx.organization.delete({ where: { id } });
  }, { timeout: 60_000 });
  dropFiles(files);
}

export function workspaceRoutes(app: FastifyInstance, authenticate: Authenticate, dropFiles: DropFiles) {
  const { member, admin } = guards(authenticate);

  // Phase 19: whether a platform admin suspended this organization (the app shell shows a banner).
  app.get("/organization/status", async (req): Promise<{ suspended: boolean }> => {
    const { organizationId } = member(req);
    const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { status: true } });
    return { suspended: org?.status === "SUSPENDED" };
  });

  app.delete("/organization", async (req) => {
    const { organizationId, userId } = member(req);
    if (!(await prisma.member.findFirst({ where: { organizationId, userId, role: { contains: "owner" } } }))) throw httpError(403, "Only the owner can delete the organization");
    await deleteOrganization(organizationId, deleteOrganizationSchema.parse(req.body ?? {}).confirmName, { actorId: userId, ip: req.ip }, dropFiles);
    return { ok: true };
  });

  // The first request from a new organization creates its default workspace (and, in tests, the organization's row).
  app.get("/workspaces", async (req): Promise<Workspace[]> => {
    const auth = member(req);
    const list = () =>
      prisma.workspace.findMany({ where: { organizationId: auth.organizationId }, orderBy: { createdAt: "asc" } });

    let workspaces = await list();
    if (workspaces.length === 0) {
      // ON CONFLICT DO NOTHING, so first requests arriving together neither fail nor create two
      // defaults. Prisma's upsert is a read then an insert, and loses that race with P2002.
      await prisma.organization.createMany({
        data: [{ id: auth.organizationId, name: auth.organizationName }],
        skipDuplicates: true,
      });
      await prisma.workspace.createMany({
        data: [{ organizationId: auth.organizationId, name: "Default" }],
        skipDuplicates: true,
      });
      workspaces = await list();
    }
    return workspaces.map(toWorkspace);
  });

  app.post("/workspaces", async (req, reply) => {
    const auth = admin(req);
    const { name } = workspaceSchema.parse(req.body);
    try {
      const workspace = await prisma.workspace.create({ data: { organizationId: auth.organizationId, name } });
      return reply.code(201).send(toWorkspace(workspace));
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")
        throw httpError(409, "A workspace with this name already exists");
      // The organization row is created by GET /workspaces, which the dashboard always calls first.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003")
        throw httpError(409, "Organization is not set up yet. Reload and try again.");
      throw err;
    }
  });
}

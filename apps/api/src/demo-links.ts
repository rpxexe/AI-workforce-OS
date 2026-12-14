// Public demo links: create, list and revoke. The visitor side is the web chat routes (channels/webchat.ts) through
// the virtual channel in channels/virtual.ts.
import { randomBytes } from "node:crypto";
import { prisma, type DemoLink } from "@workforce/database";
import { createDemoLinkSchema, type CreateDemoLink, type DemoLinkInfo } from "@workforce/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "./auth.ts";
import { employeeParams, within } from "./employees.ts";
import { dashboardOrigin } from "./channels/virtual.ts";

type Tenant = { organizationId: string; workspaceId: string };

export const toDemoLink = (l: DemoLink): DemoLinkInfo => ({
  id: l.id,
  employeeId: l.employeeId,
  label: l.label,
  token: l.token,
  url: `${dashboardOrigin()}/try/${l.token}`,
  voice: l.voice,
  expiresAt: l.expiresAt?.toISOString() ?? null,
  revokedAt: l.revokedAt?.toISOString() ?? null,
  maxConversationsPerDay: l.maxConversationsPerDay,
  maxCallMinutesPerDay: l.maxCallMinutesPerDay,
  createdAt: l.createdAt.toISOString(),
});

const employeeIn = async (scope: Tenant, id: string) => {
  if (!(await prisma.aiEmployee.findFirst({ where: { id, ...within(scope) }, select: { id: true } }))) throw httpError(404, "Employee not found");
};

export async function createDemoLink(scope: Tenant, employeeId: string, body: CreateDemoLink, createdBy: string) {
  await employeeIn(scope, employeeId);
  if (body.expiresAt && new Date(body.expiresAt) <= new Date()) throw httpError(400, "The expiry must be in the future");
  return toDemoLink(
    await prisma.demoLink.create({
      data: {
        ...within(scope),
        employeeId,
        token: `dl_${randomBytes(18).toString("base64url")}`,
        secret: randomBytes(32).toString("base64url"),
        label: body.label,
        voice: body.voice,
        expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
        createdBy,
      },
    }),
  );
}

export async function listDemoLinks(scope: Tenant, employeeId: string) {
  await employeeIn(scope, employeeId);
  return (await prisma.demoLink.findMany({ where: { ...within(scope), employeeId }, orderBy: { createdAt: "desc" }, take: 100 })).map(toDemoLink);
}

/** Revokes a link (already revoked: unchanged). 404 when it is not in the tenant. */
export async function revokeDemoLink(scope: Tenant, linkId: string) {
  const link = await prisma.demoLink.findFirst({ where: { id: linkId, ...within(scope) } });
  if (!link) throw httpError(404, "Demo link not found");
  return toDemoLink(link.revokedAt ? link : await prisma.demoLink.update({ where: { id: link.id }, data: { revokedAt: new Date() } }));
}

export function demoLinkRoutes(app: FastifyInstance, authenticate: Authenticate) {
  const { member, admin, inWorkspace } = guards(authenticate);
  const base = "/workspaces/:workspaceId/employees/:id/demo-links";

  app.get(base, async (req) => {
    const { workspaceId, id } = employeeParams.parse(req.params);
    return listDemoLinks(await inWorkspace(member(req), workspaceId), id);
  });

  app.post(base, async (req, reply) => {
    const { workspaceId, id } = employeeParams.parse(req.params);
    const auth = admin(req);
    const scope = await inWorkspace(auth, workspaceId);
    return reply.code(201).send(await createDemoLink(scope, id, createDemoLinkSchema.parse(req.body), auth.userId));
  });

  app.delete(`${base}/:linkId`, async (req) => {
    const { workspaceId, id, linkId } = employeeParams.extend({ linkId: z.string().min(1) }).parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const link = await prisma.demoLink.findFirst({ where: { id: linkId, employeeId: id, ...within(scope) }, select: { id: true } });
    if (!link) throw httpError(404, "Demo link not found");
    return revokeDemoLink(scope, linkId);
  });
}

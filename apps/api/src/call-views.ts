// Phase D: saved views of the call log. Shared with the workspace; members save their own, and delete their own
// (admins delete any).
import { prisma } from "@workforce/database";
import { ADMIN_ROLE, savedCallViewSchema, type SavedCallView } from "@workforce/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "./auth.ts";
import { within } from "./employees.ts";

/** A workspace keeps at most this many views. */
const MAX_VIEWS = 50;
const workspaceParams = z.object({ workspaceId: z.string().min(1) });
const viewParams = workspaceParams.extend({ viewId: z.string().min(1) });

const toView = (v: { id: string; name: string; filters: unknown; createdBy: string; createdAt: Date }): SavedCallView => ({
  id: v.id,
  name: v.name,
  filters: v.filters as SavedCallView["filters"],
  createdBy: v.createdBy,
  createdAt: v.createdAt.toISOString(),
});

export function callViewRoutes(app: FastifyInstance, authenticate: Authenticate) {
  const { member, inWorkspace } = guards(authenticate);
  const views = "/workspaces/:workspaceId/call-views";

  app.get(views, async (req): Promise<SavedCallView[]> => {
    const scope = await inWorkspace(member(req), workspaceParams.parse(req.params).workspaceId);
    return (await prisma.savedCallView.findMany({ where: within(scope), orderBy: { name: "asc" } })).map(toView);
  });

  app.post(views, async (req, reply): Promise<SavedCallView> => {
    const caller = member(req);
    const scope = await inWorkspace(caller, workspaceParams.parse(req.params).workspaceId);
    const { name, filters } = savedCallViewSchema.parse(req.body);
    if ((await prisma.savedCallView.count({ where: within(scope) })) >= MAX_VIEWS) throw httpError(409, `A workspace can keep ${MAX_VIEWS} views; delete one first`);
    const view = await prisma.savedCallView.create({ data: { ...within(scope), name, filters, createdBy: caller.userId } });
    void reply.code(201);
    return toView(view);
  });

  app.delete(`${views}/:viewId`, async (req, reply) => {
    const { workspaceId, viewId } = viewParams.parse(req.params);
    const caller = member(req);
    const scope = await inWorkspace(caller, workspaceId);
    const view = await prisma.savedCallView.findFirst({ where: { id: viewId, ...within(scope) } });
    if (!view) throw httpError(404, "View not found");
    if (view.createdBy !== caller.userId && caller.role !== ADMIN_ROLE) throw httpError(403, "Only its author or an admin can delete this view");
    await prisma.savedCallView.delete({ where: { id: view.id } });
    return reply.code(204).send();
  });
}

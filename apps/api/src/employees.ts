import { configOf } from "@workforce/agent-runtime";
import { Prisma, prisma } from "@workforce/database";
import {
  employeeConfigSchema,
  employeeTagsSchema,
  listEmployeesQuery,
  publishSchema,
  setStatusSchema,
  type EmployeeConfig,
  type EmployeeDetail,
  type EmployeePage,
  type EmployeeSummary,
  type EmployeeVersion,
  type UsageLimiter,
} from "@workforce/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate, type Member } from "./auth.ts";
import { keysetQuery, pagingContext } from "./cursor.ts";
import { assertPublishable, release } from "./releases.ts";

type VersionRow = Prisma.AiEmployeeVersionGetPayload<object>;

export { configOf };

const toVersion = (v: VersionRow): EmployeeVersion => ({
  ...configOf(v),
  number: v.number,
  createdBy: v.createdBy,
  createdAt: v.createdAt.toISOString(),
});

const detailInclude = {
  versions: { orderBy: { number: "desc" } },
  publishedVersion: { select: { number: true } },
} satisfies Prisma.AiEmployeeInclude;

const toDetail = (e: Prisma.AiEmployeeGetPayload<{ include: typeof detailInclude }>): EmployeeDetail => ({
  id: e.id,
  status: e.status,
  tags: e.tags,
  publishedVersion: e.publishedVersion?.number ?? null,
  createdAt: e.createdAt.toISOString(),
  updatedAt: e.updatedAt.toISOString(),
  versions: e.versions.map(toVersion),
});

const workspaceParams = z.object({ workspaceId: z.string().min(1) });
export const employeeParams = workspaceParams.extend({ id: z.string().min(1) });

export type Scope = Member & { workspaceId: string };
/** The tenant filter every employee query carries. */
export const within = (s: { organizationId: string; workspaceId: string }) => ({ organizationId: s.organizationId, workspaceId: s.workspaceId });

const summaryInclude = {
  versions: { orderBy: { number: "desc" }, take: 1 },
  publishedVersion: { select: { number: true } },
} satisfies Prisma.AiEmployeeInclude;

const toSummaries = (employees: Prisma.AiEmployeeGetPayload<{ include: typeof summaryInclude }>[]): EmployeeSummary[] =>
  employees.flatMap((e) => {
    const latest = e.versions[0];
    if (!latest) return [];
    const { name, role, description, avatar, language } = configOf(latest);
    return {
      id: e.id,
      status: e.status,
      name,
      role,
      description,
      avatar,
      language,
      latestVersion: latest.number,
      publishedVersion: e.publishedVersion?.number ?? null,
      updatedAt: e.updatedAt.toISOString(),
      tags: e.tags,
    };
  });

const statusFilter = (archived: boolean): Prisma.AiEmployeeWhereInput["status"] => (archived ? "ARCHIVED" : { not: "ARCHIVED" });
const newestFirst = [{ updatedAt: "desc" as const }, { id: "desc" as const }];

/**
 * A workspace's employees, most recently changed first: the archived ones, or the rest (the default).
 * The whole list: the Current tab searches and pages it in the browser, the dashboard counts it and
 * pickers offer it. Plan limits bound the current list (50 at most); archived ones are paged (pageEmployees).
 */
export async function listEmployees(scope: { organizationId: string; workspaceId: string }, archived = false, tag?: string): Promise<EmployeeSummary[]> {
  const employees = await prisma.aiEmployee.findMany({
    where: { ...within(scope), status: statusFilter(archived), ...(tag ? { tags: { has: tag } } : {}) },
    orderBy: newestFirst,
    include: summaryInclude,
  });
  return toSummaries(employees);
}

/**
 * One cursor page of the tab, newest change first. The search runs on each employee's latest version (what the list
 * shows), so a page is never short. Archived employees are not plan-limited, so the Archived tab pages here instead
 * of loading every row; the (organizationId, workspaceId, status, updatedAt) index walks the tab in order.
 */
export async function pageEmployees(
  scope: { organizationId: string; workspaceId: string },
  { archived, q, tag, ...paging }: { archived: boolean; q?: string; tag?: string; limit: number; cursor?: string; before?: string; last?: "1" },
): Promise<EmployeePage> {
  const context = pagingContext(scope.workspaceId, archived, q, tag);
  const k = keysetQuery(paging, context, "date", "updatedAt");
  const after = k.position;
  // Wildcards in the search match themselves, as Prisma's contains does elsewhere.
  const term = q ? `%${q.replace(/[\\%_]/g, "\\$&")}%` : null;
  const ids = await prisma.$queryRaw<{ id: string; updatedAt: Date }[]>`
    SELECT e.id, e."updatedAt"
    FROM "AIEmployee" e
    JOIN LATERAL (SELECT v.name, v.role FROM "AIEmployeeVersion" v WHERE v."employeeId" = e.id ORDER BY v.number DESC LIMIT 1) latest ON true
    WHERE e."organizationId" = ${scope.organizationId} AND e."workspaceId" = ${scope.workspaceId}
      AND ${archived ? Prisma.sql`e.status = 'ARCHIVED'` : Prisma.sql`e.status <> 'ARCHIVED'`}
      AND (${term}::text IS NULL OR latest.name ILIKE ${term} OR latest.role ILIKE ${term})
      AND (${tag ?? null}::text IS NULL OR ${tag ?? null}::text = ANY(e.tags))
      AND ${after ? (k.order === "desc" ? Prisma.sql`(e."updatedAt", e.id) < (${after.value}, ${after.id})` : Prisma.sql`(e."updatedAt", e.id) > (${after.value}, ${after.id})`) : Prisma.sql`true`}
    ORDER BY e."updatedAt" ${Prisma.raw(k.order)}, e.id ${Prisma.raw(k.order)}
    LIMIT ${k.take}`;
  const { page, nextCursor, prevCursor } = k.page(ids, (r) => r.updatedAt);
  const rows = await prisma.aiEmployee.findMany({ where: { ...within(scope), id: { in: page.map((r) => r.id) } }, include: summaryInclude });
  const position = new Map(page.map((r, i) => [r.id, i]));
  rows.sort((x, y) => position.get(x.id)! - position.get(y.id)!);
  return { data: toSummaries(rows), nextCursor, prevCursor };
}

/**
 * AI Employee CRUD. Every query is scoped to the organization in the session and to a workspace
 * of that organization; an employee anywhere else answers 404, the same as one that does not exist.
 */
export function employeeRoutes(app: FastifyInstance, authenticate: Authenticate, planLimits?: UsageLimiter) {
  const { member, admin, inWorkspace } = guards(authenticate);
  /** 402 when the organization's plan allows no more AI employees (archived ones do not count). */
  const roomForOneMore = async (organizationId: string) => {
    const refused = await planLimits?.(organizationId, ["employees"]);
    if (refused) throw httpError(402, refused);
  };
  const base = "/workspaces/:workspaceId/employees";

  /** Resolves the caller, the workspace and (for item routes) the employee id in one step. */
  const scoped = async (req: FastifyRequest, guard: typeof member) => {
    const params = employeeParams.partial({ id: true }).parse(req.params);
    return { scope: await inWorkspace(guard(req), params.workspaceId), id: params.id ?? "" };
  };

  const loadDetail = async (scope: Scope, id: string) => {
    const employee = await prisma.aiEmployee.findFirst({ where: { id, ...within(scope) }, include: detailInclude });
    if (!employee) throw httpError(404, "Employee not found");
    return toDetail(employee);
  };

  const latestVersion = async (scope: Scope, id: string) => {
    const latest = await prisma.aiEmployeeVersion.findFirst({
      where: { employee: { id, ...within(scope) } },
      orderBy: { number: "desc" },
    });
    if (!latest) throw httpError(404, "Employee not found");
    return latest;
  };

  const create = async (scope: Scope, config: EmployeeConfig) => {
    await roomForOneMore(scope.organizationId);
    const employee = await prisma.aiEmployee.create({
      data: {
        ...within(scope),
        createdBy: scope.userId,
        versions: { create: { ...config, number: 1, createdBy: scope.userId } },
      },
      include: detailInclude,
    });
    return toDetail(employee);
  };

  app.get(base, async (req): Promise<EmployeeSummary[] | EmployeePage> => {
    const { scope } = await scoped(req, member);
    const { archived, q, tag, limit, cursor, before, last } = listEmployeesQuery.parse(req.query);
    if (limit === undefined) return listEmployees(scope, archived === "true", tag);
    return pageEmployees(scope, { archived: archived === "true", q, tag, limit, cursor, before, last });
  });

  // Tags organize the list; they are not part of a version, so setting them saves nothing else.
  app.put(`${base}/:id/tags`, async (req) => {
    const { scope, id } = await scoped(req, admin);
    const { tags } = employeeTagsSchema.parse(req.body);
    const where = { id, ...within(scope) };
    const current = await prisma.aiEmployee.findFirst({ where, select: { updatedAt: true } });
    if (!current) throw httpError(404, "Employee not found");
    // Passing updatedAt back keeps the list order; organizing is not editing.
    const { count } = await prisma.aiEmployee.updateMany({ where, data: { tags, updatedAt: current.updatedAt } });
    if (count === 0) throw httpError(404, "Employee not found");
    return { tags };
  });

  app.post(base, async (req, reply) => {
    const { scope } = await scoped(req, admin);
    return reply.code(201).send(await create(scope, employeeConfigSchema.parse(req.body)));
  });

  app.get(`${base}/:id`, async (req) => {
    const { scope, id } = await scoped(req, member);
    return loadDetail(scope, id);
  });

  /** Appends a version; nothing goes live until it is published. */
  const saveVersion = async (scope: Scope, id: string, config: EmployeeConfig) => {
    const latest = await latestVersion(scope, id);
    try {
      await prisma.aiEmployee.update({
        where: { id },
        data: {
          updatedAt: new Date(),
          versions: { create: { ...config, number: latest.number + 1, createdBy: scope.userId } },
        },
      });
    } catch (err) {
      // Two saves raced for the same version number; the unique index let one through.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")
        throw httpError(409, "Someone else saved this employee at the same time. Reload and try again.");
      throw err;
    }
  };

  /** Moves the live pointer to a version (and logs the release); 409 during a rollout or for an unapproved suggestion's version. */
  const publish = async (scope: Scope, id: string, version: number) => {
    const target = await prisma.aiEmployeeVersion.findFirst({
      where: { number: version, employee: { id, ...within(scope) } },
      select: { id: true, number: true, employee: { select: { id: true, status: true, publishedVersion: { select: { id: true, number: true } } } } },
    });
    if (!target) throw httpError(404, "Version not found");
    if (target.employee.publishedVersion?.id === target.id) return;
    await assertPublishable(id, target.id);
    await prisma.$transaction((tx) => release(tx, { scope, employee: target.employee, version: target, action: "publish", by: scope.userId }));
  };

  // Saving never changes an existing version: it appends one. Production keeps serving the
  // published version until someone publishes the new one.
  app.put(`${base}/:id`, async (req) => {
    const { scope, id } = await scoped(req, admin);
    await saveVersion(scope, id, employeeConfigSchema.parse(req.body));
    return loadDetail(scope, id);
  });

  app.post(`${base}/:id/publish`, async (req) => {
    const { scope, id } = await scoped(req, admin);
    await publish(scope, id, publishSchema.parse(req.body).version);
    return loadDetail(scope, id);
  });

  /** Pause, resume, archive and restore. */
  const setStatus = async (scope: Scope, id: string, status: "ACTIVE" | "PAUSED" | "ARCHIVED") => {
    const employee = await prisma.aiEmployee.findFirst({
      where: { id, ...within(scope) },
      select: { publishedVersionId: true, status: true },
    });
    if (!employee) throw httpError(404, "Employee not found");
    if (employee.status === "ARCHIVED" && status !== "ARCHIVED") await roomForOneMore(scope.organizationId);
    const published = employee.publishedVersionId !== null;
    if (status === "ACTIVE" && !published) throw httpError(409, "Publish a version before activating this employee");
    if (status === "ACTIVE" && (await prisma.marketplaceInstall.count({ where: { employeeId: id, lapsedAt: { not: null } } })))
      throw httpError(402, "This marketplace template's monthly fee is unpaid. Add money to the wallet and it starts again within a few minutes.");
    // An employee with nothing published has no live state to pause: restoring it returns it to draft.
    const next = status === "PAUSED" && !published ? "DRAFT" : status;
    await prisma.aiEmployee.update({ where: { id }, data: { status: next } });
  };

  app.patch(`${base}/:id/status`, async (req) => {
    const { scope, id } = await scoped(req, admin);
    await setStatus(scope, id, setStatusSchema.parse(req.body).status);
    return loadDetail(scope, id);
  });

  /** A new employee from the latest version's settings, named "<name> (copy)". */
  const duplicate = async (scope: Scope, id: string) => {
    const config = configOf(await latestVersion(scope, id));
    return create(scope, { ...config, name: `${config.name.slice(0, 73)} (copy)` });
  };

  app.post(`${base}/:id/duplicate`, async (req, reply) => {
    const { scope, id } = await scoped(req, admin);
    return reply.code(201).send(await duplicate(scope, id));
  });

  return { create, saveVersion, publish, latestVersion, setStatus, duplicate };
}
export type EmployeeActions = ReturnType<typeof employeeRoutes>;

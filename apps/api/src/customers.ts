import { prisma, type Prisma } from "@workforce/database";
import { toCsv } from "./csv.ts";
import { factWrites, PROFILE_KEYS, validFact } from "@workforce/memory";
import {
  customerCountsQuery,
  listCustomersQuery,
  updateMemorySchema,
  type CustomerDetail,
  type CustomerCounts,
  type CustomerExport,
  type CustomerFilter,
  type CustomerMemoryItem,
  type CustomerPage,
  type CustomerSummary,
  type MemoryCategory,
} from "@workforce/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate, type Member } from "./auth.ts";
import { keysetQuery, pagingContext } from "./cursor.ts";
import { within } from "./employees.ts";

const customerParams = z.object({ workspaceId: z.string().min(1), customerId: z.string().min(1) });
const memoryParams = customerParams.extend({ memoryId: z.string().min(1) });

const toSummary = (c: Prisma.CustomerGetPayload<{ include: { profile: true } }>): CustomerSummary => ({
  id: c.id,
  externalId: c.externalId,
  name: c.profile?.name ?? null,
  email: c.profile?.email ?? null,
  phone: c.profile?.phone ?? null,
  company: c.profile?.company ?? null,
  lastSeenAt: c.lastSeenAt.toISOString(),
});

type MemoryRow = Prisma.CustomerMemoryGetPayload<object>;
const toMemory = (m: MemoryRow): CustomerMemoryItem => ({
  id: m.id,
  category: m.category as MemoryCategory,
  key: m.key,
  value: m.value,
  confidence: m.confidence,
  conversationId: m.conversationId,
  updatedAt: m.updatedAt.toISOString(),
});

const isProfileKey = (m: { category: string; key: string }): m is { category: string; key: (typeof PROFILE_KEYS)[number] } =>
  m.category === "identity" && (PROFILE_KEYS as readonly string[]).includes(m.key);

/** Audit row for a change to a customer's memory. Details name keys, never values, so a delete leaves nothing behind. */
const audit = (scope: { organizationId: string; workspaceId: string; userId: string }, customerId: string, action: string, detail: Prisma.InputJsonObject = {}) =>
  prisma.customerAuditLog.create({
    data: { organizationId: scope.organizationId, workspaceId: scope.workspaceId, customerId, action, actorId: scope.userId, detail },
  });

/**
 * Customers are created by conversations and their memory by the agent runtime. Members read;
 * admins correct, delete, clear and export memory, and every one of those is audited.
 */
export function customerRoutes(app: FastifyInstance, authenticate: Authenticate) {
  const { member, admin, inWorkspace } = guards(authenticate);

  const findMemory = async (scope: Member & { workspaceId: string }, customerId: string, memoryId: string) => {
    const memory = await prisma.customerMemory.findFirst({ where: { id: memoryId, customer: { id: customerId, ...within(scope) } } });
    if (!memory) throw httpError(404, "Memory not found");
    return memory;
  };

  /** The search's match, shared by the list and the counts so the tiles always agree with the rows. */
  const searchOf = (scope: Member & { workspaceId: string }, q: string | undefined): Prisma.CustomerWhereInput => {
    const like = { contains: q, mode: "insensitive" as const };
    return {
      ...within(scope),
      ...(q && { OR: [{ externalId: like }, { profile: { OR: [{ name: like }, { email: like }, { phone: like }, { company: like }] } }] }),
    };
  };
  const weekAgo = () => new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  // One page of customers, newest seen first. No counting here: the tiles come from /customers/counts, once per search.
  app.get("/workspaces/:workspaceId/customers", async (req): Promise<CustomerPage> => {
    const { workspaceId } = customerParams.pick({ workspaceId: true }).parse(req.params);
    const { q, filter, ...paging } = listCustomersQuery.parse(req.query);
    const scope = await inWorkspace(member(req), workspaceId);
    // A cursor only continues the list it came from: same workspace, search and filter.
    const context = pagingContext(scope.workspaceId, q, filter);
    const k = keysetQuery(paging, context, "date", "lastSeenAt");
    const has = (field: "email" | "phone"): Prisma.CustomerWhereInput => ({ profile: { [field]: { not: null } } });
    const filters: Record<CustomerFilter, Prisma.CustomerWhereInput> = {
      all: {},
      week: { lastSeenAt: { gte: weekAgo() } },
      email: has("email"),
      phone: has("phone"),
    };
    const rows = await prisma.customer.findMany({
      where: { AND: [searchOf(scope, q), filters[filter], k.where] },
      include: { profile: true },
      orderBy: [{ lastSeenAt: k.order }, { id: k.order }],
      take: k.take,
    });
    const { page, nextCursor, prevCursor } = k.page(rows, (r) => r.lastSeenAt);
    return { data: page.map(toSummary), nextCursor, prevCursor };
  });

  // The tiles and filter counts for a search: every number in one pass over the search's customers.
  app.get("/workspaces/:workspaceId/customers/counts", async (req): Promise<CustomerCounts> => {
    const { workspaceId } = customerParams.pick({ workspaceId: true }).parse(req.params);
    const { q } = customerCountsQuery.parse(req.query);
    const scope = await inWorkspace(member(req), workspaceId);
    // Same match as searchOf (Prisma's insensitive contains, wildcards escaped).
    const term = q ? `%${q.replace(/[\\%_]/g, "\\$&")}%` : null;
    const [counts] = await prisma.$queryRaw<CustomerCounts[]>`
      SELECT count(*)::int AS total,
             (count(*) FILTER (WHERE c."lastSeenAt" >= ${weekAgo()}))::int AS "seenThisWeek",
             count(p.email)::int AS "withEmail",
             count(p.phone)::int AS "withPhone",
             (count(*) FILTER (WHERE p.email IS NOT NULL OR p.phone IS NOT NULL))::int AS reachable,
             count(p.company)::int AS "withCompany"
      FROM "Customer" c LEFT JOIN "CustomerProfile" p ON p."customerId" = c.id
      WHERE c."organizationId" = ${scope.organizationId} AND c."workspaceId" = ${scope.workspaceId}
        AND (${term}::text IS NULL OR c."externalId" ILIKE ${term} OR p.name ILIKE ${term}
             OR p.email ILIKE ${term} OR p.phone ILIKE ${term} OR p.company ILIKE ${term})`;
    return counts!;
  });

  // Customers an employee captured as leads, one row each. Cells that start like a formula are prefixed with ' so a spreadsheet shows them as text.
  // shortcut: newest 5000 leads, no paging; stream or page when a workspace passes that
  app.get("/workspaces/:workspaceId/customers/leads.csv", async (req, reply) => {
    const { workspaceId } = customerParams.pick({ workspaceId: true }).parse(req.params);
    const { from, to } = z.object({
      from: z.coerce.date().optional(),
      // A date-only `to` means the end of that day (UTC), inclusive.
      to: z.string().optional().transform((v) => (v === undefined ? v : new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T23:59:59.999Z` : v))).pipe(z.date().optional()),
    }).parse(req.query);
    const scope = await inWorkspace(admin(req), workspaceId);
    const customers = await prisma.customer.findMany({
      where: { ...within(scope), memories: { some: { key: "lead_captured_at", updatedAt: { gte: from, lte: to } } } },
      include: { profile: true, memories: { where: { category: "lead" } } },
      orderBy: { lastSeenAt: "desc" },
      take: 5000,
    });
    const conversationIds = customers.flatMap((c) => c.memories.find((m) => m.key === "lead_captured_at")?.conversationId ?? []);
    const conversations = await prisma.conversation.findMany({ where: { id: { in: conversationIds }, ...within(scope) }, select: { id: true, employee: { select: { versions: { orderBy: { number: "desc" }, take: 1, select: { name: true } } } } } });
    const employeeOf = new Map(conversations.map((c) => [c.id, c.employee.versions[0]?.name]));
    const extra = [...new Set(customers.flatMap((c) => c.memories.map((m) => m.key)))].filter((k) => !["lead_captured_at", "name", "phone", "email", "captured_at", "employee"].includes(k)).sort();
    const rows = customers.map((c) => {
      const mem = new Map(c.memories.map((m) => [m.key, m]));
      const at = mem.get("lead_captured_at");
      return [c.profile?.name, c.profile?.phone, c.profile?.email, ...extra.map((k) => mem.get(k)?.value), at?.value, at?.conversationId && employeeOf.get(at.conversationId)];
    });
    void reply.header("content-type", "text/csv; charset=utf-8");
    return toCsv([["name", "phone", "email", ...extra, "captured_at", "employee"], ...rows]);
  });

  app.get("/workspaces/:workspaceId/customers/:customerId", async (req): Promise<CustomerDetail> => {
    const { workspaceId, customerId } = customerParams.parse(req.params);
    const scope = await inWorkspace(member(req), workspaceId);
    const customer = await prisma.customer.findFirst({
      where: { id: customerId, ...within(scope) },
      include: {
        profile: true,
        memories: { orderBy: { updatedAt: "desc" } },
        conversations: { orderBy: { updatedAt: "desc" }, take: 50, include: { conversation: true } },
      },
    });
    if (!customer) throw httpError(404, "Customer not found");
    return {
      ...toSummary(customer),
      memories: customer.memories.map(toMemory),
      conversations: customer.conversations.map((c) => ({
        id: c.conversationId,
        employeeId: c.conversation.employeeId,
        channel: c.conversation.channel,
        status: c.conversation.status,
        title: c.conversation.title,
        summary: c.summary,
        updatedAt: c.updatedAt.toISOString(),
      })),
    };
  });

  // A person's correction: same validation as extraction, profile kept in step, confidence 1.
  app.patch("/workspaces/:workspaceId/customers/:customerId/memories/:memoryId", async (req): Promise<CustomerMemoryItem> => {
    const { workspaceId, customerId, memoryId } = memoryParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const memory = await findMemory(scope, customerId, memoryId);
    const { value } = updateMemorySchema.parse(req.body);
    const fact = validFact({ category: memory.category, key: memory.key, value, confidence: 1 });
    if (!fact) throw httpError(400, "That value cannot be stored in memory (card numbers and secrets are refused)");
    await prisma.$transaction([
      ...factWrites(memory.customerId, [fact], memory.conversationId),
      audit(scope, memory.customerId, "memory_edit", { memoryId, key: memory.key }),
    ]);
    return toMemory(await prisma.customerMemory.findUniqueOrThrow({ where: { id: memoryId } }));
  });

  app.delete("/workspaces/:workspaceId/customers/:customerId/memories/:memoryId", async (req, reply) => {
    const { workspaceId, customerId, memoryId } = memoryParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const memory = await findMemory(scope, customerId, memoryId);
    await prisma.$transaction([
      prisma.customerMemory.delete({ where: { id: memory.id } }),
      ...(isProfileKey(memory) ? [prisma.customerProfile.updateMany({ where: { customerId: memory.customerId }, data: { [memory.key]: null } })] : []),
      audit(scope, memory.customerId, "memory_delete", { memoryId, key: memory.key }),
    ]);
    return reply.code(204).send();
  });

  // Forgets everything recalled into prompts: facts, the profile built from them, and conversation summaries.
  // Conversations and their messages stay.
  app.delete("/workspaces/:workspaceId/customers/:customerId/memories", async (req, reply) => {
    const { workspaceId, customerId } = customerParams.parse(req.params);
    await clearMemories(await inWorkspace(admin(req), workspaceId), customerId);
    return reply.code(204).send();
  });

  app.get("/workspaces/:workspaceId/customers/:customerId/export", async (req, reply): Promise<CustomerExport> => {
    const { workspaceId, customerId } = customerParams.parse(req.params);
    const data = await exportCustomer(await inWorkspace(admin(req), workspaceId), customerId);
    void reply.header("content-disposition", `attachment; filename="customer-${data.customer.id}.json"`);
    return data;
  });
}

type Actor = { organizationId: string; workspaceId: string; userId: string };

/** The customer in the actor's workspace, or a 404 (another organization's customer included). */
async function customerIn(scope: Actor, customerId: string) {
  const customer = await prisma.customer.findFirst({ where: { id: customerId, ...within(scope) }, select: { id: true } });
  if (!customer) throw httpError(404, "Customer not found");
  return customer.id;
}

/**
 * Forgets everything recalled into prompts: facts, the profile built from them, and conversation summaries.
 * Conversations and their messages stay. Audited.
 */
export async function clearMemories(scope: Actor, customerId: string) {
  const id = await customerIn(scope, customerId);
  const [memories, , summaries] = await prisma.$transaction([
    prisma.customerMemory.deleteMany({ where: { customerId: id } }),
    prisma.customerProfile.updateMany({ where: { customerId: id }, data: { name: null, email: null, phone: null, company: null } }),
    prisma.customerConversation.updateMany({ where: { customerId: id, summary: { not: "" } }, data: { summary: "" } }),
  ]);
  await audit(scope, id, "memory_clear", { memories: memories.count, summaries: summaries.count });
  return { memories: memories.count, summaries: summaries.count };
}

/** Everything held about a customer (a data request), audited as an export. */
export async function exportCustomer(scope: Actor, customerId: string): Promise<CustomerExport> {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, ...within(scope) },
    include: {
      profile: true,
      memories: { orderBy: { updatedAt: "desc" } },
      conversations: { orderBy: { updatedAt: "desc" }, include: { conversation: true } },
    },
  });
  if (!customer) throw httpError(404, "Customer not found");
  await audit(scope, customer.id, "export");
  return {
    exportedAt: new Date().toISOString(),
    customer: { ...toSummary(customer), createdAt: customer.createdAt.toISOString() },
    memories: customer.memories.map((m) => ({ ...toMemory(m), createdAt: m.createdAt.toISOString() })),
    conversations: customer.conversations.map((c) => ({
      id: c.conversationId,
      employeeId: c.conversation.employeeId,
      channel: c.conversation.channel,
      title: c.conversation.title,
      summary: c.summary,
      createdAt: c.conversation.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    })),
  };
}

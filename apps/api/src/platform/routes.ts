// Phase 19: platform administration. Every organization with its plan, usage, limits and health; suspend and reinstate; custom
// limits; delete (through Clerk); usage across organizations; platform health; the audit log. These are the only routes allowed
// to query across organizations, and every one requires a platform admin session (auth.ts, never Clerk). They return counts,
// metadata, provider connection names and hints, and Clerk members; never messages, customer memory or profiles, document
// contents, transcripts or decrypted secrets.
// Deleting goes through Clerk: the platform deletes the organization there, and Clerk's webhook deletes the rows here (so deleting
// in Clerk's own dashboard works the same way).
import { createClerkClient } from "@clerk/fastify";
import { svixVerify } from "@workforce/channels";
import { Prisma, prisma } from "@workforce/database";
import {
  deleteOrganizationSchema,
  limitOverridesSchema,
  PLANS,
  PLATFORM_AUDIT_CATEGORIES,
  platformListQuery,
  platformUsageQuery,
  suspendSchema,
  type LimitOverrides,
  type OrganizationHealth,
  type PlanId,
  type PlatformAuditCategory,
  type PlatformAuditEntry,
  type PlatformAuditPage,
  type PlatformHealth,
  type PlatformOrganization,
  type PlatformOrganizationDetail,
  type PlatformOrganizationPage,
  type PlatformOrganizationSummary,
  type PlatformUsage,
  type PlatformUsageRow,
} from "@workforce/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { httpError, type Authenticate } from "../auth.ts";
import type { BillingService } from "../billing/service.ts";
import { cursorQuery, decodeCursor, keysetAfter, keysetPage, pagingContext } from "../cursor.ts";
import { SUSPENDED_MESSAGE, suspended } from "../suspension.ts";
import { platformAdmin, platformAudit, type PlatformActor } from "./auth.ts";

/** What the platform asks Clerk: deleting an organization, and its members. */
export type ClerkAdmin = {
  deleteOrganization: (organizationId: string) => Promise<void>;
  members: (organizationId: string) => Promise<{ name: string | null; email: string | null; role: string }[]>;
};

export function clerkAdminFromEnv(): ClerkAdmin | null {
  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!secretKey) return null;
  const clerk = createClerkClient({ secretKey });
  return {
    async deleteOrganization(id) {
      // Already gone in Clerk is fine: its webhook (or a retry) removes the rows.
      await clerk.organizations.deleteOrganization(id).catch((err: { status?: number }) => {
        if (err?.status !== 404) throw err;
      });
    },
    async members(organizationId) {
      // shortcut: the first 100 members only; page with offset if an organization ever has more.
      const { data } = await clerk.organizations.getOrganizationMembershipList({ organizationId, limit: 100 });
      return data.map((m) => ({
        name: [m.publicUserData?.firstName, m.publicUserData?.lastName].filter(Boolean).join(" ") || null,
        email: m.publicUserData?.identifier ?? null,
        role: m.role,
      }));
    },
  };
}

const PAYING = ["active", "trialing", "past_due"];
const DAY_MS = 86_400_000;
const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const idParams = z.object({ id: z.string().min(1).max(200) });

/** The calendar month in UTC: the billing period of an organization without a subscription. */
const monthOf = (now = new Date()) => ({
  start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
  end: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
});

/** Organizations on a plan: the plan's name with a paying status, or Free for everything else. */
const planWhere = (plan: PlanId): Prisma.OrganizationWhereInput =>
  plan === "free"
    ? { OR: [{ billingAccount: { is: null } }, { billingAccount: { is: { status: { notIn: PAYING } } } }, { billingAccount: { is: { plan: { notIn: Object.keys(PLANS).filter((p) => p !== "free") } } } }] }
    : { billingAccount: { is: { plan, status: { in: PAYING } } } };

export function platformRoutes(
  app: FastifyInstance,
  authenticate: Authenticate,
  deps: { clerk: ClerkAdmin | null; clerkWebhookSecret: string | null; billing: BillingService; jobBackend: () => string },
) {
  const { clerk, billing } = deps;

  // A suspended organization's members can sign in and read; every write is refused (the guards' member() and admin() callers).
  app.addHook("preHandler", async (req) => {
    if (!WRITES.has(req.method) || req.url.startsWith("/platform/")) return;
    const { orgId } = authenticate(req);
    if (orgId && (await suspended(orgId))) throw httpError(403, SUSPENDED_MESSAGE);
  });

  const toAudit = async (rows: Prisma.PlatformAuditLogGetPayload<object>[]): Promise<PlatformAuditEntry[]> => {
    const admins = await prisma.platformAdmin.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.actorId))] } }, select: { id: true, email: true } });
    const emails = new Map(admins.map((a) => [a.id, a.email]));
    return rows.map((r) => {
      const detail = r.detail as Record<string, unknown> | null;
      return {
        id: r.id,
        actorId: r.actorId,
        actorEmail: emails.get(r.actorId) ?? null,
        action: r.action,
        ip: r.ip,
        organizationId: r.organizationId,
        organizationName: typeof detail?.organizationName === "string" ? detail.organizationName : null,
        detail,
        createdAt: r.createdAt.toISOString(),
      };
    });
  };

  // ---- organizations ----

  app.get("/platform/organizations/summary", async (req): Promise<PlatformOrganizationSummary> => {
    await platformAdmin(req);
    const plans = Object.keys(PLANS) as PlanId[];
    const [total, suspendedCount, newLast30Days, ...perPlan] = await Promise.all([
      prisma.organization.count(),
      prisma.organization.count({ where: { status: "SUSPENDED" } }),
      prisma.organization.count({ where: { createdAt: { gte: new Date(Date.now() - 30 * DAY_MS) } } }),
      ...plans.map((plan) => prisma.organization.count({ where: planWhere(plan) })),
    ]);
    return {
      total,
      active: total - suspendedCount,
      suspended: suspendedCount,
      byPlan: Object.fromEntries(plans.map((p, i) => [p, perPlan[i]!])) as Record<PlanId, number>,
      newLast30Days,
    };
  });

  app.get("/platform/organizations", async (req): Promise<PlatformOrganizationPage> => {
    await platformAdmin(req);
    const { q, status, plan, limit, cursor } = z.object({ ...platformListQuery.shape, ...cursorQuery }).parse(req.query);
    const context = pagingContext("platform-orgs", q, status, plan);
    const after = decodeCursor(cursor, context, "date");
    const rows = await prisma.organization.findMany({
      where: {
        AND: [
          q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { id: { contains: q } }] } : {},
          status ? { status: status === "suspended" ? "SUSPENDED" : "ACTIVE" } : {},
          plan ? planWhere(plan) : {},
          keysetAfter("createdAt", after),
        ],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      include: { billingAccount: true, _count: { select: { workspaces: true, employees: { where: { status: { not: "ARCHIVED" } } } } } },
    });
    const { page, nextCursor } = keysetPage(rows, limit, (r) => r.createdAt, context);
    const ids = page.map((r) => r.id);
    const [activity, recent, billed] = await Promise.all([
      prisma.conversation.groupBy({ by: ["organizationId"], where: { organizationId: { in: ids } }, _max: { updatedAt: true } }),
      prisma.conversation.groupBy({ by: ["organizationId"], where: { organizationId: { in: ids }, createdAt: { gte: new Date(Date.now() - 30 * DAY_MS) } }, _count: { _all: true } }),
      // Each organization's own billing period (subscription period, or the calendar month).
      Promise.all(
        page.map(async (r) => {
          const period = r.billingAccount ? billing.periodOf(r.billingAccount) : monthOf();
          const { _sum } = await prisma.usageEvent.aggregate({ where: { organizationId: r.id, occurredAt: { gte: period.start, lt: period.end } }, _sum: { amountUsd: true } });
          return _sum.amountUsd ?? 0;
        }),
      ),
    ]);
    const lastActivity = new Map(activity.map((a) => [a.organizationId, a._max.updatedAt]));
    const conversations = new Map(recent.map((a) => [a.organizationId, a._count._all]));
    return {
      data: page.map(
        (r, i): PlatformOrganization => ({
          id: r.id,
          name: r.name,
          createdAt: r.createdAt.toISOString(),
          status: r.status,
          suspended: r.status === "SUSPENDED",
          plan: r.billingAccount ? billing.planOf(r.billingAccount) : "free",
          billingStatus: r.billingAccount?.status ?? "active",
          employees: r._count.employees,
          workspaces: r._count.workspaces,
          conversations30d: conversations.get(r.id) ?? 0,
          billedUsd: billed[i]!,
          lastActivityAt: lastActivity.get(r.id)?.toISOString() ?? null,
        }),
      ),
      nextCursor,
    };
  });

  app.get("/platform/organizations/:id", async (req): Promise<PlatformOrganizationDetail> => {
    const actor = await platformAdmin(req);
    const { id: organizationId } = idParams.parse(req.params);
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      include: { _count: { select: { workspaces: true, employees: { where: { status: { not: "ARCHIVED" } } } } } },
    });
    if (!org) throw httpError(404, "Organization not found");
    const recent = { organizationId, createdAt: { gte: new Date(Date.now() - 7 * DAY_MS) } };
    const [usage, last, conversations30d, workspaces, counts, failures, connections, members] = await Promise.all([
      billing.limits(organizationId),
      prisma.conversation.findFirst({ where: { organizationId }, orderBy: { updatedAt: "desc" }, select: { updatedAt: true } }),
      prisma.conversation.count({ where: { organizationId, createdAt: { gte: new Date(Date.now() - 30 * DAY_MS) } } }),
      prisma.workspace.findMany({
        where: { organizationId },
        orderBy: { createdAt: "asc" },
        select: { id: true, name: true, _count: { select: { employees: { where: { status: { not: "ARCHIVED" } } }, conversations: true } } },
      }),
      Promise.all([
        prisma.conversation.count({ where: { organizationId } }),
        prisma.customer.count({ where: { organizationId } }),
        prisma.knowledgeDocument.count({ where: { organizationId } }),
        prisma.call.count({ where: { organizationId } }),
        prisma.workflow.count({ where: { organizationId, deletedAt: null } }),
        prisma.employeeChannel.count({ where: { organizationId } }),
        prisma.apiKey.count({ where: { organizationId, revokedAt: null } }),
        prisma.webhookEndpoint.count({ where: { organizationId } }),
        prisma.marketplaceListing.count({ where: { publisherOrgId: organizationId } }),
      ]),
      Promise.all([
        prisma.knowledgeDocument.count({ where: { ...recent, status: "FAILED" } }),
        prisma.toolExecution.count({ where: { ...recent, status: "FAILED" } }),
        prisma.workflowExecution.count({ where: { ...recent, status: "FAILED" } }),
        prisma.webhookDelivery.count({ where: { ...recent, status: "failed" } }),
        prisma.evaluation.count({ where: { ...recent, status: "FAILED" } }),
      ]),
      // Never encryptedCredentials: names, types and hints only.
      prisma.providerConnection.findMany({
        where: { organizationId },
        orderBy: [{ providerType: "asc" }, { displayName: "asc" }],
        select: { id: true, displayName: true, providerType: true, providerId: true, credentialHints: true, status: true, isDefault: true },
      }),
      clerk ? clerk.members(organizationId).catch((err: unknown) => (req.log.warn({ err, organizationId }, "Listing Clerk members failed"), null)) : null,
    ]);
    // The view is audited before the audit list is read, so it shows itself.
    await platformAudit(prisma, { actorId: actor.adminId, action: "viewed_detail", ip: req.ip, organizationId, detail: { organizationName: org.name } });
    const auditRows = await prisma.platformAuditLog.findMany({ where: { organizationId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50 });
    const { account: a, plan, period, custom } = usage;
    const [conversations, customers, knowledgeDocuments, calls, workflows, channels, apiKeys, webhookEndpoints, marketplaceListings] = counts;
    const [documents, toolCalls, workflowRuns, webhookDeliveries, evaluations] = failures;
    const lastActivityAt = last?.updatedAt ?? null;
    const health: OrganizationHealth =
      org.status === "SUSPENDED"
        ? "suspended"
        : failures.some((n) => n > 0)
          ? "issues"
          : !lastActivityAt || Date.now() - lastActivityAt.getTime() > 30 * DAY_MS
            ? "inactive"
            : "healthy";
    const { _sum } = await prisma.usageEvent.aggregate({ where: { organizationId, occurredAt: { gte: period.start, lt: period.end } }, _sum: { amountUsd: true } });
    return {
      id: org.id,
      name: org.name,
      createdAt: org.createdAt.toISOString(),
      status: org.status,
      suspended: org.status === "SUSPENDED",
      suspendedAt: org.suspendedAt?.toISOString() ?? null,
      suspendedReason: org.suspendedReason,
      suspendedBy: org.suspendedBy,
      plan,
      billingStatus: a.status,
      employees: org._count.employees,
      workspaces: org._count.workspaces,
      conversations30d,
      billedUsd: _sum.amountUsd ?? 0,
      lastActivityAt: lastActivityAt?.toISOString() ?? null,
      health,
      billing: {
        stripeCustomer: Boolean(a.stripeCustomerId),
        subscription: Boolean(a.stripeSubscriptionId),
        periodStart: period.start.toISOString(),
        periodEnd: period.end.toISOString(),
        cancelAtPeriodEnd: a.cancelAtPeriodEnd,
      },
      limitsEnforced: billing.enforced,
      limits: usage.limits.map((l) => ({ ...l, planLimit: PLANS[plan].limits[l.key], custom: custom[l.key] != null })),
      overrides: custom as LimitOverrides,
      workspaceList: workspaces.map((w) => ({ id: w.id, name: w.name, employees: w._count.employees, conversations: w._count.conversations })),
      counts: { conversations, customers, knowledgeDocuments, calls, workflows, channels, apiKeys, webhookEndpoints, marketplaceListings },
      failures: { documents, toolCalls, workflowRuns, webhookDeliveries, evaluations },
      members,
      providers: connections.map((c) => ({
        id: c.id,
        name: c.displayName,
        type: c.providerType,
        providerId: c.providerId,
        hints: c.credentialHints as Record<string, string>,
        status: c.status,
        isDefault: c.isDefault,
      })),
      audit: await toAudit(auditRows),
    };
  });

  /** Changes one organization in a transaction with its audit row; 404 when it does not exist. */
  const change = async (
    req: { ip: string },
    actor: PlatformActor,
    id: string,
    action: string,
    apply: (tx: Prisma.TransactionClient, org: { id: string; name: string; status: string }) => Promise<Record<string, unknown>>,
  ) => {
    await prisma.$transaction(async (tx) => {
      const org = await tx.organization.findUnique({ where: { id }, select: { id: true, name: true, status: true } });
      if (!org) throw httpError(404, "Organization not found");
      const detail = await apply(tx, org);
      await platformAudit(tx, { actorId: actor.adminId, action, ip: req.ip, organizationId: id, detail: { organizationName: org.name, ...detail } });
    });
    return { ok: true };
  };

  app.post("/platform/organizations/:id/suspend", async (req) => {
    const actor = await platformAdmin(req);
    const { id } = idParams.parse(req.params);
    const { reason } = suspendSchema.parse(req.body);
    return change(req, actor, id, "suspend", async (tx) => {
      const { count } = await tx.organization.updateMany({
        where: { id, status: "ACTIVE" },
        data: { status: "SUSPENDED", suspendedAt: new Date(), suspendedReason: reason, suspendedBy: actor.adminId },
      });
      if (!count) throw httpError(409, "This organization is already suspended");
      return { reason };
    });
  });

  app.post("/platform/organizations/:id/reinstate", async (req) => {
    const actor = await platformAdmin(req);
    const { id } = idParams.parse(req.params);
    return change(req, actor, id, "reinstate", async (tx) => {
      const { count } = await tx.organization.updateMany({
        where: { id, status: "SUSPENDED" },
        data: { status: "ACTIVE", suspendedAt: null, suspendedReason: null, suspendedBy: null },
      });
      if (!count) throw httpError(409, "This organization is not suspended");
      return {};
    });
  });

  app.put("/platform/organizations/:id/limits", async (req) => {
    const actor = await platformAdmin(req);
    const { id } = idParams.parse(req.params);
    const { overrides } = limitOverridesSchema.parse(req.body);
    return change(req, actor, id, "set_limits", async (tx) => {
      const before = ((await tx.organization.findUniqueOrThrow({ where: { id }, select: { limitOverrides: true } })).limitOverrides ?? {}) as LimitOverrides;
      // A key given replaces, null clears (the plan applies again), a key left out is unchanged.
      const after = Object.fromEntries(Object.entries({ ...before, ...overrides }).filter(([, v]) => v != null)) as LimitOverrides;
      await tx.organization.update({ where: { id }, data: { limitOverrides: Object.keys(after).length ? after : Prisma.DbNull } });
      return { before, after };
    });
  });

  // Deletes the organization in Clerk; Clerk's webhook then deletes the rows here (organization.deleted below).
  app.delete("/platform/organizations/:id", async (req, reply) => {
    const actor = await platformAdmin(req);
    const { id } = idParams.parse(req.params);
    const { confirmName } = deleteOrganizationSchema.parse(req.body ?? {});
    const org = await prisma.organization.findUnique({ where: { id }, include: { billingAccount: true } });
    if (!org) throw httpError(404, "Organization not found");
    if (confirmName.trim() !== org.name) throw httpError(400, "Type the organization's name to confirm");
    const a = org.billingAccount;
    // Deleting would drop the only link to a subscription Stripe keeps charging.
    if (a?.stripeSubscriptionId && PAYING.includes(a.status) && !a.cancelAtPeriodEnd)
      throw httpError(409, "This organization has an active subscription. Cancel it in Stripe first.");
    if (!clerk) throw httpError(503, "Clerk is not configured on this server");
    // Audited before the Clerk call, so a deletion is recorded even if this process dies after Clerk deleted it.
    await platformAudit(prisma, { actorId: actor.adminId, action: "delete_requested", ip: req.ip, organizationId: id, detail: { organizationName: org.name, plan: a ? billing.planOf(a) : "free" } });
    await clerk.deleteOrganization(id);
    return reply.code(202).send({ ok: true });
  });

  // ---- across organizations ----

  app.get("/platform/usage", async (req): Promise<PlatformUsage> => {
    await platformAdmin(req);
    const { from, to } = platformUsageQuery.parse(req.query);
    const [rows, perDay] = await Promise.all([
      prisma.usageEvent.groupBy({
        by: ["organizationId", "kind"],
        where: { occurredAt: { gte: from, lt: to } },
        _sum: { quantity: true, costUsd: true, amountUsd: true },
      }),
      // Timestamps are stored as UTC, so the day is the stored date.
      prisma.$queryRaw<{ date: string; billed: number | null; cost: number | null; conversations: number | null }[]>`
        SELECT to_char("occurredAt", 'YYYY-MM-DD') AS date, sum("amountUsd")::float8 AS billed, sum("costUsd")::float8 AS cost,
               sum(CASE WHEN kind = 'conversation' THEN quantity ELSE 0 END)::float8 AS conversations
        FROM "UsageEvent" WHERE "occurredAt" >= ${from} AND "occurredAt" < ${to}
        GROUP BY 1`,
    ]);
    const byOrg = new Map<string, PlatformUsageRow>();
    const empty = (organizationId: string): PlatformUsageRow => ({ organizationId, name: null, costUsd: 0, billedUsd: 0, conversations: 0, messages: 0, voiceMinutes: 0, toolCalls: 0 });
    const FIELD = { conversation: "conversations", message: "messages", voice_minutes: "voiceMinutes", tool_call: "toolCalls" } as const;
    for (const r of rows) {
      const row = byOrg.get(r.organizationId) ?? empty(r.organizationId);
      row.costUsd += r._sum.costUsd ?? 0;
      row.billedUsd += r._sum.amountUsd ?? 0;
      const field = FIELD[r.kind as keyof typeof FIELD];
      if (field) row[field] += r._sum.quantity ?? 0;
      byOrg.set(r.organizationId, row);
    }
    const names = await prisma.organization.findMany({ where: { id: { in: [...byOrg.keys()] } }, select: { id: true, name: true } });
    for (const n of names) byOrg.get(n.id)!.name = n.name;
    const organizations = [...byOrg.values()].sort((x, y) => y.billedUsd - x.billedUsd || y.costUsd - x.costUsd);
    const totals = { costUsd: 0, billedUsd: 0, conversations: 0, messages: 0, voiceMinutes: 0, toolCalls: 0 };
    for (const r of organizations) for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += r[k];
    const byDay = new Map(perDay.map((d) => [d.date, d]));
    const daily: PlatformUsage["daily"] = [];
    const last = Math.min(to.getTime() - 1, Date.now());
    for (let t = Date.parse(from.toISOString().slice(0, 10)); t <= last; t += 86_400_000) {
      const date = new Date(t).toISOString().slice(0, 10);
      const d = byDay.get(date);
      daily.push({ date, billedUsd: d?.billed ?? 0, costUsd: d?.cost ?? 0, conversations: d?.conversations ?? 0 });
    }
    return { from: from.toISOString(), to: to.toISOString(), totals, organizations, top: organizations.slice(0, 10), daily };
  });

  app.get("/platform/health", async (req): Promise<PlatformHealth> => {
    await platformAdmin(req);
    const now = new Date();
    const week = new Date(now.getTime() - 7 * DAY_MS);
    const [overdue, pending, failed, documents, attempts, failures] = await Promise.all([
      prisma.workflowExecution.findMany({
        // Queued runs a minute late, or running runs whose lock expired (the runner died mid-step).
        where: { OR: [{ status: "QUEUED", runAt: { lt: new Date(now.getTime() - 60_000) } }, { status: "RUNNING", lockedUntil: { lt: now } }] },
        orderBy: { runAt: "asc" },
        take: 50,
        select: { id: true, organizationId: true, status: true, runAt: true },
      }),
      prisma.webhookDelivery.count({ where: { status: "pending", createdAt: { gte: week } } }),
      prisma.webhookDelivery.count({ where: { status: "failed", createdAt: { gte: week } } }),
      prisma.knowledgeDocument.findMany({ where: { status: "FAILED", createdAt: { gte: week } }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, organizationId: true, createdAt: true } }),
      prisma.aiUsage.count({ where: { createdAt: { gte: new Date(now.getTime() - DAY_MS) } } }),
      prisma.aiUsage.count({ where: { createdAt: { gte: new Date(now.getTime() - DAY_MS) }, success: false } }),
    ]);
    return {
      overdueWorkflowRuns: overdue.map((r) => ({ id: r.id, organizationId: r.organizationId, status: r.status, runAt: r.runAt?.toISOString() ?? null })),
      webhookDeliveries: { pending, failed },
      failedDocuments: documents.map((d) => ({ id: d.id, organizationId: d.organizationId, createdAt: d.createdAt.toISOString() })),
      providers: { attempts, failures, failureRate: attempts ? failures / attempts : 0 },
      jobBackend: deps.jobBackend(),
    };
  });

  app.get("/platform/audit", async (req): Promise<PlatformAuditPage> => {
    await platformAdmin(req);
    const { organizationId, category, limit, cursor } = z
      .object({ organizationId: z.string().max(200).optional(), category: z.enum(Object.keys(PLATFORM_AUDIT_CATEGORIES) as [PlatformAuditCategory, ...PlatformAuditCategory[]]).optional(), ...cursorQuery })
      .parse(req.query);
    const context = pagingContext("platform-audit", organizationId, category);
    const after = decodeCursor(cursor, context, "date");
    const rows = await prisma.platformAuditLog.findMany({
      where: { ...(organizationId && { organizationId }), ...(category && { action: { in: [...PLATFORM_AUDIT_CATEGORIES[category]] } }), ...keysetAfter("createdAt", after) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    });
    const { page, nextCursor } = keysetPage(rows, limit, (r) => r.createdAt, context);
    return { data: await toAudit(page), nextCursor };
  });

  // Clerk's webhook (Svix-signed, 5-minute tolerance): organization names, and the one place an organization's rows are deleted,
  // whichever side started the deletion. Unknown events are ignored; every event is idempotent.
  void app.register(async (hooks) => {
    hooks.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => done(null, body));
    hooks.post("/webhooks/clerk", async (req) => {
      if (!deps.clerkWebhookSecret) throw httpError(503, "CLERK_WEBHOOK_SIGNING_SECRET is not set");
      const raw = typeof req.body === "string" ? req.body : "";
      if (!svixVerify(deps.clerkWebhookSecret, req.headers, raw)) throw httpError(400, "Invalid signature");
      const event = z.object({ type: z.string(), data: z.object({ id: z.string().optional(), name: z.string().optional() }).loose() }).parse(JSON.parse(raw));
      const { id, name } = event.data;
      if (!id) return { ok: true };
      if (event.type === "organization.deleted") {
        // Every tenant table cascades from Organization. A retried event finds nothing.
        await prisma.$transaction(async (tx) => {
          const org = await tx.organization.findUnique({ where: { id }, select: { name: true } });
          if (!org) return;
          await tx.organization.delete({ where: { id } });
          await platformAudit(tx, { actorId: "clerk-webhook", action: "deleted", organizationId: id, detail: { organizationName: org.name } });
        });
      } else if (event.type === "organization.created" && name) {
        // Same insert as the first signed-in request (workspaces.ts), which then adds the default workspace.
        await prisma.organization.createMany({ data: [{ id, name }], skipDuplicates: true });
      } else if (event.type === "organization.updated" && name) {
        await prisma.organization.updateMany({ where: { id }, data: { name } });
      }
      return { ok: true };
    });
  });
}

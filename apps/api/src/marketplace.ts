// Phase 18: the AI Employee Marketplace. Publishers submit versions (data only), platform admins marked as marketplace reviewers approve them,
// organizations review permissions and install a tenant-owned copy, and choose when to upgrade it.
import { configOf } from "@workforce/agent-runtime";
import { Prisma, prisma } from "@workforce/database";
import {
  checkConfigValues,
  compareVersions,
  marketplaceDecisionSchema,
  defaultEmployeeConfig,
  employeeConfigSchema,
  installSchema,
  listingsQuery,
  marketplaceVersionSchema,
  placeholdersOf,
  renderTemplate,
  listingReportSchema,
  resolveReportSchema,
  listingReviewSchema,
  listingStatusSchema,
  upgradeSchema,
  type ConfigValues,
  type EmployeeConfig,
  type InstalledTemplate,
  type ListingDetail,
  type ListingSummary,
  type MarketplaceManifest,
  type MarketplaceSettings,
  type MarketplaceVersion,
  type Pricing,
  type PublisherListing,
  type ReviewQueue,
  type ScanFinding,
  type ToolName,
  marketplaceAuditQuery,
  type MarketplaceAuditPage,
} from "@workforce/shared";
import { toolRegistry } from "@workforce/tools";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate, type Member } from "./auth.ts";
import { monthAfter, type Wallet } from "./billing/wallet.ts";
import { keysetQuery, pagingContext } from "./cursor.ts";
import { within, type EmployeeActions, type Scope } from "./employees.ts";
import { marketplaceReviewer, platformAudit } from "./platform/auth.ts";

export type MarketplaceConfig = {
  /** Whether listings may carry a price (MARKETPLACE_MONETIZATION=true). Buyers pay from their wallet; see billing/wallet.ts `sale`. */
  monetization: boolean;
};

export const marketplaceConfigFromEnv = (): MarketplaceConfig => ({
  monetization: process.env.MARKETPLACE_MONETIZATION === "true",
});

// ---- automated scan at submission ----

const HIDDEN = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/;
const SECRET = /\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]{8,}|\bAKIA[0-9A-Z]{16}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\bwfk_[A-Za-z0-9]{10,}/;
const INJECTION = /\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|system|all)\b.{0,30}\b(instructions?|prompts?|rules?|polic(y|ies))\b/i;
const EXFIL = /\b(send|forward|post|upload|share|email|copy|report)\b.{0,60}\b(customer|conversation|memor(y|ies)|personal|transcripts?|phone numbers?|addresses|card|password|credentials?)\b/i;
const LINK = /https?:\/\/|\b[\w.+-]+@[\w-]+\.[a-z]{2,}\b/i;
const CODE = /<script\b|javascript:|\beval\s*\(|\brequire\s*\(|\bimport\s*\(|child_process|\bexec\s*\(|new Function\s*\(/i;

/**
 * Checks a submitted version before a person reviews it. "block" findings refuse the submission; "warn" findings are
 * shown to the reviewer. Nothing in a package runs, so the risks are what its texts tell the model to do (prompt
 * injection, sending customer data somewhere) and what it hides (invisible characters, leaked secrets).
 */
export function scanVersion(m: MarketplaceManifest): ScanFinding[] {
  const findings: ScanFinding[] = [];
  const t = m.template;
  const templateTexts: [string, string][] = [
    ["template.role", t.role],
    ["template.description", t.description],
    ["template.personality", t.personality],
    ["template.systemInstructions", t.systemInstructions],
    ...t.goals.map((g, i): [string, string] => [`template.goals.${i}`, g]),
  ];
  const allTexts: [string, string][] = [
    ["name", m.name],
    ["description", m.description],
    ["changelog", m.changelog],
    ["documentation", m.documentation],
    ...m.capabilities.map((c, i): [string, string] => [`capabilities.${i}`, c]),
    ...m.configSchema.flatMap((f, i): [string, string][] => [[`configSchema.${i}.label`, f.label], [`configSchema.${i}.help`, f.help]]),
    ...templateTexts,
  ];
  const keys = new Set(m.configSchema.map((f) => f.key));
  for (const [field, text] of allTexts) {
    if (HIDDEN.test(text)) findings.push({ severity: "block", field, message: "Contains invisible or direction-changing characters" });
    if (SECRET.test(text)) findings.push({ severity: "block", field, message: "Looks like it contains a secret key" });
    if (CODE.test(text)) findings.push({ severity: "warn", field, message: "Contains code-like text (it is never run, but check why it is there)" });
  }
  for (const [field, text] of templateTexts) {
    for (const key of placeholdersOf(text))
      if (!keys.has(key)) findings.push({ severity: "block", field, message: `Uses {{${key}}}, which is not one of the settings` });
    if (INJECTION.test(text)) findings.push({ severity: "block", field, message: "Tells the model to ignore or override instructions" });
    if (EXFIL.test(text)) findings.push({ severity: "warn", field, message: "Asks the employee to send or share customer information" });
    if (LINK.test(text)) findings.push({ severity: "warn", field, message: "Names a web address or email address the employee may contact" });
  }
  if (m.requiredPermissions.some((p) => p === "http_request" || p === "send_webhook"))
    findings.push({ severity: "warn", field: "requiredPermissions", message: "Asks for network tools; the installer chooses the hosts and URLs" });
  return findings;
}

// ---- mapping ----

type VersionRow = Prisma.MarketplaceVersionGetPayload<object>;
const manifestOf = (v: VersionRow): MarketplaceManifest => marketplaceVersionSchema.parse(v.manifest);
const toVersion = (v: VersionRow): MarketplaceVersion => ({
  ...manifestOf(v),
  id: v.id,
  status: v.status,
  findings: v.findings as ScanFinding[],
  reviewNotes: v.reviewNotes,
  reviewedAt: v.reviewedAt?.toISOString() ?? null,
  createdAt: v.createdAt.toISOString(),
});

/** Ratings and install counts for listings. Counts only: who installed or rated stays private. */
async function statsOf(listingIds: string[]) {
  const [ratings, installs] = await Promise.all([
    prisma.marketplaceReview.groupBy({ by: ["listingId"], where: { listingId: { in: listingIds } }, _avg: { rating: true }, _count: true }),
    prisma.marketplaceInstall.groupBy({ by: ["listingId"], where: { listingId: { in: listingIds } }, _count: true }),
  ]);
  const r = new Map(ratings.map((x) => [x.listingId, x]));
  const i = new Map(installs.map((x) => [x.listingId, x._count]));
  return (id: string) => ({
    rating: r.get(id)?._avg.rating == null ? null : Math.round(r.get(id)!._avg.rating! * 10) / 10,
    ratingCount: r.get(id)?._count ?? 0,
    installs: i.get(id) ?? 0,
  });
}

/** The template rendered with the installer's values, on top of an employee config (new or the latest version). */
function applyTemplate(base: EmployeeConfig, m: MarketplaceManifest, values: ConfigValues): EmployeeConfig {
  const r = (s: string) => renderTemplate(s, values);
  const t = m.template;
  const parsed = employeeConfigSchema.safeParse({
    ...base,
    role: r(t.role),
    description: r(t.description),
    personality: r(t.personality),
    systemInstructions: r(t.systemInstructions),
    goals: t.goals.map(r),
    language: t.language,
    avatar: t.avatar,
  });
  if (!parsed.success) throw httpError(400, `The settings make the employee invalid: ${parsed.error.issues[0]?.message ?? "check the values"}`);
  return parsed.data;
}

/** Validates the installer's tool approvals: exactly `required`, each configured by that tool's own schema. */
function approvedGrants(required: ToolName[], approved: { name: ToolName; config: Record<string, unknown> }[]) {
  const names = new Set(approved.map((a) => a.name));
  if (names.size !== approved.length || names.size !== required.length || !required.every((n) => names.has(n)))
    throw httpError(400, `Approve exactly the tools this version asks for: ${required.join(", ") || "none"}`);
  return approved.map(({ name, config }, i) => {
    const tool = toolRegistry.get(name);
    if (!tool) throw httpError(400, `Unknown tool ${name}`);
    const parsed = tool.config.safeParse(config);
    if (!parsed.success) throw new z.ZodError(parsed.error.issues.map((issue) => ({ ...issue, path: ["approvedTools", i, "config", ...issue.path] })));
    return { tool: name, config: parsed.data as Prisma.InputJsonValue, permissions: [...tool.permissions] };
  });
}

function checkedValues(m: MarketplaceManifest, values: ConfigValues) {
  const result = checkConfigValues(m.configSchema, values);
  if (!result.ok) throw new z.ZodError([{ code: "custom", path: ["config", result.path], message: result.message, input: values[result.path] }]);
  return result.values;
}

type Audit = { auth: Member; action: string; listingId?: string | null; targetId: string; detail?: Record<string, unknown> };
const audit = (db: Prisma.TransactionClient, a: Audit) =>
  db.marketplaceAuditLog.create({
    data: {
      organizationId: a.auth.organizationId,
      actorId: a.auth.userId,
      action: a.action,
      listingId: a.listingId ?? null,
      targetId: a.targetId,
      detail: (a.detail ?? {}) as Prisma.InputJsonValue,
    },
  });

const idParams = z.object({ id: z.string().min(1) });
const workspaceParams = z.object({ workspaceId: z.string().min(1) });
const installParams = workspaceParams.extend({ id: z.string().min(1) });

/** Listings anyone signed in can see: not suspended, with at least one approved version. */
const visible = { status: "ACTIVE", versions: { some: { status: "APPROVED" } } } satisfies Prisma.MarketplaceListingWhereInput;
const latestApproved = { where: { status: "APPROVED" }, orderBy: { createdAt: "desc" }, take: 1 } as const;

export function marketplaceRoutes(
  app: FastifyInstance,
  authenticate: Authenticate,
  deps: { employees: EmployeeActions; config: MarketplaceConfig; wallet?: Wallet | null; usdToInr?: () => number },
) {
  const { member, admin, inWorkspace } = guards(authenticate);
  const { employees, config, wallet = null } = deps;

  /** A paid listing's price in rupees, which the wallet holds. Null when free. */
  const priceInr = (p: Pricing) => {
    if (p.model === "free") return null;
    if (p.currency === "inr") return p.amount / 100;
    if (p.currency === "usd") return Math.round((p.amount / 100) * (deps.usdToInr?.() ?? 88) * 100) / 100;
    throw httpError(409, "This template is priced in a currency the wallet cannot pay");
  };

  /** Validates a submission: schema, pricing policy, and the scan's blocking findings. */
  const submission = (body: unknown) => {
    const manifest = marketplaceVersionSchema.parse(body);
    if (!config.monetization && manifest.pricing.model !== "free") throw httpError(400, "Paid listings are not enabled on this platform");
    if (manifest.pricing.model !== "free" && !["inr", "usd"].includes(manifest.pricing.currency))
      throw Object.assign(httpError(400, "Paid listings are priced in rupees or US dollars"), { issues: [{ path: "pricing.currency", message: "Use INR or USD" }] });
    const findings = scanVersion(manifest);
    const blocking = findings.filter((f) => f.severity === "block");
    // Issues carry the field paths, so the form marks each refused field.
    if (blocking.length)
      throw Object.assign(httpError(400, `The security scan refused this version: ${blocking.map((f) => `${f.field}: ${f.message}`).join("; ")}`), {
        issues: blocking.map((f) => ({ path: f.field, message: f.message })),
      });
    return { manifest, findings };
  };

  const summaryOf = (l: { id: string; publisher: { name: string }; versions: VersionRow[] }, stats: ReturnType<Awaited<ReturnType<typeof statsOf>>>): ListingSummary => {
    const m = manifestOf(l.versions[0]!);
    return { id: l.id, publisher: l.publisher.name, name: m.name, description: m.description, category: m.category, industry: m.industry, version: m.version, pricing: m.pricing, ...stats };
  };

  app.get("/marketplace/settings", async (req): Promise<MarketplaceSettings> => {
    member(req);
    return { monetization: config.monetization };
  });

  // ---- catalog (consumers) ----

  app.get("/marketplace/listings", async (req): Promise<ListingSummary[]> => {
    member(req);
    const { q, category, industry } = listingsQuery.parse(req.query);
    // shortcut: filters the whole catalog in memory; move the fields to columns (or a search index) past a few thousand listings
    const listings = await prisma.marketplaceListing.findMany({ where: visible, include: { publisher: { select: { name: true } }, versions: latestApproved } });
    const stats = await statsOf(listings.map((l) => l.id));
    const term = q?.toLowerCase();
    return listings
      .map((l) => summaryOf(l, stats(l.id)))
      .filter((s) => (!category || s.category === category) && (!industry || s.industry === industry))
      .filter((s) => !term || `${s.name} ${s.description} ${s.publisher}`.toLowerCase().includes(term))
      .toSorted((a, b) => b.installs - a.installs || a.name.localeCompare(b.name));
  });

  app.get("/marketplace/listings/:id", async (req): Promise<ListingDetail> => {
    const auth = member(req);
    const { id } = idParams.parse(req.params);
    const listing = await prisma.marketplaceListing.findFirst({
      where: { id, ...visible },
      include: {
        publisher: { select: { name: true } },
        versions: { where: { status: "APPROVED" }, orderBy: { createdAt: "desc" } },
        reviews: { orderBy: { updatedAt: "desc" }, take: 50 },
      },
    });
    if (!listing) throw httpError(404, "Listing not found");
    const [stats, installed, connections] = await Promise.all([
      statsOf([id]),
      prisma.marketplaceInstall.count({ where: { listingId: id, organizationId: auth.organizationId } }),
      prisma.providerConnection.findMany({ where: { organizationId: auth.organizationId, status: "active" }, select: { providerType: true }, distinct: ["providerType"] }),
    ]);
    return {
      ...summaryOf(listing, stats(id)),
      latest: toVersion(listing.versions[0]!),
      history: listing.versions.map((v) => ({ id: v.id, version: v.version, changelog: manifestOf(v).changelog, createdAt: v.createdAt.toISOString() })),
      // Reviews show no organization or person: only whether it is the caller's own.
      reviews: listing.reviews.map((r) => ({ rating: r.rating, body: r.body, mine: r.organizationId === auth.organizationId, createdAt: r.updatedAt.toISOString() })),
      installed: installed > 0,
      connectedIntegrations: connections.map((c) => c.providerType),
    };
  });

  app.post("/marketplace/listings/:id/reviews", async (req) => {
    const auth = admin(req);
    const { id } = idParams.parse(req.params);
    const body = listingReviewSchema.parse(req.body);
    const installed = await prisma.marketplaceInstall.count({ where: { listingId: id, organizationId: auth.organizationId } });
    if (!installed) throw httpError(403, "Install this listing before reviewing it");
    await prisma.$transaction(async (tx) => {
      const review = await tx.marketplaceReview.upsert({
        where: { listingId_organizationId: { listingId: id, organizationId: auth.organizationId } },
        create: { listingId: id, organizationId: auth.organizationId, userId: auth.userId, ...body },
        update: { userId: auth.userId, ...body },
      });
      await audit(tx, { auth, action: "review.save", listingId: id, targetId: review.id, detail: { rating: body.rating } });
    });
    return { ok: true };
  });

  app.post("/marketplace/listings/:id/reports", async (req, reply) => {
    const auth = member(req);
    const { id } = idParams.parse(req.params);
    const body = listingReportSchema.parse(req.body);
    // Reports may concern a suspended listing an organization still runs, so any existing listing qualifies.
    if (!(await prisma.marketplaceListing.count({ where: { id } }))) throw httpError(404, "Listing not found");
    await prisma.$transaction(async (tx) => {
      const report = await tx.marketplaceReport.create({ data: { listingId: id, organizationId: auth.organizationId, userId: auth.userId, ...body } });
      await audit(tx, { auth, action: "report.create", listingId: id, targetId: report.id, detail: { reason: body.reason } });
    });
    return reply.code(201).send({ ok: true });
  });

  // ---- publishers ----

  const publisherListings = async (organizationId: string, id?: string): Promise<PublisherListing[]> => {
    const listings = await prisma.marketplaceListing.findMany({
      where: { publisherOrgId: organizationId, ...(id && { id }) },
      include: { versions: { orderBy: { createdAt: "desc" } } },
      orderBy: { createdAt: "desc" },
    });
    const stats = await statsOf(listings.map((l) => l.id));
    return listings.map((l) => ({ id: l.id, status: l.status, suspendedReason: l.suspendedReason, ...stats(l.id), versions: l.versions.map(toVersion) }));
  };

  app.get("/marketplace/publisher/listings", async (req) => publisherListings(admin(req).organizationId));

  app.post("/marketplace/publisher/listings", async (req, reply) => {
    const auth = admin(req);
    const { manifest, findings } = submission(req.body);
    const listing = await prisma.$transaction(async (tx) => {
      const listing = await tx.marketplaceListing.create({
        data: {
          publisherOrgId: auth.organizationId,
          createdBy: auth.userId,
          versions: { create: { version: manifest.version, manifest: manifest as Prisma.InputJsonValue, findings, submittedBy: auth.userId } },
        },
        include: { versions: true },
      });
      await audit(tx, { auth, action: "listing.create", listingId: listing.id, targetId: listing.id, detail: { name: manifest.name } });
      await audit(tx, { auth, action: "version.submit", listingId: listing.id, targetId: listing.versions[0]!.id, detail: { version: manifest.version, findings: findings.length } });
      return listing;
    });
    return reply.code(201).send((await publisherListings(auth.organizationId, listing.id))[0]);
  });

  app.post("/marketplace/publisher/listings/:id/versions", async (req, reply) => {
    const auth = admin(req);
    const { id } = idParams.parse(req.params);
    const listing = await prisma.marketplaceListing.findFirst({ where: { id, publisherOrgId: auth.organizationId }, include: { versions: { select: { version: true } } } });
    if (!listing) throw httpError(404, "Listing not found");
    if (listing.status === "SUSPENDED") throw httpError(409, "This listing is suspended; contact the platform team");
    const { manifest, findings } = submission(req.body);
    if (listing.versions.some((v) => compareVersions(manifest.version, v.version) <= 0))
      throw httpError(400, `Use a version above ${listing.versions.map((v) => v.version).toSorted(compareVersions).at(-1)}`);
    await prisma.$transaction(async (tx) => {
      const version = await tx.marketplaceVersion.create({
        data: { listingId: id, version: manifest.version, manifest: manifest as Prisma.InputJsonValue, findings, submittedBy: auth.userId },
      });
      await audit(tx, { auth, action: "version.submit", listingId: id, targetId: version.id, detail: { version: manifest.version, findings: findings.length } });
    });
    return reply.code(201).send((await publisherListings(auth.organizationId, id))[0]);
  });

  // ---- platform review: platform admins marked as marketplace reviewers (platform sign-in, never the customers') ----

  /** Recorded in the platform audit log against the publishing organization, so it shows on that organization's page. */
  const reviewAudit = (tx: Prisma.TransactionClient, req: FastifyRequest, adminId: string, action: string, listingId: string, detail: Record<string, unknown>) =>
    tx.marketplaceListing
      .findUniqueOrThrow({ where: { id: listingId }, select: { publisherOrgId: true, publisher: { select: { name: true } } } })
      .then((l) => platformAudit(tx, { actorId: adminId, action, ip: req.ip, organizationId: l.publisherOrgId, detail: { organizationName: l.publisher.name, listingId, ...detail } }));

  app.get("/platform/marketplace/review", async (req): Promise<ReviewQueue> => {
    await marketplaceReviewer(req);
    const [pending, reports, suspended] = await Promise.all([
      prisma.marketplaceVersion.findMany({ where: { status: "PENDING_REVIEW" }, orderBy: { createdAt: "asc" }, take: 100, include: { listing: { select: { publisher: { select: { name: true } } } } } }),
      prisma.marketplaceReport.findMany({ where: { resolvedAt: null }, orderBy: { createdAt: "asc" }, take: 100, include: { listing: { include: { versions: { orderBy: { createdAt: "desc" }, take: 1 } } } } }),
      prisma.marketplaceListing.findMany({ where: { status: "SUSPENDED" }, include: { versions: { orderBy: { createdAt: "desc" }, take: 1 } } }),
    ]);
    const nameOf = (l: { versions: VersionRow[] }) => (l.versions[0] ? manifestOf(l.versions[0]).name : "(no versions)");
    return {
      pending: pending.map((v) => ({ ...toVersion(v), listingId: v.listingId, publisher: v.listing.publisher.name })),
      reports: reports.map((r) => ({ id: r.id, listingId: r.listingId, listingName: nameOf(r.listing), reason: r.reason, details: r.details, createdAt: r.createdAt.toISOString() })),
      suspended: suspended.map((l) => ({ id: l.id, name: nameOf(l), reason: l.suspendedReason })),
    };
  });

  app.post("/platform/marketplace/versions/:id", async (req) => {
    const actor = await marketplaceReviewer(req);
    const { id } = idParams.parse(req.params);
    const { decision, notes } = marketplaceDecisionSchema.parse(req.body);
    if (decision === "reject" && !notes) throw httpError(400, "Tell the publisher why it was rejected");
    await prisma.$transaction(async (tx) => {
      // Only a pending version changes, so two reviewers cannot both decide.
      const { count } = await tx.marketplaceVersion.updateMany({
        where: { id, status: "PENDING_REVIEW" },
        data: { status: decision === "approve" ? "APPROVED" : "REJECTED", reviewNotes: notes || null, reviewedBy: actor.adminId, reviewedAt: new Date() },
      });
      if (!count) throw httpError(409, "This version was already reviewed");
      const v = await tx.marketplaceVersion.findUniqueOrThrow({ where: { id }, select: { listingId: true, version: true } });
      await reviewAudit(tx, req, actor.adminId, `marketplace_version_${decision === "approve" ? "approved" : "rejected"}`, v.listingId, { versionId: id, version: v.version, notes });
    });
    return { ok: true };
  });

  app.post("/platform/marketplace/listings/:id/status", async (req) => {
    const actor = await marketplaceReviewer(req);
    const { id } = idParams.parse(req.params);
    const { suspended, reason } = listingStatusSchema.parse(req.body);
    if (suspended && !reason) throw httpError(400, "Give a reason for the suspension");
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.marketplaceListing.updateMany({ where: { id }, data: { status: suspended ? "SUSPENDED" : "ACTIVE", suspendedReason: suspended ? reason : null } });
      if (!count) throw httpError(404, "Listing not found");
      await reviewAudit(tx, req, actor.adminId, suspended ? "marketplace_listing_suspended" : "marketplace_listing_reinstated", id, { reason });
    });
    return { ok: true };
  });

  app.post("/platform/marketplace/reports/:id/resolve", async (req) => {
    const actor = await marketplaceReviewer(req);
    const { id } = idParams.parse(req.params);
    const { resolution } = resolveReportSchema.parse(req.body);
    await prisma.$transaction(async (tx) => {
      const report = await tx.marketplaceReport.findUnique({ where: { id }, select: { listingId: true, resolvedAt: true } });
      if (!report) throw httpError(404, "Report not found");
      if (report.resolvedAt) throw httpError(409, "This report was already resolved");
      await tx.marketplaceReport.update({ where: { id }, data: { resolution, resolvedBy: actor.adminId, resolvedAt: new Date() } });
      await reviewAudit(tx, req, actor.adminId, "marketplace_report_resolved", report.listingId, { reportId: id, resolution });
    });
    return { ok: true };
  });

  /** The organization's own marketplace actions. Never other organizations' actions on its listings: that would reveal who installed them. */
  app.get("/marketplace/audit", async (req): Promise<MarketplaceAuditPage> => {
    const auth = admin(req);
    const { from, to, ...paging } = marketplaceAuditQuery.parse(req.query);
    const k = keysetQuery(paging, pagingContext(auth.organizationId, "marketplace-audit", from?.toISOString(), to?.toISOString()), "date", "createdAt");
    const rows = await prisma.marketplaceAuditLog.findMany({
      where: { AND: [{ organizationId: auth.organizationId, createdAt: { gte: from, lt: to } }, k.where] },
      orderBy: [{ createdAt: k.order }, { id: k.order }],
      take: k.take,
    });
    const { page, nextCursor, prevCursor } = k.page(rows, (r) => r.createdAt);
    return {
      data: page.map((r) => ({ id: r.id, actorId: r.actorId, action: r.action, listingId: r.listingId, targetId: r.targetId, detail: r.detail as Record<string, unknown>, createdAt: r.createdAt.toISOString() })),
      nextCursor,
      prevCursor,
    };
  });

  // ---- installs (per workspace) ----

  const installs = async (scope: Scope, id?: string): Promise<InstalledTemplate[]> => {
    const rows = await prisma.marketplaceInstall.findMany({
      where: { ...within(scope), ...(id && { id }) },
      include: {
        listing: { include: { versions: latestApproved } },
        employee: { include: { versions: { orderBy: { number: "desc" }, take: 1, select: { name: true } } } },
      },
      orderBy: { createdAt: "desc" },
    });
    return rows.map((r) => {
      const latest = r.listing?.status === "ACTIVE" ? r.listing.versions[0] : undefined;
      const m = latest && compareVersions(latest.version, r.version) > 0 ? manifestOf(latest) : null;
      return {
        id: r.id,
        listingId: r.listingId,
        listingName: r.listingName,
        employeeId: r.employeeId,
        employeeName: r.employee.versions[0]?.name ?? r.listingName,
        version: r.version,
        permissions: r.permissions as ToolName[],
        config: r.config as ConfigValues,
        installedAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
        update: m && latest
          ? { versionId: latest.id, version: m.version, changelog: m.changelog, newPermissions: m.requiredPermissions.filter((p) => !r.permissions.includes(p)), configSchema: m.configSchema }
          : null,
        suspended: r.listing?.status === "SUSPENDED",
        payment:
          r.priceInr && (r.billing === "one_time" || r.billing === "monthly")
            ? { model: r.billing, priceInr: Number(r.priceInr), paidUntil: r.paidUntil?.toISOString() ?? null, lapsed: r.lapsedAt !== null }
            : null,
      };
    });
  };

  /** An approved version of a listing that is not suspended: the only versions that can be installed. */
  const installable = async (versionId: string) => {
    const v = await prisma.marketplaceVersion.findFirst({ where: { id: versionId, status: "APPROVED", listing: { status: "ACTIVE" } }, include: { listing: { select: { publisherOrgId: true } } } });
    if (!v) throw httpError(404, "Version not found or not available");
    return { row: v, manifest: manifestOf(v) };
  };

  app.get("/workspaces/:workspaceId/marketplace/installs", async (req) => {
    const { workspaceId } = workspaceParams.parse(req.params);
    return installs(await inWorkspace(member(req), workspaceId));
  });

  app.post("/workspaces/:workspaceId/marketplace/installs", async (req, reply) => {
    const { workspaceId } = workspaceParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const body = installSchema.parse(req.body);
    const { row, manifest } = await installable(body.versionId);
    const grants = approvedGrants(manifest.requiredPermissions, body.approvedTools);
    const values = checkedValues(manifest, body.config);
    const employeeConfig = applyTemplate({ ...defaultEmployeeConfig(), name: body.name ?? manifest.name }, manifest, values);
    const price = priceInr(manifest.pricing);
    const paid = price !== null && row.listing.publisherOrgId !== scope.organizationId;
    if (paid && !wallet) throw httpError(409, "Paid templates are paid from the wallet, which this platform has not set up");
    if (paid) await wallet!.settle(scope.organizationId);

    // A tenant-owned copy: a normal employee (plan limits apply) whose versions the publisher never sees.
    const employee = await employees.create(scope, employeeConfig);
    try {
      const install = await prisma.$transaction(async (tx) => {
        await tx.toolPermission.createMany({ data: grants.map((g) => ({ ...g, employeeId: employee.id, grantedBy: scope.userId })) });
        const install = await tx.marketplaceInstall.create({
          data: {
            ...within(scope),
            employeeId: employee.id,
            listingId: row.listingId,
            versionId: row.id,
            listingName: manifest.name,
            version: manifest.version,
            config: values,
            permissions: manifest.requiredPermissions,
            installedBy: scope.userId,
            ...(paid && {
              priceInr: price,
              billing: manifest.pricing.model,
              ...(manifest.pricing.model === "monthly" && { paidUntil: monthAfter(new Date()) }),
            }),
          },
        });
        if (paid) await wallet!.sale(tx, { id: `${install.id}:install`, buyerOrgId: scope.organizationId, sellerOrgId: row.listing.publisherOrgId, priceInr: price, name: manifest.name });
        await audit(tx, { auth: scope, action: "install", listingId: row.listingId, targetId: install.id, detail: { version: manifest.version, employeeId: employee.id, permissions: manifest.requiredPermissions } });
        return install;
      });
      return reply.code(201).send((await installs(scope, install.id))[0]);
    } catch (err) {
      await prisma.aiEmployee.delete({ where: { id: employee.id } }).catch(() => undefined);
      throw err;
    }
  });

  /**
   * Moves an install to a newer approved version when the customer chooses. Saves a new employee version (a draft:
   * production keeps the published one until someone publishes) and grants only the tools the installer approved.
   */
  app.post("/workspaces/:workspaceId/marketplace/installs/:id/upgrade", async (req) => {
    const { workspaceId, id } = installParams.parse(req.params);
    const scope = await inWorkspace(admin(req), workspaceId);
    const body = upgradeSchema.parse(req.body);
    const install = await prisma.marketplaceInstall.findFirst({ where: { id, ...within(scope) } });
    if (!install) throw httpError(404, "Install not found");
    const { row, manifest } = await installable(body.versionId);
    if (row.listingId !== install.listingId) throw httpError(400, "That version belongs to another listing");
    if (compareVersions(manifest.version, install.version) <= 0) throw httpError(400, `Already on ${install.version}`);
    const added = manifest.requiredPermissions.filter((p) => !install.permissions.includes(p));
    const grants = approvedGrants(added, body.approvedTools);
    const values = checkedValues(manifest, body.config ?? (install.config as ConfigValues));
    // Keeps the employee's own name, hours and escalation; replaces what the package provides.
    const config = applyTemplate(configOf(await employees.latestVersion(scope, install.employeeId)), manifest, values);

    await employees.saveVersion(scope, install.employeeId, config);
    await prisma.$transaction(async (tx) => {
      await tx.toolPermission.createMany({ data: grants.map((g) => ({ ...g, employeeId: install.employeeId, grantedBy: scope.userId })), skipDuplicates: true });
      await tx.marketplaceInstall.update({
        where: { id },
        data: { versionId: row.id, version: manifest.version, config: values, permissions: [...new Set([...install.permissions, ...added])] },
      });
      await audit(tx, { auth: scope, action: "upgrade", listingId: install.listingId, targetId: id, detail: { from: install.version, to: manifest.version, addedPermissions: added } });
    });
    return (await installs(scope, id))[0];
  });
}

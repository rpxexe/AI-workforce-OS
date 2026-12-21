// WhatsApp broadcasts: an approved template sent to a sheet of numbers. Numbers are checked here when the broadcast is
// made (invalid, duplicate, opted out); the broadcast sweep (broadcast-sweep.ts) sends them within the number's tier.
import { ChannelError, type WhatsAppProvider } from "@workforce/channels";
import { prisma } from "@workforce/database";
import {
  BROADCAST_RECIPIENT_STATUSES,
  createBroadcastSchema,
  estimateBroadcast,
  estimateBroadcastSchema,
  normalizePhone,
  type BroadcastCreated,
  type BroadcastDetail,
  type BroadcastEstimate,
  type BroadcastMapping,
  type BroadcastRecipientStatus,
  type BroadcastSkipReason,
  type BroadcastStatus,
  type BroadcastSummary,
  type BroadcastTemplate,
  type CreateBroadcast,
  type TemplateCategory,
} from "@workforce/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "./auth.ts";
import { invalidNumbersIn } from "./call-lists.ts";
import { whatsappProviderOf, type ChannelRow } from "./channels/service.ts";
import { within } from "./employees.ts";
import { employeeNames } from "./quality.ts";
import { billedChannel, listedCategory, listTemplates } from "./whatsapp-templates-list.ts";

type Tenant = { organizationId: string; workspaceId: string };
type Row = Awaited<ReturnType<typeof prisma.broadcast.findFirstOrThrow>>;
export type BroadcastDeps = {
  /** The provider carrying a WhatsApp channel's number (the channel service's resolver). */
  whatsapp: (channel: ChannelRow) => Promise<WhatsAppProvider | null>;
  /** The meter's markup and BILLING_PRICE_WHATSAPP_TEMPLATE: the estimate shows what will be billed. */
  markup: number;
  flatPrice: number | null;
};

export const NO_WHATSAPP = "Give this employee a WhatsApp number before sending a broadcast";
/** Sends per 24 hours when the provider does not tell the number's tier (Meta's lowest). */
const DEFAULT_LIMIT = 250;
const BULK_TX = { timeout: 30_000 };

const params = z.object({ workspaceId: z.string().min(1), id: z.string().min(1) });
const workspaceParams = z.object({ workspaceId: z.string().min(1) });

const whatsappChannel = async (scope: Tenant, employeeId: string) => {
  if (!(await prisma.aiEmployee.findFirst({ where: { id: employeeId, ...within(scope) }, select: { id: true } }))) throw httpError(404, "Employee not found");
  const channel = await prisma.employeeChannel.findUnique({ where: { employeeId_kind: { employeeId, kind: "whatsapp" } } });
  if (!channel || channel.organizationId !== scope.organizationId) throw httpError(409, NO_WHATSAPP);
  return channel;
};

/** What `phones` cost: billed with the markup on the platform's numbers; on the organization's own connection, Meta's price. */
const estimateFor = (channel: ChannelRow, phones: string[], category: TemplateCategory, deps: BroadcastDeps): BroadcastEstimate => {
  const billed = billedChannel(channel);
  return { ...estimateBroadcast(phones, category, billed ? deps.markup : 0, billed ? deps.flatPrice : null), billed };
};

const emptyCounts = () => Object.fromEntries(BROADCAST_RECIPIENT_STATUSES.map((s) => [s, 0])) as Record<BroadcastRecipientStatus, number>;

async function summariesOf(scope: Tenant, rows: Row[]): Promise<BroadcastSummary[]> {
  const [nameOf, groups] = await Promise.all([
    employeeNames(scope, rows.map((b) => b.employeeId)),
    prisma.broadcastRecipient.groupBy({ by: ["broadcastId", "status"], where: { broadcastId: { in: rows.map((b) => b.id) } }, _count: { _all: true } }),
  ]);
  return rows.map((b) => {
    const counts = emptyCounts();
    for (const g of groups) if (g.broadcastId === b.id) counts[g.status as BroadcastRecipientStatus] = g._count._all;
    return {
      id: b.id,
      name: b.name,
      employeeId: b.employeeId,
      employeeName: nameOf(b.employeeId),
      template: b.template as BroadcastTemplate,
      mapping: b.mapping as BroadcastMapping,
      status: b.status as BroadcastStatus,
      pauseReason: b.pauseReason,
      estimatedCostUsd: b.estimatedCostUsd,
      dailyLimit: b.dailyLimit,
      counts,
      total: Object.values(counts).reduce((a, n) => a + n, 0),
      createdAt: b.createdAt.toISOString(),
      startedAt: b.startedAt?.toISOString() ?? null,
      finishedAt: b.finishedAt?.toISOString() ?? null,
    };
  });
}

const findBroadcast = async (scope: Tenant, id: string) => {
  const b = await prisma.broadcast.findFirst({ where: { id, ...within(scope) } });
  if (!b) throw httpError(404, "Broadcast not found");
  return b;
};

export async function broadcastSummary(scope: Tenant, id: string) {
  return (await summariesOf(scope, [await findBroadcast(scope, id)]))[0]!;
}

export async function listBroadcasts(scope: Tenant) {
  // shortcut: newest 100 broadcasts only, add a cursor when a workspace keeps more
  return summariesOf(scope, await prisma.broadcast.findMany({ where: within(scope), orderBy: { createdAt: "desc" }, take: 100 }));
}

async function detailOf(scope: Tenant, id: string): Promise<BroadcastDetail> {
  const summary = await broadcastSummary(scope, id);
  const rows = await prisma.broadcastRecipient.findMany({ where: { broadcastId: id }, orderBy: { id: "asc" } });
  return {
    ...summary,
    recipients: rows.map((r) => ({
      id: r.id,
      phone: r.phone,
      data: r.data as Record<string, string>,
      status: r.status as BroadcastRecipientStatus,
      skipReason: r.skipReason as BroadcastSkipReason | null,
      error: r.error,
      sentAt: r.sentAt?.toISOString() ?? null,
    })),
  };
}

/** A DRAFT broadcast. The server decides what is skipped: invalid numbers (or found invalid by a call list), duplicates, WhatsApp opt-outs. */
export async function createBroadcast(scope: Tenant, body: CreateBroadcast, createdBy: string | null, deps: BroadcastDeps) {
  const channel = await whatsappChannel(scope, body.employeeId);
  const phones = body.recipients.map((r) => normalizePhone(r.phone, body.defaultCountryCode));
  const valid = phones.filter((p): p is string => !!p);
  const [invalid, opted] = await Promise.all([
    invalidNumbersIn(scope.organizationId, valid),
    prisma.optOut.findMany({ where: { organizationId: scope.organizationId, channel: "whatsapp", phone: { in: valid } }, select: { phone: true } }),
  ]);
  const optedOut = new Set(opted.map((o) => o.phone));
  const seen = new Set<string>();
  const skipped: BroadcastCreated["skipped"] = [];
  const rows: { phone: string; data: Record<string, string>; status: string; skipReason: string | null }[] = [];
  body.recipients.forEach((r, i) => {
    const phone = phones[i] ?? r.phone;
    // One row per number (unique in the broadcast): a duplicate is only reported.
    if (seen.has(phone)) return void skipped.push({ phone, skipReason: "duplicate" });
    seen.add(phone);
    const skipReason: BroadcastSkipReason | null = !phones[i] || invalid.has(phone) ? "invalid_number" : optedOut.has(phone) ? "opted_out" : null;
    if (skipReason) skipped.push({ phone, skipReason });
    rows.push({ phone, data: r.data ?? {}, status: skipReason ? "SKIPPED" : "QUEUED", skipReason });
  });
  const queued = rows.filter((r) => r.status === "QUEUED").map((r) => r.phone);
  // The provider's category, never the client's: the meter bills by it. Unknown on a platform number: marketing, the highest.
  // shortcut: an own-connection broadcast the provider cannot list keeps the typed category; re-check at launch if channels can move to the platform account.
  const listed = await listedCategory(channel, await deps.whatsapp(channel).catch(() => null), body.template);
  const template = { ...body.template, category: listed ?? (billedChannel(channel) ? "marketing" : body.template.category) };
  const broadcast = await prisma.$transaction(async (tx) => {
    const created = await tx.broadcast.create({
      data: {
        ...within(scope),
        employeeId: body.employeeId,
        name: body.name,
        template,
        mapping: body.mapping,
        estimatedCostUsd: estimateFor(channel, queued, template.category, deps).costUsd,
        createdBy,
      },
    });
    await tx.broadcastRecipient.createMany({ data: rows.map((r) => ({ ...r, broadcastId: created.id, organizationId: scope.organizationId })) });
    return created;
  }, BULK_TX);
  return { id: broadcast.id, skipped };
}

/** DRAFT or PAUSED -> SENDING, with the number's current Meta tier as the daily limit. */
export async function startBroadcast(scope: Tenant, id: string, from: BroadcastStatus, deps: BroadcastDeps) {
  const b = await findBroadcast(scope, id);
  if (b.status !== from) throw httpError(409, `Only a ${from.toLowerCase()} broadcast can be ${from === "DRAFT" ? "launched" : "resumed"}`);
  const channel = await whatsappChannel(scope, b.employeeId);
  const provider = await deps.whatsapp(channel).catch(() => null);
  // Meta tells the number's tier; Twilio and Telnyx numbers use the channel's setting.
  const tier =
    whatsappProviderOf(channel) === "meta"
      ? await provider?.messagingLimit?.(channel.address).catch(() => null)
      : (channel.config as { broadcastDailyLimit?: number }).broadcastDailyLimit;
  const { count } = await prisma.broadcast.updateMany({
    where: { id, ...within(scope), status: from },
    data: { status: "SENDING", pauseReason: null, dailyLimit: tier ?? DEFAULT_LIMIT, startedAt: b.startedAt ?? new Date() },
  });
  if (count === 0) throw httpError(409, "The broadcast changed meanwhile: reload it");
}

export function broadcastRoutes(app: FastifyInstance, authenticate: Authenticate, deps: BroadcastDeps) {
  const { member, admin, inWorkspace } = guards(authenticate);

  /** Moves the broadcast from one of `from` to `to` atomically; 409 when it is in another state. */
  const transition = async (scope: Tenant, id: string, from: BroadcastStatus[], to: BroadcastStatus, data: object = {}) => {
    await findBroadcast(scope, id);
    const { count } = await prisma.broadcast.updateMany({ where: { id, ...within(scope), status: { in: from } }, data: { status: to, ...data } });
    if (count === 0) throw httpError(409, `Only a ${from.join(" or ").toLowerCase()} broadcast can be changed that way`);
  };
  // Shared by the dashboard and /v1.
  const pause = (scope: Tenant, id: string) => transition(scope, id, ["SENDING"], "PAUSED", { pauseReason: null });
  const resume = (scope: Tenant, id: string) => startBroadcast(scope, id, "PAUSED", deps);
  const cancel = (scope: Tenant, id: string) => transition(scope, id, ["DRAFT", "SENDING", "PAUSED"], "CANCELED", { finishedAt: new Date() });

  app.post("/workspaces/:workspaceId/broadcasts/estimate", async (req): Promise<BroadcastEstimate> => {
    const { workspaceId } = workspaceParams.parse(req.params);
    const scope = within(await inWorkspace(admin(req), workspaceId));
    const body = estimateBroadcastSchema.parse(req.body);
    const channel = await whatsappChannel(scope, body.employeeId);
    const phones = body.phones.map((p) => normalizePhone(p, body.defaultCountryCode)).filter((p): p is string => !!p);
    return estimateFor(channel, [...new Set(phones)], body.category, deps);
  });

  app.get("/workspaces/:workspaceId/broadcasts/templates", async (req) => {
    const { workspaceId } = workspaceParams.parse(req.params);
    const scope = within(await inWorkspace(admin(req), workspaceId));
    const { employeeId } = z.object({ employeeId: z.string().min(1) }).parse(req.query);
    const channel = await whatsappChannel(scope, employeeId);
    try {
      return await listTemplates(channel, await deps.whatsapp(channel).catch(() => null));
    } catch (err) {
      if (err instanceof ChannelError) throw httpError(502, err.message);
      throw err;
    }
  });

  // 10,000 rows with their columns exceed Fastify's 1 MB default.
  app.post("/workspaces/:workspaceId/broadcasts", { bodyLimit: 4 * 1024 * 1024 }, async (req, reply): Promise<BroadcastCreated> => {
    const { workspaceId } = workspaceParams.parse(req.params);
    const caller = await inWorkspace(admin(req), workspaceId);
    const scope = within(caller);
    const { id, skipped } = await createBroadcast(scope, createBroadcastSchema.parse(req.body), caller.userId, deps);
    reply.code(201);
    return { ...(await detailOf(scope, id)), skipped };
  });

  app.get("/workspaces/:workspaceId/broadcasts", async (req): Promise<BroadcastSummary[]> => {
    const { workspaceId } = workspaceParams.parse(req.params);
    return listBroadcasts(within(await inWorkspace(member(req), workspaceId)));
  });

  app.get("/workspaces/:workspaceId/broadcasts/:id", async (req): Promise<BroadcastDetail> => {
    const { workspaceId, id } = params.parse(req.params);
    return detailOf(within(await inWorkspace(member(req), workspaceId)), id);
  });

  app.post("/workspaces/:workspaceId/broadcasts/:id/launch", async (req): Promise<BroadcastDetail> => {
    const { workspaceId, id } = params.parse(req.params);
    const scope = within(await inWorkspace(admin(req), workspaceId));
    await startBroadcast(scope, id, "DRAFT", deps);
    return detailOf(scope, id);
  });

  app.post("/workspaces/:workspaceId/broadcasts/:id/resume", async (req): Promise<BroadcastDetail> => {
    const { workspaceId, id } = params.parse(req.params);
    const scope = within(await inWorkspace(admin(req), workspaceId));
    await resume(scope, id);
    return detailOf(scope, id);
  });

  app.post("/workspaces/:workspaceId/broadcasts/:id/pause", async (req): Promise<BroadcastDetail> => {
    const { workspaceId, id } = params.parse(req.params);
    const scope = within(await inWorkspace(admin(req), workspaceId));
    await pause(scope, id);
    return detailOf(scope, id);
  });

  app.post("/workspaces/:workspaceId/broadcasts/:id/cancel", async (req): Promise<BroadcastDetail> => {
    const { workspaceId, id } = params.parse(req.params);
    const scope = within(await inWorkspace(admin(req), workspaceId));
    await cancel(scope, id);
    return detailOf(scope, id);
  });

  return {
    /** POST /v1/broadcasts: created and launched in one go. */
    async createAndLaunch(scope: Tenant, body: CreateBroadcast, createdBy: string) {
      const { id } = await createBroadcast(scope, body, createdBy, deps);
      await startBroadcast(scope, id, "DRAFT", deps);
      return broadcastSummary(scope, id);
    },
    /** /v1 pause, resume and cancel: the broadcast afterwards. */
    pause: async (scope: Tenant, id: string) => (await pause(scope, id), broadcastSummary(scope, id)),
    resume: async (scope: Tenant, id: string) => (await resume(scope, id), broadcastSummary(scope, id)),
    cancel: async (scope: Tenant, id: string) => (await cancel(scope, id), broadcastSummary(scope, id)),
  };
}
export type BroadcastActions = ReturnType<typeof broadcastRoutes>;

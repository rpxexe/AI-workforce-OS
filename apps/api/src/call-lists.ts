// Call lists: a sheet of leads an employee calls one by one. Rows are checked here when the list is made (bad numbers,
// duplicates, numbers already answered); the call-list sweep (call-list-sweep.ts) dials them.
import { Prisma, prisma } from "@workforce/database";
import {
  addCallListRowsSchema,
  CALL_ENTRY_STATUSES,
  estimateCallListSchema,
  updateCallListSchema,
  type AddCallListRows,
  type AddCallListRowsResult,
  type CallListEstimate,
  createCallListSchema,
  isWithinWorkingHours,
  normalizePhone,
  previewCallListSchema,
  type CallEntryStatus,
  type CallListDetail,
  type CallListPreview,
  type CallListStatus,
  type CallListSummary,
  type CallStatus,
  type CreateCallList,
  type SkipReason,
  type WorkingHours,
} from "@workforce/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { guards, httpError, type Authenticate } from "./auth.ts";
import { within } from "./employees.ts";
import { employeeNames } from "./quality.ts";

type Tenant = { organizationId: string; workspaceId: string };

export const NOT_PUBLISHED = "Publish this employee and make sure it is active before it makes calls";
export const NO_NUMBER = "Give this employee a phone number before it makes calls";
const NO_PRICE = "A budget needs a call price: none is set on this server (BILLING_PRICE_CALL_MINUTE)";

/**
 * The newest answered call with each number in the last `days` days, incoming or outgoing: completed with talk time.
 * Unanswered attempts do not count, nor calls placed by `excludeListId` (a list never skips its own rows).
 */
export async function answeredCallsTo(scope: Tenant, phones: string[], days: number, excludeListId?: string, now = new Date()) {
  const found = new Map<string, { id: string; createdAt: Date; status: CallStatus }>();
  if (phones.length === 0) return found;
  const calls = await prisma.call.findMany({
    where: {
      ...within(scope),
      status: "COMPLETED",
      durationSec: { gt: 0 },
      createdAt: { gte: new Date(now.getTime() - days * 86_400_000) },
      OR: [
        { direction: "OUTBOUND", to: { in: phones } },
        { direction: "INBOUND", from: { in: phones } },
      ],
      ...(excludeListId && { NOT: { callListEntry: { is: { callListId: excludeListId } } } }),
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, createdAt: true, status: true, direction: true, to: true, from: true },
  });
  for (const c of calls) {
    const phone = c.direction === "OUTBOUND" ? c.to : c.from;
    if (!found.has(phone)) found.set(phone, { id: c.id, createdAt: c.createdAt, status: c.status });
  }
  return found;
}

/** Of `phones`, those found invalid or wrong in any list of the organization. */
export async function invalidNumbersIn(organizationId: string, phones: string[]): Promise<Set<string>> {
  if (phones.length === 0) return new Set();
  const rows = await prisma.invalidNumber.findMany({ where: { organizationId, phone: { in: phones } }, select: { phone: true } });
  return new Set(rows.map((r) => r.phone));
}

/** What each list's calls cost so far: billed minutes (rounded up per call, as the meter bills) x the minute price. */
export async function listSpendUsd(organizationId: string, listIds: string[], minutePriceUsd: number): Promise<Map<string, number>> {
  const spend = new Map(listIds.map((id) => [id, 0]));
  if (listIds.length === 0) return spend;
  // Every try of a row has its own call; their idempotency keys are "calllist:<entryId>:<try>".
  const rows = await prisma.$queryRaw<{ id: string; minutes: number }[]>`
    SELECT e."callListId" AS id, coalesce(sum(ceil(c."durationSec" / 60.0)), 0)::float8 AS minutes
    FROM "Call" c JOIN "CallListEntry" e ON e.id = split_part(c."idempotencyKey", ':', 2)
    WHERE c."organizationId" = ${organizationId} AND c."idempotencyKey" LIKE 'calllist:%' AND e."callListId" IN (${Prisma.join(listIds)})
    GROUP BY 1`;
  for (const r of rows) spend.set(r.id, r.minutes * minutePriceUsd);
  return spend;
}

/** The working hours of the version that answers for the employee, or null when nothing is published. */
export async function publishedHours(employeeId: string): Promise<WorkingHours | null> {
  const employee = await prisma.aiEmployee.findUnique({ where: { id: employeeId }, select: { publishedVersion: { select: { workingHours: true } } } });
  return (employee?.publishedVersion?.workingHours as WorkingHours | undefined) ?? null;
}

const listParams = z.object({ workspaceId: z.string().min(1), id: z.string().min(1) });
const workspaceParams = z.object({ workspaceId: z.string().min(1) });
type ListRow = Awaited<ReturnType<typeof prisma.callList.findFirstOrThrow>>;

const emptyCounts = () => Object.fromEntries(CALL_ENTRY_STATUSES.map((s) => [s, 0])) as Record<CallEntryStatus, number>;

/** Lists with their contacts counted per status (and the call-list.completed webhook's data). */
export async function callListSummaries(scope: Tenant, lists: ListRow[], minutePriceUsd: number | null): Promise<CallListSummary[]> {
  const [nameOf, groups, spend] = await Promise.all([
    employeeNames(scope, lists.map((l) => l.employeeId)),
    prisma.callListEntry.groupBy({ by: ["callListId", "status"], where: { callListId: { in: lists.map((l) => l.id) } }, _count: { _all: true } }),
    minutePriceUsd === null ? null : listSpendUsd(scope.organizationId, lists.map((l) => l.id), minutePriceUsd),
  ]);
  return lists.map((l) => {
    const counts = emptyCounts();
    for (const g of groups) if (g.callListId === l.id) counts[g.status as CallEntryStatus] = g._count._all;
    return {
      id: l.id,
      name: l.name,
      employeeId: l.employeeId,
      employeeName: nameOf(l.employeeId),
      phoneNumberIds: l.phoneNumberIds,
      maxAttempts: l.maxAttempts,
      retryAfterMinutes: l.retryAfterMinutes,
      window: l.window as WorkingHours | null,
      status: l.status as CallListStatus,
      pauseReason: l.pauseReason,
      maxConcurrent: l.maxConcurrent,
      skipCalledWithinDays: l.skipCalledWithinDays,
      retryMinutes: l.retryMinutes,
      retryNoConversation: l.retryNoConversation,
      bestTimeRetry: l.bestTimeRetry,
      rescheduleCallbacks: l.rescheduleCallbacks,
      dailyCapPerNumber: l.dailyCapPerNumber,
      maxInFlight: l.maxInFlight,
      budgetUsd: l.budgetUsd,
      spentUsd: spend?.get(l.id) ?? null,
      counts,
      total: Object.values(counts).reduce((a, b) => a + b, 0),
      createdAt: l.createdAt.toISOString(),
      startedAt: l.startedAt?.toISOString() ?? null,
      completedAt: l.completedAt?.toISOString() ?? null,
    };
  });
}

type RowIn = AddCallListRows["rows"][number];

// createMany of 5000 rows is chunked by Prisma and took ~2.5 s over the remote dev DB, ~6 s when slow: past the 5 s default.
const BULK_TX = { timeout: 30_000 };

/**
 * The server decides what is skipped (the dashboard's flags are only a preview): numbers that are invalid, already in
 * the list (`taken`), found invalid in any list, or answered within the list's days.
 */
async function checkRows(scope: Tenant, rows: RowIn[], list: { defaultCountryCode: string; skipCalledWithinDays: number | null }, taken = new Set<string>()) {
  const phones = rows.map((r) => normalizePhone(r.phone, list.defaultCountryCode));
  const valid = phones.filter((p): p is string => !!p);
  const [answered, invalid] = await Promise.all([
    list.skipCalledWithinDays ? answeredCallsTo(scope, valid, list.skipCalledWithinDays) : new Map<string, { id: string }>(),
    invalidNumbersIn(scope.organizationId, valid),
  ]);
  const seen = new Set(taken);
  return rows.map((r, i) => {
    const phone = phones[i];
    const skip = (skipReason: SkipReason, previousCallId: string | null = null) => ({ status: "SKIPPED", skipReason, previousCallId });
    const outcome =
      !phone || invalid.has(phone) ? skip("invalid_number") : seen.has(phone) ? skip("duplicate") : answered.has(phone) ? skip("called_before", answered.get(phone)!.id) : { status: "PENDING" };
    if (phone) seen.add(phone);
    const data = r.data && Object.keys(r.data).length > 0 ? r.data : undefined;
    return { ...scope, phone: phone ?? r.phone, name: r.name || null, location: r.location || null, budget: r.budget || null, data, ...outcome };
  });
}

/** Adds contacts to a list (dynamic campaigns): after its last row, checked like a new list; a completed list runs again. */
export async function addRowsToList(scope: Tenant, id: string, body: AddCallListRows): Promise<AddCallListRowsResult> {
  const list = await prisma.callList.findFirst({ where: { id, ...within(scope) } });
  if (!list) throw httpError(404, "Call list not found");
  if (list.status === "CANCELED") throw httpError(409, "A canceled list cannot take new contacts");
  const existing = await prisma.callListEntry.findMany({ where: { callListId: id }, select: { phone: true } });
  const checked = await checkRows(scope, body.rows, list, new Set(existing.map((e) => e.phone)));
  const created = await prisma.$transaction(async (tx) => {
    // Locks the list, so two requests at once never take the same row numbers.
    await tx.$executeRaw`SELECT 1 FROM "CallList" WHERE id = ${id} FOR UPDATE`;
    const last = await tx.callListEntry.aggregate({ where: { callListId: id }, _max: { row: true } });
    const start = (last._max.row ?? 1) + 1;
    const rows = checked.map((e, i) => ({ ...e, callListId: id, row: start + i }));
    await tx.callListEntry.createMany({ data: rows });
    if (rows.some((r) => r.status === "PENDING")) await tx.callList.updateMany({ where: { id, status: "COMPLETED" }, data: { status: "RUNNING", completedAt: null } });
    return tx.callListEntry.findMany({ where: { callListId: id, row: { gte: start } }, orderBy: { row: "asc" }, select: { id: true, row: true, phone: true, status: true, skipReason: true } });
  }, BULK_TX);
  const entries = created.map((e) => ({ ...e, status: e.status as CallEntryStatus, skipReason: e.skipReason as SkipReason | null }));
  return { added: entries.filter((e) => e.status === "PENDING").length, skipped: entries.filter((e) => e.status === "SKIPPED").length, entries };
}

/** What `calls` leads may cost: price per minute x the organization's average outbound talk time (30 days, else 2 minutes). */
async function estimateOf(scope: Tenant, calls: number, maxAttempts: number, minutePriceUsd: number | null): Promise<CallListEstimate> {
  const [avg] = await prisma.$queryRaw<{ minutes: number | null }[]>`
    SELECT avg(ceil(c."durationSec" / 60.0))::float8 AS minutes FROM "Call" c
    WHERE c."organizationId" = ${scope.organizationId} AND c.direction = 'OUTBOUND' AND c.status = 'COMPLETED' AND c."durationSec" > 0
      AND c."createdAt" >= ${new Date(Date.now() - 30 * 86_400_000)}`;
  const minutesPerCall = Math.round((avg?.minutes ?? 2) * 10) / 10;
  // Later tries are mostly unanswered (no minutes): counted at a third of a call.
  const effectiveCalls = calls * (1 + (maxAttempts - 1) / 3);
  return { usdPerMinute: minutePriceUsd, minutesPerCall, usd: minutePriceUsd === null ? null : Math.round(effectiveCalls * minutesPerCall * minutePriceUsd * 100) / 100 };
}

export function callListRoutes(app: FastifyInstance, authenticate: Authenticate, { minutePrice = () => null }: { /** What a call minute is billed at now; null: no price is set. */ minutePrice?: () => number | null } = {}) {
  const { member, admin, inWorkspace } = guards(authenticate);

  const findList = async (scope: Tenant, id: string) => {
    const list = await prisma.callList.findFirst({ where: { id, ...within(scope) } });
    if (!list) throw httpError(404, "Call list not found");
    return list;
  };

  const detailOf = async (scope: Tenant, id: string, now = new Date()): Promise<CallListDetail> => {
    const list = await findList(scope, id);
    const entries = await prisma.callListEntry.findMany({ where: { callListId: id }, orderBy: { row: "asc" } });
    const previousIds = entries.flatMap((e) => (e.previousCallId ? [e.previousCallId] : []));
    const [[summary], previous, hours] = await Promise.all([
      callListSummaries(scope, [list], minutePrice()),
      previousIds.length > 0 ? prisma.call.findMany({ where: { id: { in: previousIds }, ...within(scope) }, select: { id: true, createdAt: true } }) : [],
      list.status === "RUNNING" ? ((list.window as WorkingHours | null) ?? publishedHours(list.employeeId)) : null,
    ]);
    const previousAt = new Map(previous.map((c) => [c.id, c.createdAt.toISOString()]));
    return {
      ...summary!,
      waitingForHours: !!hours && !isWithinWorkingHours(hours, now),
      entries: entries.map((e) => ({
        id: e.id,
        row: e.row,
        phone: e.phone,
        name: e.name,
        location: e.location,
        budget: e.budget,
        data: e.data as Record<string, string> | null,
        status: e.status as CallEntryStatus,
        skipReason: e.skipReason as SkipReason | null,
        previousCall: e.previousCallId && previousAt.has(e.previousCallId) ? { id: e.previousCallId, createdAt: previousAt.get(e.previousCallId)! } : null,
        callId: e.callId,
        error: e.error,
        attempts: e.attempts,
        retryAt: e.retryAt?.toISOString() ?? null,
        reason: e.reason,
      })),
    };
  };

  /** Moves the list from one of `from` to `to` atomically; 409 when it is in another state. */
  const transition = async (scope: Tenant, id: string, from: CallListStatus[], to: CallListStatus, data: object = {}) => {
    await findList(scope, id);
    const { count } = await prisma.callList.updateMany({ where: { id, ...within(scope), status: { in: from } }, data: { status: to, ...data } });
    if (count === 0) throw httpError(409, `Only a ${from.join(" or ").toLowerCase()} list can be changed that way`);
  };

  app.post("/workspaces/:workspaceId/call-lists/preview", async (req): Promise<CallListPreview> => {
    const { workspaceId } = workspaceParams.parse(req.params);
    const scope = within(await inWorkspace(admin(req), workspaceId));
    const { phones, skipCalledWithinDays } = previewCallListSchema.parse(req.body);
    const found = await answeredCallsTo(scope, phones, skipCalledWithinDays);
    return phones.map((phone) => {
      const last = found.get(phone);
      return { phone, lastCall: last ? { id: last.id, createdAt: last.createdAt.toISOString(), status: last.status } : null };
    });
  });

  // 5000 rows with long cells exceed Fastify's 1 MB default.
  app.post("/workspaces/:workspaceId/call-lists", { bodyLimit: 4 * 1024 * 1024 }, async (req, reply): Promise<CallListDetail> => {
    const { workspaceId } = workspaceParams.parse(req.params);
    const caller = await inWorkspace(admin(req), workspaceId);
    const detail = await create(within(caller), createCallListSchema.parse(req.body), caller.userId);
    reply.code(201);
    return detail;
  });

  const create = async (scope: Tenant, body: CreateCallList, createdBy: string): Promise<CallListDetail> => {
    if (body.budgetUsd !== null && minutePrice() === null) throw httpError(400, NO_PRICE);
    if (!(await prisma.aiEmployee.findFirst({ where: { id: body.employeeId, ...scope }, select: { id: true } }))) throw httpError(404, "Employee not found");
    const phoneNumberIds = [...new Set(body.phoneNumberIds)];
    if (phoneNumberIds.length > 0 && (await prisma.phoneNumber.count({ where: { id: { in: phoneNumberIds }, employeeId: body.employeeId, ...scope } })) !== phoneNumberIds.length)
      throw httpError(400, "Every calling number must be one of this employee's numbers");

    const checked = await checkRows(scope, body.rows, body);
    const entries = checked.map((e, i) => ({ ...e, row: body.rows[i]!.row }));
    const list = await prisma.$transaction(async (tx) => {
      const created = await tx.callList.create({
        data: {
          ...scope,
          employeeId: body.employeeId,
          phoneNumberIds,
          maxAttempts: body.maxAttempts,
          retryAfterMinutes: body.retryAfterMinutes,
          window: body.window ?? undefined,
          name: body.name,
          maxConcurrent: body.maxConcurrent,
          skipCalledWithinDays: body.skipCalledWithinDays,
          defaultCountryCode: body.defaultCountryCode,
          retryMinutes: body.retryMinutes,
          retryNoConversation: body.retryNoConversation,
          bestTimeRetry: body.bestTimeRetry,
          rescheduleCallbacks: body.rescheduleCallbacks,
          dailyCapPerNumber: body.dailyCapPerNumber,
          maxInFlight: body.maxInFlight,
          budgetUsd: body.budgetUsd,
          createdBy,
        },
      });
      await tx.callListEntry.createMany({ data: entries.map((e) => ({ ...e, callListId: created.id })) });
      return created;
    }, BULK_TX);
    return detailOf(scope, list.id);
  };

  app.get("/workspaces/:workspaceId/call-lists", async (req): Promise<CallListSummary[]> => {
    const { workspaceId } = workspaceParams.parse(req.params);
    const scope = within(await inWorkspace(member(req), workspaceId));
    // shortcut: newest 100 lists only, add a cursor when a workspace keeps more
    const lists = await prisma.callList.findMany({ where: scope, orderBy: { createdAt: "desc" }, take: 100 });
    return callListSummaries(scope, lists, minutePrice());
  });

  app.post("/workspaces/:workspaceId/call-lists/estimate", async (req): Promise<CallListEstimate> => {
    const { workspaceId } = workspaceParams.parse(req.params);
    const scope = within(await inWorkspace(admin(req), workspaceId));
    const { calls, maxAttempts } = estimateCallListSchema.parse(req.body);
    return estimate(scope, calls, maxAttempts);
  });

  const estimate = (scope: Tenant, calls: number, maxAttempts: number) => estimateOf(scope, calls, maxAttempts, minutePrice());

  app.post("/workspaces/:workspaceId/call-lists/:id/entries", async (req, reply): Promise<AddCallListRowsResult> => {
    const { workspaceId, id } = listParams.parse(req.params);
    const scope = within(await inWorkspace(admin(req), workspaceId));
    reply.code(201);
    return addRowsToList(scope, id, addCallListRowsSchema.parse(req.body));
  });

  app.patch("/workspaces/:workspaceId/call-lists/:id", async (req): Promise<CallListDetail> => {
    const { workspaceId, id } = listParams.parse(req.params);
    const scope = within(await inWorkspace(admin(req), workspaceId));
    return update(scope, id, updateCallListSchema.parse(req.body));
  });

  const update = async (scope: Tenant, id: string, body: z.infer<typeof updateCallListSchema>): Promise<CallListDetail> => {
    if (body.budgetUsd != null && minutePrice() === null) throw httpError(400, NO_PRICE);
    await findList(scope, id);
    if (body.budgetUsd !== undefined) await prisma.callList.updateMany({ where: { id, ...within(scope) }, data: { budgetUsd: body.budgetUsd } });
    return detailOf(scope, id);
  };

  app.get("/workspaces/:workspaceId/call-lists/:id", async (req): Promise<CallListDetail> => {
    const { workspaceId, id } = listParams.parse(req.params);
    return detailOf(within(await inWorkspace(member(req), workspaceId)), id);
  });

  app.post("/workspaces/:workspaceId/call-lists/:id/start", async (req): Promise<CallListDetail> => {
    const { workspaceId, id } = listParams.parse(req.params);
    return start(within(await inWorkspace(admin(req), workspaceId)), id);
  });

  const start = async (scope: Tenant, id: string): Promise<CallListDetail> => {
    const list = await findList(scope, id);
    if (list.status !== "DRAFT" && list.status !== "PAUSED") throw httpError(409, "Only a draft or paused list can be started");
    const employee = await prisma.aiEmployee.findUnique({ where: { id: list.employeeId }, select: { status: true, publishedVersionId: true } });
    if (employee?.status !== "ACTIVE" || !employee.publishedVersionId) throw httpError(409, NOT_PUBLISHED);
    // Saved numbers may have been removed or moved since: keep the ones still the employee's, else use all its numbers.
    const owned = await prisma.phoneNumber.findMany({ where: { employeeId: list.employeeId, ...scope }, orderBy: { createdAt: "asc" }, select: { id: true, via: true, verifiedAt: true } });
    if (owned.length === 0) throw httpError(409, NO_NUMBER);
    const kept = list.phoneNumberIds.flatMap((id) => owned.filter((n) => n.id === id));
    // An unverified SIP number cannot place calls.
    const phoneNumberIds = (kept.length > 0 ? kept : owned).filter((n) => n.via !== "sip" || n.verifiedAt).map((n) => n.id);
    if (phoneNumberIds.length === 0) throw httpError(409, "Verify this list's SIP numbers before starting");
    await transition(scope, id, ["DRAFT", "PAUSED"], "RUNNING", { phoneNumberIds, pauseReason: null, startedAt: list.startedAt ?? new Date() });
    return detailOf(scope, id);
  };

  app.post("/workspaces/:workspaceId/call-lists/:id/pause", async (req): Promise<CallListDetail> => {
    const { workspaceId, id } = listParams.parse(req.params);
    return pause(within(await inWorkspace(admin(req), workspaceId)), id);
  });

  const pause = async (scope: Tenant, id: string): Promise<CallListDetail> => {
    await transition(scope, id, ["RUNNING"], "PAUSED", { pauseReason: null });
    return detailOf(scope, id);
  };

  app.post("/workspaces/:workspaceId/call-lists/:id/cancel", async (req): Promise<CallListDetail> => {
    const { workspaceId, id } = listParams.parse(req.params);
    return cancel(within(await inWorkspace(admin(req), workspaceId)), id);
  });

  const cancel = async (scope: Tenant, id: string): Promise<CallListDetail> => {
    await transition(scope, id, ["DRAFT", "RUNNING", "PAUSED"], "CANCELED");
    return detailOf(scope, id);
  };

  // Not-reached and failed rows go back in the queue; a completed list runs again.
  app.post("/workspaces/:workspaceId/call-lists/:id/retry", async (req): Promise<CallListDetail> => {
    const { workspaceId, id } = listParams.parse(req.params);
    return retry(within(await inWorkspace(admin(req), workspaceId)), id);
  });

  const retry = async (scope: Tenant, id: string): Promise<CallListDetail> => {
    const list = await findList(scope, id);
    if (list.status === "CANCELED") throw httpError(409, "A canceled list cannot run again");
    await prisma.$transaction([
      prisma.callListEntry.updateMany({ where: { callListId: id, status: { in: ["NOT_REACHED", "FAILED"] } }, data: { status: "PENDING", error: null, claimedAt: null, retryAt: null } }),
      prisma.callList.updateMany({ where: { id, status: "COMPLETED" }, data: { status: "RUNNING", completedAt: null } }),
    ]);
    return detailOf(scope, id);
  };

  // The list and its rows go; the calls it placed stay in the call log.
  app.delete("/workspaces/:workspaceId/call-lists/:id", async (req, reply) => {
    const { workspaceId, id } = listParams.parse(req.params);
    await remove(within(await inWorkspace(admin(req), workspaceId)), id);
    return reply.code(204).send();
  });

  const remove = async (scope: Tenant, id: string) => {
    await findList(scope, id);
    const { count } = await prisma.callList.deleteMany({ where: { id, ...within(scope), status: { not: "RUNNING" } } });
    if (count === 0) throw httpError(409, "Pause or cancel the list before deleting it");
  };

  /** The same actions for the public API; the caller has authorized the tenant ids. */
  return { create, get: (scope: Tenant, id: string) => detailOf(scope, id), start, pause, cancel, retry, update, remove, estimate };
}
export type CallListActions = ReturnType<typeof callListRoutes>;

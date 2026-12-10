// Call lists: a sheet of leads an employee calls one by one. Rows are checked here when the list is made (bad numbers,
// duplicates, numbers already answered); the call-list sweep (call-list-sweep.ts) dials them.
import { prisma } from "@workforce/database";
import {
  CALL_ENTRY_STATUSES,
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

/** The working hours of the version that answers for the employee, or null when nothing is published. */
export async function publishedHours(employeeId: string): Promise<WorkingHours | null> {
  const employee = await prisma.aiEmployee.findUnique({ where: { id: employeeId }, select: { publishedVersion: { select: { workingHours: true } } } });
  return (employee?.publishedVersion?.workingHours as WorkingHours | undefined) ?? null;
}

const listParams = z.object({ workspaceId: z.string().min(1), id: z.string().min(1) });
const workspaceParams = z.object({ workspaceId: z.string().min(1) });
type ListRow = Awaited<ReturnType<typeof prisma.callList.findFirstOrThrow>>;

const emptyCounts = () => Object.fromEntries(CALL_ENTRY_STATUSES.map((s) => [s, 0])) as Record<CallEntryStatus, number>;

async function summariesOf(scope: Tenant, lists: ListRow[]): Promise<CallListSummary[]> {
  const [nameOf, groups] = await Promise.all([
    employeeNames(scope, lists.map((l) => l.employeeId)),
    prisma.callListEntry.groupBy({ by: ["callListId", "status"], where: { callListId: { in: lists.map((l) => l.id) } }, _count: { _all: true } }),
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
      counts,
      total: Object.values(counts).reduce((a, b) => a + b, 0),
      createdAt: l.createdAt.toISOString(),
      startedAt: l.startedAt?.toISOString() ?? null,
      completedAt: l.completedAt?.toISOString() ?? null,
    };
  });
}

export function callListRoutes(app: FastifyInstance, authenticate: Authenticate) {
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
      summariesOf(scope, [list]),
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
    const scope = within(caller);
    const body = createCallListSchema.parse(req.body);
    if (!(await prisma.aiEmployee.findFirst({ where: { id: body.employeeId, ...scope }, select: { id: true } }))) throw httpError(404, "Employee not found");
    const phoneNumberIds = [...new Set(body.phoneNumberIds)];
    if (phoneNumberIds.length > 0 && (await prisma.phoneNumber.count({ where: { id: { in: phoneNumberIds }, employeeId: body.employeeId, ...scope } })) !== phoneNumberIds.length)
      throw httpError(400, "Every calling number must be one of this employee's numbers");

    // The server decides what is skipped; the dashboard's flags are only a preview.
    const phones = body.rows.map((r) => normalizePhone(r.phone, body.defaultCountryCode));
    const answered = body.skipCalledWithinDays ? await answeredCallsTo(scope, phones.filter((p): p is string => !!p), body.skipCalledWithinDays) : new Map();
    const seen = new Set<string>();
    const entries = body.rows.map((r, i) => {
      const phone = phones[i];
      const skip = (skipReason: SkipReason, previousCallId: string | null = null) => ({ status: "SKIPPED", skipReason, previousCallId });
      const outcome = !phone ? skip("invalid_number") : seen.has(phone) ? skip("duplicate") : answered.has(phone) ? skip("called_before", answered.get(phone)!.id) : { status: "PENDING" };
      if (phone) seen.add(phone);
      return { ...scope, row: r.row, phone: phone ?? r.phone, name: r.name || null, location: r.location || null, budget: r.budget || null, ...outcome };
    });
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
          createdBy: caller.userId,
        },
      });
      await tx.callListEntry.createMany({ data: entries.map((e) => ({ ...e, callListId: created.id })) });
      return created;
    });
    reply.code(201);
    return detailOf(scope, list.id);
  });

  app.get("/workspaces/:workspaceId/call-lists", async (req): Promise<CallListSummary[]> => {
    const { workspaceId } = workspaceParams.parse(req.params);
    const scope = within(await inWorkspace(member(req), workspaceId));
    // shortcut: newest 100 lists only, add a cursor when a workspace keeps more
    const lists = await prisma.callList.findMany({ where: scope, orderBy: { createdAt: "desc" }, take: 100 });
    return summariesOf(scope, lists);
  });

  app.get("/workspaces/:workspaceId/call-lists/:id", async (req): Promise<CallListDetail> => {
    const { workspaceId, id } = listParams.parse(req.params);
    return detailOf(within(await inWorkspace(member(req), workspaceId)), id);
  });

  app.post("/workspaces/:workspaceId/call-lists/:id/start", async (req): Promise<CallListDetail> => {
    const { workspaceId, id } = listParams.parse(req.params);
    const scope = within(await inWorkspace(admin(req), workspaceId));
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
  });

  app.post("/workspaces/:workspaceId/call-lists/:id/pause", async (req): Promise<CallListDetail> => {
    const { workspaceId, id } = listParams.parse(req.params);
    const scope = within(await inWorkspace(admin(req), workspaceId));
    await transition(scope, id, ["RUNNING"], "PAUSED", { pauseReason: null });
    return detailOf(scope, id);
  });

  app.post("/workspaces/:workspaceId/call-lists/:id/cancel", async (req): Promise<CallListDetail> => {
    const { workspaceId, id } = listParams.parse(req.params);
    const scope = within(await inWorkspace(admin(req), workspaceId));
    await transition(scope, id, ["DRAFT", "RUNNING", "PAUSED"], "CANCELED");
    return detailOf(scope, id);
  });

  // Not-reached and failed rows go back in the queue; a completed list runs again.
  app.post("/workspaces/:workspaceId/call-lists/:id/retry", async (req): Promise<CallListDetail> => {
    const { workspaceId, id } = listParams.parse(req.params);
    const scope = within(await inWorkspace(admin(req), workspaceId));
    const list = await findList(scope, id);
    if (list.status === "CANCELED") throw httpError(409, "A canceled list cannot run again");
    await prisma.$transaction([
      prisma.callListEntry.updateMany({ where: { callListId: id, status: { in: ["NOT_REACHED", "FAILED"] } }, data: { status: "PENDING", error: null, claimedAt: null, retryAt: null } }),
      prisma.callList.updateMany({ where: { id, status: "COMPLETED" }, data: { status: "RUNNING", completedAt: null } }),
    ]);
    return detailOf(scope, id);
  });

  // The list and its rows go; the calls it placed stay in the call log.
  app.delete("/workspaces/:workspaceId/call-lists/:id", async (req, reply) => {
    const { workspaceId, id } = listParams.parse(req.params);
    const scope = within(await inWorkspace(admin(req), workspaceId));
    await findList(scope, id);
    const { count } = await prisma.callList.deleteMany({ where: { id, ...scope, status: { not: "RUNNING" } } });
    if (count === 0) throw httpError(409, "Pause or cancel the list before deleting it");
    return reply.code(204).send();
  });
}

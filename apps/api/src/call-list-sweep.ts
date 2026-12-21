// The call-list sweep (every minute): settles rows whose calls ended, then dials the next rows of each running list,
// inside the employee's working hours and under the list's caps (per number in flight and per day, per list, budget).
// Each row is claimed before dialing, so two sweeps or instances never dial one row twice.
import { prisma } from "@workforce/database";
import { bestRetryAt, isWithinWorkingHours, retryDelay, type ConnectCell, type WorkingHours } from "@workforce/shared";
import { answeredCallsTo, invalidNumbersIn, listSpendUsd, publishedHours } from "./call-lists.ts";

const NO_RESULT_MS = 45 * 60_000;
const STALE_CLAIM_MS = 10 * 60_000;
/** Reached rows whose call was analyzed this recently are checked for their lead status (callback, no conversation, wrong number). */
const FOLLOW_UP_MS = 60 * 60_000;
/** The soonest a "call me back" lead is called again. */
const CALLBACK_AFTER_MS = 18 * 3_600_000;
const MAX_RESCHEDULES = 2;
export const NO_LIST_NUMBERS = "None of this list's numbers belong to the employee any more";
export const BUDGET_REACHED = "This list reached its budget: raise it to keep calling";
const ENDED = ["COMPLETED", "BUSY", "NO_ANSWER", "FAILED", "CANCELED"];
// Provider errors that mean the number itself is wrong (never worth dialing again from any list).
const INVALID_ERROR = /invalid (phone )?number|not a valid|unallocated|does not exist|not in service|invalid 'to'|invalid destination/i;

type Tenant = { organizationId: string; workspaceId: string };
export type PlaceFn = (
  scope: Tenant & { createdBy: null; idempotencyKey: string },
  employeeId: string,
  body: { to: string; phoneNumberId?: string; context: Record<string, string> },
) => Promise<{ id: string }>;
type Log = { error: (obj: unknown, msg: string) => void; warn?: (obj: unknown, msg: string) => void };
export type SweepOptions = { now?: Date; /** Billed price of a call minute (with the markup); null: no budget is enforced. */ minutePriceUsd?: number | null };
type ListRow = Awaited<ReturnType<typeof prisma.callList.findFirstOrThrow>>;
type Data = { status: string; error: string | null; reason: string | null; retryAt?: Date; rescheduled?: number };

/** What a row's call came to, and why it did not connect. */
function outcomeOf(call: { status: string; durationSec: number | null; error: string | null; endReason: string | null }) {
  if (call.endReason === "message_left") return { status: "MESSAGE_LEFT", error: null, reason: null };
  if (call.endReason === "voicemail") return { status: "NOT_REACHED", error: null, reason: "voicemail" };
  if (call.status === "COMPLETED" && (call.durationSec ?? 0) > 0) return { status: "REACHED", error: null, reason: null };
  if (call.status === "FAILED") return { status: "FAILED", error: call.error ?? "The call failed", reason: null };
  return { status: "NOT_REACHED", error: null, reason: call.status === "BUSY" ? "busy" : call.status === "NO_ANSWER" ? "no_answer" : null };
}

/** Errors that would fail every row the same way (plan limit, suspension, unpublished, no number) pause the list instead. */
const pausesList = (err: unknown) => [400, 402, 409].includes((err as { statusCode?: number }).statusCode ?? 0);

/** The organization's outbound connect rate per weekday and hour (last 30 days), in `timezone`. */
async function connectCells(organizationId: string, timezone: string, now: Date): Promise<ConnectCell[]> {
  return prisma.$queryRaw<ConnectCell[]>`
    SELECT extract(isodow FROM l.placed)::int AS weekday, extract(hour FROM l.placed)::int AS hour,
           count(*)::int AS calls, count(*) FILTER (WHERE c.status = 'COMPLETED' AND coalesce(c."durationSec", 0) > 0)::int AS connected
    FROM "Call" c CROSS JOIN LATERAL (SELECT c."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${timezone} AS placed) l
    WHERE c."organizationId" = ${organizationId} AND c.direction = 'OUTBOUND' AND c."createdAt" >= ${new Date(now.getTime() - 30 * 86_400_000)}
    GROUP BY 1, 2`;
}

/** The retry time for a list: `earliest`, or the best hour after it when the list asks for that. */
function retryTimer(list: ListRow, now: Date) {
  let hours: WorkingHours | null | undefined;
  let cells: ConnectCell[] | undefined;
  return async (earliest: Date) => {
    if (!list.bestTimeRetry) return earliest;
    hours ??= (list.window as WorkingHours | null) ?? (await publishedHours(list.employeeId));
    if (!hours) return earliest;
    cells ??= await connectCells(list.organizationId, hours.timezone, now);
    return bestRetryAt(earliest, cells, hours);
  };
}

/** Remembers a number as invalid for the whole organization (every list skips it from now on). */
const markInvalid = (organizationId: string, phone: string, reason: string, callId: string | null) =>
  prisma.invalidNumber.upsert({ where: { organizationId_phone: { organizationId, phone } }, create: { organizationId, phone, reason, callId }, update: {} });

async function settle(list: ListRow, now: Date) {
  const calling = await prisma.callListEntry.findMany({
    where: { callListId: list.id, status: "CALLING" },
    select: { id: true, phone: true, callId: true, claimedAt: true, placedAt: true, attempts: true, call: { select: { status: true, durationSec: true, error: true, endReason: true } } },
  });
  const retryAt = retryTimer(list, now);
  for (const e of calling) {
    let data: Data | null = null;
    if (e.call && ENDED.includes(e.call.status)) {
      data = outcomeOf(e.call);
      if (e.call.status === "FAILED" && INVALID_ERROR.test(e.call.error ?? "")) await markInvalid(list.organizationId, e.phone, "invalid", e.callId);
    } else if (e.callId && e.placedAt && now.getTime() - e.placedAt.getTime() > NO_RESULT_MS) data = { status: "NOT_REACHED", error: "No result from the provider", reason: "no_result" };
    else if (!e.callId && e.claimedAt && now.getTime() - e.claimedAt.getTime() > STALE_CLAIM_MS) data = { status: "FAILED", error: "Stopped while dialing", reason: null };
    if (!data) continue;
    // Not reached with tries left: wait, then dial again.
    if (data.status === "NOT_REACHED" && e.attempts < list.maxAttempts)
      data = { ...data, status: "PENDING", retryAt: await retryAt(new Date(now.getTime() + retryDelay(list, e.attempts) * 60_000)) };
    await prisma.callListEntry.updateMany({ where: { id: e.id, status: "CALLING" }, data });
  }
}

/**
 * The lead status arrives with the post-call analysis, after the row settled as reached. Then: a wrong number is
 * skipped by every list, "no conversation" counts as not reached (when the list says so), and "call me later" puts
 * the row back the next day, unless the employee booked a callback in that call. A finished list runs again for it.
 */
async function followUp(list: ListRow, now: Date) {
  const statuses = ["wrong_number", ...(list.retryNoConversation ? ["no_conversation"] : []), ...(list.rescheduleCallbacks ? ["callback"] : [])];
  const reached = await prisma.callListEntry.findMany({
    where: { callListId: list.id, status: "REACHED", call: { leadStatus: { in: statuses }, analyzedAt: { gte: new Date(now.getTime() - FOLLOW_UP_MS) } } },
    select: { id: true, phone: true, callId: true, placedAt: true, attempts: true, rescheduled: true, call: { select: { leadStatus: true } } },
  });
  const retryAt = retryTimer(list, now);
  let requeued = false;
  for (const e of reached) {
    let data: Data | null = null;
    const lead = e.call?.leadStatus;
    if (lead === "wrong_number") {
      if (!(await prisma.invalidNumber.findUnique({ where: { organizationId_phone: { organizationId: list.organizationId, phone: e.phone } } })))
        await markInvalid(list.organizationId, e.phone, "wrong_number", e.callId);
    } else if (lead === "no_conversation") {
      data =
        e.attempts < list.maxAttempts
          ? { status: "PENDING", error: null, reason: "no_conversation", retryAt: await retryAt(new Date(now.getTime() + retryDelay(list, e.attempts) * 60_000)) }
          : { status: "NOT_REACHED", error: null, reason: "no_conversation" };
    } else if (lead === "callback" && e.rescheduled < MAX_RESCHEDULES) {
      const booked = await prisma.calendarEvent.count({ where: { organizationId: list.organizationId, callbackPhone: e.phone, canceledAt: null, createdAt: { gte: e.placedAt ?? now } } });
      if (booked === 0) data = { status: "PENDING", error: null, reason: "callback", rescheduled: e.rescheduled + 1, retryAt: await retryAt(new Date(now.getTime() + CALLBACK_AFTER_MS)) };
    }
    if (!data) continue;
    const { count } = await prisma.callListEntry.updateMany({ where: { id: e.id, status: "REACHED" }, data });
    requeued ||= count > 0 && data.status === "PENDING";
  }
  if (requeued) await prisma.callList.updateMany({ where: { id: list.id, status: "COMPLETED" }, data: { status: "RUNNING", completedAt: null } });
}

export async function runCallLists(place: PlaceFn, log: Log, { now = new Date(), minutePriceUsd = null }: SweepOptions = {}): Promise<{ placed: number }> {
  let placed = 0;
  // Calls in flight finish after a pause or cancel too: settle every list with one, not only running lists.
  const busy = await prisma.callList.findMany({ where: { entries: { some: { status: "CALLING" } } } });
  for (const list of busy) {
    try {
      await settle(list, now);
    } catch (err) {
      log.error({ err, callListId: list.id }, "Call list settle failed");
    }
  }
  // Lists that may have reached rows awaiting their lead status: running, or finished in the last hour.
  const recent = await prisma.callList.findMany({ where: { OR: [{ status: "RUNNING" }, { status: "COMPLETED", completedAt: { gte: new Date(now.getTime() - FOLLOW_UP_MS) } }] } });
  for (const list of recent) {
    try {
      await followUp(list, now);
    } catch (err) {
      log.error({ err, callListId: list.id }, "Call list follow-up failed");
    }
  }
  const lists = await prisma.callList.findMany({ where: { status: "RUNNING" }, orderBy: { createdAt: "asc" } });
  for (const list of lists) {
    try {
      const hours = (list.window as WorkingHours | null) ?? (await publishedHours(list.employeeId));
      if (hours && !isWithinWorkingHours(hours, now)) continue;

      // Only numbers that still belong to the employee are used; with none left a person must fix the list.
      const scope = { organizationId: list.organizationId, workspaceId: list.workspaceId };
      const owned = await prisma.phoneNumber.findMany({ where: { employeeId: list.employeeId, ...scope, id: { in: list.phoneNumberIds }, OR: [{ via: "account" }, { verifiedAt: { not: null } }] }, orderBy: { createdAt: "asc" }, select: { id: true, number: true } });
      if (owned.length === 0) {
        await prisma.callList.updateMany({ where: { id: list.id, status: "RUNNING" }, data: { status: "PAUSED", pauseReason: NO_LIST_NUMBERS } });
        log.warn?.({ callListId: list.id }, "Call list paused");
        continue;
      }
      if (list.budgetUsd !== null && minutePriceUsd !== null && (await listSpendUsd(list.organizationId, [list.id], minutePriceUsd)).get(list.id)! >= list.budgetUsd) {
        await prisma.callList.updateMany({ where: { id: list.id, status: "RUNNING" }, data: { status: "PAUSED", pauseReason: BUDGET_REACHED } });
        log.warn?.({ callListId: list.id }, "Call list paused");
        continue;
      }
      // shortcut: two sweeps at the same moment can each take the free slots and briefly exceed the cap (never a row twice); claim slots in one statement if that matters
      const numbers = owned.map((n) => ({ ...n, inFlight: 0, lastAt: 0, today: 0 }));
      const dayAgo = new Date(now.getTime() - 86_400_000);
      const [calling, lastPlaced, listInFlight, today] = await Promise.all([
        prisma.callListEntry.findMany({ where: { ...scope, status: "CALLING", callList: { status: "RUNNING" }, call: { from: { in: owned.map((n) => n.number) } } }, select: { call: { select: { from: true } } } }),
        prisma.callListEntry.findMany({ where: { ...scope, placedAt: { not: null }, call: { from: { in: owned.map((n) => n.number) } } }, orderBy: { placedAt: "desc" }, take: 200, select: { placedAt: true, call: { select: { from: true } } } }),
        list.maxInFlight === null ? 0 : prisma.callListEntry.count({ where: { callListId: list.id, status: "CALLING" } }),
        // Spam-risk spreading: every call from the number counts, from any list or source.
        list.dailyCapPerNumber === null
          ? []
          : prisma.call.groupBy({ by: ["from"], where: { organizationId: list.organizationId, direction: "OUTBOUND", from: { in: owned.map((n) => n.number) }, createdAt: { gte: dayAgo } }, _count: { _all: true } }),
      ]);
      for (const n of numbers) {
        n.inFlight = calling.filter((e) => e.call?.from === n.number).length;
        n.lastAt = lastPlaced.find((e) => e.call?.from === n.number)?.placedAt?.getTime() ?? 0;
        n.today = today.find((t) => t.from === n.number)?._count._all ?? 0;
      }
      const capped = (n: (typeof numbers)[number]) => list.dailyCapPerNumber !== null && n.today >= list.dailyCapPerNumber;
      // The free number with the fewest calls in flight, then the one used longest ago.
      const pick = () =>
        numbers.filter((n) => n.inFlight < list.maxConcurrent && !capped(n)).sort((a, b) => a.inFlight - b.inFlight || a.lastAt - b.lastAt)[0];
      const perNumber = numbers.reduce((sum, n) => sum + (capped(n) ? 0 : Math.min(Math.max(0, list.maxConcurrent - n.inFlight), list.dailyCapPerNumber === null ? Infinity : list.dailyCapPerNumber - n.today)), 0);
      const free = Math.min(perNumber, list.maxInFlight === null ? Infinity : Math.max(0, list.maxInFlight - listInFlight));
      const next =
        free > 0
          ? await prisma.callListEntry.findMany({
              where: { callListId: list.id, status: "PENDING", OR: [{ retryAt: null }, { retryAt: { lte: now } }] },
              orderBy: [{ retryAt: { sort: "asc", nulls: "first" } }, { row: "asc" }],
              take: free,
            })
          : [];

      const invalid = await invalidNumbersIn(list.organizationId, next.map((e) => e.phone));
      for (const entry of next) {
        // Found invalid or wrong in another list since this one was made.
        if (invalid.has(entry.phone)) {
          await prisma.callListEntry.updateMany({ where: { id: entry.id, status: "PENDING" }, data: { status: "SKIPPED", skipReason: "invalid_number" } });
          continue;
        }
        // Another list may have reached this number since the list was made; this list's own calls never count.
        const previous = list.skipCalledWithinDays ? (await answeredCallsTo(scope, [entry.phone], list.skipCalledWithinDays, list.id, now)).get(entry.phone) : undefined;
        if (previous) {
          await prisma.callListEntry.updateMany({ where: { id: entry.id, status: "PENDING" }, data: { status: "SKIPPED", skipReason: "called_before", previousCallId: previous.id } });
          continue;
        }
        const number = pick();
        if (!number) break;
        const attempts = entry.attempts + 1;
        const claimed = await prisma.callListEntry.updateMany({ where: { id: entry.id, status: "PENDING" }, data: { status: "CALLING", claimedAt: now, attempts, error: null, retryAt: null } });
        if (claimed.count === 0) continue;
        const context = Object.fromEntries(
          Object.entries({ customer_name: entry.name, location: entry.location, budget: entry.budget, ...(entry.data as Record<string, string> | null) }).filter(
            (kv): kv is [string, string] => typeof kv[1] === "string" && kv[1] !== "",
          ),
        );
        try {
          const call = await place({ ...scope, createdBy: null, idempotencyKey: `calllist:${entry.id}:${attempts}` }, list.employeeId, {
            to: entry.phone,
            phoneNumberId: number.id,
            context,
          });
          await prisma.callListEntry.update({ where: { id: entry.id }, data: { callId: call.id, placedAt: now } });
          number.inFlight++;
          number.today++;
          number.lastAt = now.getTime();
          placed++;
        } catch (err) {
          const message = err instanceof Error ? err.message : "The call could not be placed";
          // Every line of the plan is in use: the row waits for the next round.
          if ((err as { statusCode?: number }).statusCode === 429) {
            await prisma.callListEntry.update({ where: { id: entry.id }, data: { status: "PENDING", claimedAt: null, attempts: entry.attempts, retryAt: entry.retryAt } });
            break;
          }
          if (pausesList(err)) {
            // The row goes back untouched; the list waits for a person to fix the cause and resume it.
            await prisma.callListEntry.update({ where: { id: entry.id }, data: { status: "PENDING", claimedAt: null, attempts: entry.attempts, retryAt: entry.retryAt } });
            await prisma.callList.updateMany({ where: { id: list.id, status: "RUNNING" }, data: { status: "PAUSED", pauseReason: message } });
            log.warn?.({ err, callListId: list.id }, "Call list paused");
            break;
          }
          await prisma.callListEntry.update({ where: { id: entry.id }, data: { status: "FAILED", error: message } });
        }
      }

      const open = await prisma.callListEntry.count({ where: { callListId: list.id, status: { in: ["PENDING", "CALLING"] } } });
      if (open === 0) await prisma.callList.updateMany({ where: { id: list.id, status: "RUNNING" }, data: { status: "COMPLETED", completedAt: now } });
    } catch (err) {
      log.error({ err, callListId: list.id }, "Call list sweep failed");
    }
  }
  return { placed };
}

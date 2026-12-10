// The call-list sweep (every minute): settles rows whose calls ended, then dials the next rows of each running list,
// inside the employee's working hours and under the list's cap of calls in flight on its number. Each row is claimed
// before dialing, so two sweeps or instances never dial one row twice.
import { prisma } from "@workforce/database";
import { isWithinWorkingHours, type WorkingHours } from "@workforce/shared";
import { answeredCallsTo, publishedHours } from "./call-lists.ts";

const NO_RESULT_MS = 45 * 60_000;
const STALE_CLAIM_MS = 10 * 60_000;
export const NO_LIST_NUMBERS = "None of this list's numbers belong to the employee any more";
const ENDED = ["COMPLETED", "BUSY", "NO_ANSWER", "FAILED", "CANCELED"];

type Tenant = { organizationId: string; workspaceId: string };
export type PlaceFn = (
  scope: Tenant & { createdBy: null; idempotencyKey: string },
  employeeId: string,
  body: { to: string; phoneNumberId?: string; context: Record<string, string> },
) => Promise<{ id: string }>;
type Log = { error: (obj: unknown, msg: string) => void; warn?: (obj: unknown, msg: string) => void };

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

async function settle(list: { id: string; maxAttempts: number; retryAfterMinutes: number }, now: Date) {
  const calling = await prisma.callListEntry.findMany({
    where: { callListId: list.id, status: "CALLING" },
    select: { id: true, callId: true, claimedAt: true, placedAt: true, attempts: true, call: { select: { status: true, durationSec: true, error: true, endReason: true } } },
  });
  for (const e of calling) {
    type Data = { status: string; error: string | null; reason: string | null; retryAt?: Date };
    let data: Data | null = null;
    if (e.call && ENDED.includes(e.call.status)) data = outcomeOf(e.call);
    else if (e.callId && e.placedAt && now.getTime() - e.placedAt.getTime() > NO_RESULT_MS) data = { status: "NOT_REACHED", error: "No result from the provider", reason: "no_result" };
    else if (!e.callId && e.claimedAt && now.getTime() - e.claimedAt.getTime() > STALE_CLAIM_MS) data = { status: "FAILED", error: "Stopped while dialing", reason: null };
    if (!data) continue;
    // Not reached with tries left: wait, then dial again.
    if (data.status === "NOT_REACHED" && e.attempts < list.maxAttempts) data = { ...data, status: "PENDING", retryAt: new Date(now.getTime() + list.retryAfterMinutes * 60_000) };
    await prisma.callListEntry.updateMany({ where: { id: e.id, status: "CALLING" }, data });
  }
}

export async function runCallLists(place: PlaceFn, log: Log, now = new Date()): Promise<{ placed: number }> {
  let placed = 0;
  // Calls in flight finish after a pause or cancel too: settle every list with one, not only running lists.
  const busy = await prisma.callList.findMany({ where: { entries: { some: { status: "CALLING" } } }, select: { id: true, maxAttempts: true, retryAfterMinutes: true } });
  for (const list of busy) {
    try {
      await settle(list, now);
    } catch (err) {
      log.error({ err, callListId: list.id }, "Call list settle failed");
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
      // shortcut: two sweeps at the same moment can each take the free slots and briefly exceed the cap (never a row twice); claim slots in one statement if that matters
      const numbers = owned.map((n) => ({ ...n, inFlight: 0, lastAt: 0 }));
      const [calling, lastPlaced] = await Promise.all([
        prisma.callListEntry.findMany({ where: { ...scope, status: "CALLING", callList: { status: "RUNNING" }, call: { from: { in: owned.map((n) => n.number) } } }, select: { call: { select: { from: true } } } }),
        prisma.callListEntry.findMany({ where: { ...scope, placedAt: { not: null }, call: { from: { in: owned.map((n) => n.number) } } }, orderBy: { placedAt: "desc" }, take: 200, select: { placedAt: true, call: { select: { from: true } } } }),
      ]);
      for (const n of numbers) {
        n.inFlight = calling.filter((e) => e.call?.from === n.number).length;
        n.lastAt = lastPlaced.find((e) => e.call?.from === n.number)?.placedAt?.getTime() ?? 0;
      }
      // The free number with the fewest calls in flight, then the one used longest ago.
      const pick = () =>
        numbers.filter((n) => n.inFlight < list.maxConcurrent).sort((a, b) => a.inFlight - b.inFlight || a.lastAt - b.lastAt)[0];
      const free = numbers.reduce((sum, n) => sum + Math.max(0, list.maxConcurrent - n.inFlight), 0);
      const next =
        free > 0
          ? await prisma.callListEntry.findMany({
              where: { callListId: list.id, status: "PENDING", OR: [{ retryAt: null }, { retryAt: { lte: now } }] },
              orderBy: [{ retryAt: { sort: "asc", nulls: "first" } }, { row: "asc" }],
              take: free,
            })
          : [];

      for (const entry of next) {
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
          Object.entries({ customer_name: entry.name, location: entry.location, budget: entry.budget }).filter((kv): kv is [string, string] => !!kv[1]),
        );
        try {
          const call = await place({ ...scope, createdBy: null, idempotencyKey: `calllist:${entry.id}:${attempts}` }, list.employeeId, {
            to: entry.phone,
            phoneNumberId: number.id,
            context,
          });
          await prisma.callListEntry.update({ where: { id: entry.id }, data: { callId: call.id, placedAt: now } });
          number.inFlight++;
          number.lastAt = now.getTime();
          placed++;
        } catch (err) {
          const message = err instanceof Error ? err.message : "The call could not be placed";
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

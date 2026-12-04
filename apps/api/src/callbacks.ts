// The callback sweep: places the calls schedule_callback booked. Each row is claimed before dialing, so two
// sweeps or instances never place one twice; a call that cannot be placed is marked failed, never retried.
import { prisma } from "@workforce/database";

const WINDOW_MS = 30 * 60_000;

type Place = (
  scope: { organizationId: string; workspaceId: string; createdBy: null; idempotencyKey: string },
  employeeId: string,
  body: { to: string; phoneNumberId?: string; greeting: string },
) => Promise<{ id: string }>;

export async function placeDueCallbacks(place: Place, log: { error: (obj: unknown, msg: string) => void; warn?: (obj: unknown, msg: string) => void }, now = new Date()) {
  const open = { callbackPhone: { not: null }, callbackStatus: null, canceledAt: null };
  // Too late to be a callback any more (the process was down): missed, not placed hours late.
  const missed = await prisma.calendarEvent.updateMany({ where: { ...open, startsAt: { lte: new Date(now.getTime() - WINDOW_MS) } }, data: { callbackStatus: "failed" } });
  if (missed.count > 0) log.warn?.({ count: missed.count }, "Callbacks missed their window and were marked failed");
  const due = await prisma.calendarEvent.findMany({ where: { ...open, startsAt: { lte: now } }, orderBy: { startsAt: "asc" }, take: 50 });
  let placed = 0;
  for (const e of due) {
    const claimed = await prisma.calendarEvent.updateMany({ where: { id: e.id, callbackStatus: null, canceledAt: null }, data: { callbackStatus: "placed" } });
    if (claimed.count === 0 || !e.callbackPhone) continue;
    try {
      const permission = await prisma.toolPermission.findUnique({ where: { employeeId_tool: { employeeId: e.employeeId, tool: "schedule_callback" } } });
      const phoneNumberId = (permission?.config as { phoneNumberId?: string } | null)?.phoneNumberId;
      const call = await place(
        { organizationId: e.organizationId, workspaceId: e.workspaceId, createdBy: null, idempotencyKey: `callback:${e.id}` },
        e.employeeId,
        { to: e.callbackPhone, ...(phoneNumberId && { phoneNumberId }), greeting: "Hi, this is {name}, calling you back as promised." },
      );
      await prisma.calendarEvent.update({ where: { id: e.id }, data: { callbackCallId: call.id } });
      placed++;
    } catch (err) {
      await prisma.calendarEvent.update({ where: { id: e.id }, data: { callbackStatus: "failed" } });
      log.error({ err, eventId: e.id }, "Callback could not be placed");
    }
  }
  return placed;
}

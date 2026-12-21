// Workflows whose trigger is "on a schedule": a minute sweep starts each one when its time comes. Each run has a fixed id
// (workflow + due time), so two API processes, or a sweep run twice, never start it twice. A run missed for longer than
// CATCH_UP (the API was down) is skipped, not started late.
import { prisma } from "@workforce/database";
import { nodeConfigSchemas, workflowDefinitionSchema } from "@workforce/shared";
import { localTime, zonedTime } from "@workforce/tools";
import type { WorkflowEngine } from "@workforce/workflows";
import type { FastifyBaseLogger } from "fastify";
import type { z } from "zod";

const CATCH_UP_MS = 15 * 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** getUTCDay order. */
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

type Schedule = Pick<z.output<typeof nodeConfigSchemas.trigger>, "every" | "time" | "day" | "timezone">;

/** The latest time the schedule fell due at or before `now`; null if none in the last 8 days (cannot happen for valid ones). */
export function lastDue(s: Schedule, now: Date): Date | null {
  const [today, clock] = localTime(now, s.timezone).split(" ") as [string, string];
  if (s.every === "hour") {
    // This hour's minute, else the previous hour's (as instants, so a 30-minute zone offset is kept).
    const at = zonedTime(today, `${clock.slice(0, 2)}:${s.time.slice(3)}`, s.timezone);
    if (!at) return null; // a time skipped by daylight saving: the next hour is due
    return at <= now ? at : new Date(at.getTime() - HOUR_MS);
  }
  for (let back = 0; back <= 7; back++) {
    const date = new Date(Date.parse(`${today}T00:00:00Z`) - back * DAY_MS).toISOString().slice(0, 10);
    if (s.every === "week" && WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] !== s.day) continue;
    const at = zonedTime(date, s.time, s.timezone);
    if (at && at <= now) return at;
  }
  return null;
}

/**
 * Starts every scheduled workflow that fell due in the last CATCH_UP_MS and has not run for that time. Without
 * `organizationId` (the server's sweep): every organization but the test suite's. Returns how many started.
 */
export async function startScheduledWorkflows(
  engine: Pick<WorkflowEngine, "start">,
  log: FastifyBaseLogger,
  { now = new Date(), organizationId }: { now?: Date; organizationId?: string } = {},
) {
  const workflows = await prisma.workflow.findMany({
    where: {
      status: "ACTIVE",
      deletedAt: null,
      ...(organizationId ? { organizationId } : { NOT: { organizationId: { startsWith: "org_test_" } } }),
      // jsonb @>: a node in the published definition is a schedule trigger.
      publishedVersion: { is: { definition: { path: ["nodes"], array_contains: [{ type: "trigger", config: { kind: "schedule" } }] } } },
    },
    select: { id: true, organizationId: true, workspaceId: true, publishedVersion: { select: { definition: true } } },
  });
  let started = 0;
  for (const w of workflows) {
    const trigger = workflowDefinitionSchema.safeParse(w.publishedVersion?.definition).data?.nodes.find((n) => n.type === "trigger");
    const config = trigger && nodeConfigSchemas.trigger.safeParse(trigger.config).data;
    if (config?.kind !== "schedule") continue;
    const due = lastDue(config, now);
    if (!due || now.getTime() - due.getTime() > CATCH_UP_MS) continue;
    try {
      await engine.start({ organizationId: w.organizationId, workspaceId: w.workspaceId }, w.id, { scheduledFor: due.toISOString() }, "schedule", `sched_${w.id}_${due.getTime()}`);
      started++;
    } catch (err) {
      if ((err as { code?: string }).code === "P2002") continue; // already started for this time
      log.warn({ err, workflowId: w.id }, "A scheduled workflow could not start");
    }
  }
  return started;
}

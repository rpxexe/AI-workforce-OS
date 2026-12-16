// How well calls from each number get answered: a falling answer rate is the first sign of a number marked as spam.
import { prisma } from "@workforce/database";
import { numberHealth, NUMBER_HEALTH_DAYS, type NumberHealth } from "@workforce/shared";

/** The health of each number, from the organization's AI calls of the last 30 days that rang (not failed, not canceled). */
export async function healthOf(organizationId: string, numbers: string[], now = new Date()): Promise<Map<string, NumberHealth>> {
  const rows =
    numbers.length === 0
      ? []
      : await prisma.call.findMany({
          where: {
            organizationId,
            from: { in: numbers },
            direction: "OUTBOUND",
            // A bridge call counts as answered once the salesperson picks up, which says nothing about the number.
            mode: "ai",
            status: { in: ["COMPLETED", "BUSY", "NO_ANSWER"] },
            createdAt: { gte: new Date(now.getTime() - NUMBER_HEALTH_DAYS * 86_400_000) },
          },
          select: { from: true, status: true, durationSec: true, answeredBy: true },
          orderBy: { createdAt: "desc" },
          take: 20_000, // shortcut: newest 20,000 calls over all numbers, count in SQL when a workspace calls more
        });
  const tally = new Map(numbers.map((n) => [n, { calls: 0, answered: 0 }]));
  for (const r of rows) {
    const t = tally.get(r.from)!;
    t.calls++;
    if (r.status === "COMPLETED" && (r.durationSec ?? 0) > 0 && r.answeredBy !== "machine") t.answered++;
  }
  return new Map([...tally].map(([n, t]) => [n, numberHealth(t.calls, t.answered)]));
}

// Plans, billing periods, usage from the ledger, and plan limits. Stripe is not known here: subscriptions arrive
// as plan + status + period through `applySubscription`, written by the webhook route.
import { prisma } from "@workforce/database";
import { LIMIT_LABELS, PLANS, USAGE_KINDS, type LimitKey, type LimitUsage, type PlanId, type PlanLimits, type UsageKind, type UsageLimiter, type UsageSummary } from "@workforce/shared";
import type { FastifyBaseLogger } from "fastify";
import { SUSPENDED_MESSAGE, suspended } from "../suspension.ts";
import { meter, type MeterConfig } from "./meter.ts";
import { WALLET_EMPTY, type Wallet } from "./wallet.ts";

/** Subscription states in which the paid plan applies; anything else falls back to Free. */
const PAYING = ["active", "trialing", "past_due"];
/** A limit check meters this far back first, so what the organization just did counts. */
const HOT_WINDOW_MS = 15 * 60_000;
/** Reads that show usage meter this far back; the sweep has covered anything older. */
const READ_WINDOW_MS = 3 * 86_400_000;

const LEDGER_KIND: Partial<Record<LimitKey, UsageKind>> = {
  conversations: "conversation",
  messages: "message",
  voiceMinutes: "voice_minutes",
  toolCalls: "tool_call",
};

type Account = Awaited<ReturnType<typeof prisma.billingAccount.findUniqueOrThrow>>;

export type BillingService = ReturnType<typeof billingService>;

/**
 * What an empty wallet refuses: starting a call, AI replies, tools and broadcasts (all ask about spend), uploads and voice clones. A
 * call in progress does not ask about spend, so it finishes.
 */
const COSTS_MONEY: LimitKey[] = ["voiceMinutes", "aiUsageUsd", "storageMb", "voiceClones"];
/** A call older than this that never ended is a lost webhook, not a call. */
const CALL_AT_MOST_MS = 2 * 3_600_000;

/** What a customer sees while an owner has paused AI answers. */
export const PAUSED_MESSAGE = "AI answers are paused for a short time. Try again soon.";

/** `enforced`: limits apply (payments configured, or asked for). `wallet`: usage is prepaid; null: billed later through Stripe. `paused`: an owner stopped AI answers everywhere. */
export function billingService(config: MeterConfig & { enforced: boolean; paused?: () => boolean; wallet?: Wallet | null }, log: FastifyBaseLogger) {
  /** The organization's billing account, created on first use (Free). */
  async function account(organizationId: string): Promise<Account> {
    await prisma.billingAccount.createMany({ data: [{ organizationId }], skipDuplicates: true });
    return prisma.billingAccount.findUniqueOrThrow({ where: { organizationId } });
  }

  const planOf = (a: Account): PlanId => (PAYING.includes(a.status) && a.plan in PLANS ? (a.plan as PlanId) : "free");

  /** A platform admin's custom limits (Phase 19), each in place of the plan's value. */
  const overridesOf = async (organizationId: string) =>
    ((await prisma.organization.findUnique({ where: { id: organizationId }, select: { limitOverrides: true } }))?.limitOverrides ?? {}) as Partial<PlanLimits>;

  /** The subscription's current period; without one (or outside it), the calendar month in UTC. */
  function periodOf(a: Account, now = new Date()) {
    if (a.currentPeriodStart && a.currentPeriodEnd && a.currentPeriodStart <= now && now < a.currentPeriodEnd)
      return { start: a.currentPeriodStart, end: a.currentPeriodEnd };
    return { start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)), end: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)) };
  }

  const meterSince = (organizationId: string | null, since: Date) => meter(organizationId, since, config);

  /** Ledger totals per kind in [from, to). */
  async function ledger(organizationId: string, from: Date, to: Date) {
    const rows = await prisma.usageEvent.groupBy({
      by: ["kind"],
      where: { organizationId, occurredAt: { gte: from, lt: to } },
      _sum: { quantity: true, amountUsd: true, costUsd: true },
      _count: { _all: true },
    });
    const unpriced = await prisma.usageEvent.count({
      where: { organizationId, occurredAt: { gte: from, lt: to }, kind: { in: ["provider", "voice_minutes"] }, amountUsd: null },
    });
    return {
      byKind: new Map(rows.map((r) => [r.kind as UsageKind, { quantity: r._sum.quantity ?? 0, events: r._count._all }])),
      amountUsd: rows.reduce((s, r) => s + (r._sum.amountUsd ?? 0), 0),
      costUsd: rows.reduce((s, r) => s + (r._sum.costUsd ?? 0), 0),
      unpriced,
    };
  }

  /** What the organization has used of each limit now: state limits counted live, usage limits from the ledger this period. */
  async function used(organizationId: string, keys: readonly LimitKey[], period: { start: Date; end: Date }) {
    const totals = keys.some((k) => LEDGER_KIND[k] || k === "aiUsageUsd") ? await ledger(organizationId, period.start, period.end) : null;
    const out = {} as Record<LimitKey, number>;
    for (const key of keys) {
      if (key === "employees") out[key] = await prisma.aiEmployee.count({ where: { organizationId, status: { not: "ARCHIVED" } } });
      else if (key === "voiceClones") out[key] = await prisma.voiceClone.count({ where: { organizationId, connectionId: null } });
      else if (key === "storageMb") {
        const { _sum } = await prisma.knowledgeDocument.aggregate({ where: { organizationId }, _sum: { sizeBytes: true } });
        out[key] = (_sum.sizeBytes ?? 0) / 1_048_576;
      } else if (key === "concurrentCalls")
        out[key] = await prisma.call.count({ where: { organizationId, status: { in: ["QUEUED", "RINGING", "IN_PROGRESS"] }, createdAt: { gte: new Date(Date.now() - CALL_AT_MOST_MS) } } });
      else if (key === "aiUsageUsd") out[key] = totals!.amountUsd;
      else out[key] = totals!.byKind.get(LEDGER_KIND[key]!)?.quantity ?? 0;
    }
    return out;
  }

  /** Every limit with its current use, after metering the period so far. */
  async function limits(organizationId: string): Promise<{ custom: Partial<PlanLimits>; account: Account; plan: PlanId; period: { start: Date; end: Date }; limits: LimitUsage[] }> {
    const a = await account(organizationId);
    const period = periodOf(a);
    await meterSince(organizationId, new Date(Math.max(period.start.getTime(), Date.now() - READ_WINDOW_MS)));
    const plan = planOf(a);
    const custom = await overridesOf(organizationId);
    // With a wallet the balance is the cap on spend, unless a platform admin set one.
    const keys = (Object.keys(PLANS[plan].limits) as LimitKey[]).filter((k) => k !== "aiUsageUsd" || !config.wallet || k in custom);
    const use = await used(organizationId, keys, period);
    const max = { ...PLANS[plan].limits, ...custom };
    return { custom, account: a, plan, period, limits: keys.map((key) => ({ key, label: LIMIT_LABELS[key], used: use[key], limit: max[key] })) };
  }

  /**
   * Refuses when using more would pass the plan's limit. A failure to check is logged and allowed: a billing hiccup
   * must not stop conversations (the ledger still records the usage).
   */
  const check: UsageLimiter = async (organizationId, keys, adding = {}) => {
    // Suspension (Phase 19) applies whether billing is on or not: every channel, call and tool asks here first.
    if (await suspended(organizationId)) return SUSPENDED_MESSAGE;
    // Replies, calls and tools ask about what they use; creating an employee or uploading a file goes on.
    if (config.paused?.() && keys.some((k) => LEDGER_KIND[k])) return PAUSED_MESSAGE;
    if (!config.enforced) return null;
    try {
      const a = await account(organizationId);
      const plan = PLANS[planOf(a)];
      const custom = await overridesOf(organizationId);
      const max = { ...plan.limits, ...custom };
      const spends = keys.some((k) => COSTS_MONEY.includes(k));
      if (spends || keys.some((k) => LEDGER_KIND[k])) await meterSince(organizationId, new Date(Date.now() - HOT_WINDOW_MS));
      if (config.wallet && spends && (await config.wallet.settle(organizationId)) <= 0) return WALLET_EMPTY;
      const use = await used(organizationId, keys, periodOf(a));
      for (const key of keys) {
        if (key === "aiUsageUsd" && config.wallet && !(key in custom)) continue;
        const limit = max[key];
        const over = key === "aiUsageUsd" ? use[key] >= limit : use[key] + (adding[key] ?? (key === "storageMb" ? 0 : 1)) > limit;
        if (over && key in custom) return `This organization has reached its limit for ${LIMIT_LABELS[key].toLowerCase()} (${limit}). Contact support to change it.`;
        if (over)
          return `This organization has reached its ${plan.name} plan limit for ${LIMIT_LABELS[key].toLowerCase()} (${limit}). An admin can upgrade the plan in Billing.`;
      }
      return null;
    } catch (err) {
      log.error({ err, organizationId, keys }, "Checking plan limits failed; allowed");
      return null;
    }
  };

  /** The ledger for a range: totals per kind, and the amount billed per day (entries: GET /billing/usage/events). */
  async function summary(organizationId: string, from: Date, to: Date): Promise<UsageSummary> {
    await meterSince(organizationId, new Date(Math.max(from.getTime(), Date.now() - READ_WINDOW_MS)));
    const [totals, perDay] = await Promise.all([
      ledger(organizationId, from, to),
      // Timestamps are stored as UTC, so the day is the stored date.
      prisma.$queryRaw<{ date: string; amount: number | null }[]>`
        SELECT to_char("occurredAt", 'YYYY-MM-DD') AS date, sum("amountUsd")::float8 AS amount
        FROM "UsageEvent" WHERE "organizationId" = ${organizationId} AND "occurredAt" >= ${from} AND "occurredAt" < ${to}
        GROUP BY 1`,
    ]);
    const days: string[] = [];
    const last = Math.min(to.getTime() - 1, Date.now());
    for (let t = Date.parse(from.toISOString().slice(0, 10)); t <= last; t += 86_400_000) days.push(new Date(t).toISOString().slice(0, 10));
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      byKind: USAGE_KINDS.map((kind) => ({ kind, ...(totals.byKind.get(kind) ?? { quantity: 0, events: 0 }) })),
      amountUsd: totals.amountUsd,
      daily: days.map((date) => ({ date, amountUsd: Number(perDay.find((d) => d.date === date)?.amount ?? 0) })),
    };
  }

  /** The amount billed for usage in [from, to), with the number of ledger entries behind it. */
  async function billed(organizationId: string, from: Date, to: Date) {
    await meterSince(organizationId, from);
    const { _sum, _count } = await prisma.usageEvent.aggregate({
      where: { organizationId, occurredAt: { gte: from, lt: to }, amountUsd: { not: null } },
      _sum: { amountUsd: true },
      _count: { _all: true },
    });
    return { amountUsd: _sum.amountUsd ?? 0, events: _count._all };
  }

  return { account, planOf, periodOf, limits, check, summary, billed, ledger, meter: meterSince, enforced: config.enforced, /** Rupees for a dollar when usage is shown in rupees (a wallet), else null. */ usdToInr: () => (config.wallet ? (config.prices.usdToInr ?? 88) : null) };
}

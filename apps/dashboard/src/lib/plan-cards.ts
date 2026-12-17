import { LIMIT_KEYS, PLAN_IDS, PLANS, type LimitKey, type PlanId } from "@workforce/shared";

export type PlanCard = { id: PlanId; name: string; priceLabel: string; limits: string[]; cta: "signup" | "demo-and-signup" };

const n = (value: number) => value.toLocaleString("en-US");

// Landing-page wording of each limit (LIMIT_LABELS is the dashboard's table heading form).
const LINES: Record<LimitKey, (v: number) => string> = {
  employees: (v) => `${n(v)} AI employee${v === 1 ? "" : "s"}`,
  conversations: (v) => `${n(v)} conversations per period`,
  messages: (v) => `${n(v)} AI messages per period`,
  voiceMinutes: (v) => `${n(v)} voice minutes per period`,
  storageMb: (v) => (v >= 1000 ? `${n(v / 1000)} GB knowledge storage` : `${n(v)} MB knowledge storage`),
  aiUsageUsd: (v) => `Up to $${n(v)} of AI and provider usage per period`,
  toolCalls: (v) => `${n(v)} tool calls per period`,
  voiceClones: (v) => `${n(v)} voice clone${v === 1 ? "" : "s"}`,
  concurrentCalls: (v) => `${n(v)} call${v === 1 ? "" : "s"} at the same time`,
};

/** The pricing cards, straight from PLANS so the landing page never disagrees with billing. */
export function planCards(): PlanCard[] {
  return PLAN_IDS.map((id, i) => {
    const plan = PLANS[id];
    return {
      id,
      name: plan.name,
      priceLabel: plan.monthlyUsd === 0 ? "$0" : `$${n(plan.monthlyUsd)}/mo`,
      // The wallet's balance is the cap on spend, not the plan.
      limits: LIMIT_KEYS.filter((key) => key !== "aiUsageUsd").map((key) => LINES[key](plan.limits[key])),
      cta: i === PLAN_IDS.length - 1 ? "demo-and-signup" : "signup",
    };
  });
}

import { PLANS, type PlanId } from "@workforce/shared";
import { Check } from "lucide-react";
import Link from "next/link";
import { DemoButton } from "@/components/marketing/demo-button";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { planCards } from "@/lib/plan-cards";
import { cn } from "@/lib/utils";

// Copy only: what each plan is for. Prices and limits come from PLANS.
const TAGLINE: Record<PlanId, string> = {
  free: "Try an AI employee on your own channels.",
  starter: "For a small team's first AI employees.",
  growth: "For teams answering on every channel, every day.",
  scale: "For high volume, many employees and many teams.",
};
// The line under each card's button.
const NOTE: Record<PlanId, string> = {
  free: "*Free forever",
  starter: "*Plus usage. Change plans any time.",
  growth: "*Plus usage. Change plans any time.",
  scale: "*Plus usage. Change plans any time.",
};
// The card drawn outlined, as the one most teams start from (a visual default, not a claim).
const FEATURED: PlanId = "growth";

const n = (v: number) => v.toLocaleString("en-US");

/** The four plan cards, shared by the landing page and /pricing. */
export function PlanGrid() {
  const cards = planCards();
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {cards.map((plan, i) => {
        const featured = plan.id === FEATURED;
        const monthly = PLANS[plan.id].monthlyUsd;
        return (
          <Card key={plan.id} className={cn("gap-0 rounded-2xl py-0 shadow-sm", featured && "border-foreground/40 ring-1 ring-foreground/10")}>
            <div className="flex flex-col gap-4 p-6">
              <h3 className="font-semibold">{plan.name}</h3>
              <p className="min-h-10 text-sm text-muted-foreground">{TAGLINE[plan.id]}</p>
              <p className="flex items-baseline gap-1.5">
                <span className="text-4xl font-semibold tracking-tight tabular-nums">{monthly ? `$${n(monthly)}` : "Free"}</span>
                {monthly > 0 && <span className="text-sm text-muted-foreground">per month</span>}
              </p>
              <div className="flex flex-col gap-2">
                <Button asChild className="w-full rounded-full" variant={featured ? "default" : "outline"}>
                  <Link href="/sign-up">{plan.id === "free" ? "Use for free" : "Sign up"}</Link>
                </Button>
                {plan.cta === "demo-and-signup" && <DemoButton variant="ghost" className="w-full rounded-full" />}
              </div>
              <p className="text-xs text-muted-foreground">{NOTE[plan.id]}</p>
            </div>
            <Separator />
            <div className="flex flex-col gap-3 p-6 text-sm">
              <p className="font-medium">{i === 0 ? "Every channel and feature, with:" : `Everything in ${cards[i - 1]?.name}, with:`}</p>
              <ul className="flex flex-col gap-2.5 text-muted-foreground">
                {plan.limits.map((line) => (
                  <li key={line} className="flex gap-2">
                    <Check className="mt-0.5 size-4 shrink-0 text-foreground" />
                    {line}
                  </li>
                ))}
              </ul>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

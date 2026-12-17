import { PLANS, type PlanId } from "@workforce/shared";
import { Check } from "lucide-react";
import Link from "next/link";
import { DemoButton } from "@/components/marketing/demo-button";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { planCards } from "@/lib/plan-cards";
import { cn } from "@/lib/utils";

// Copy only: what each plan is for. Prices and limits come from PLANS.
const TAGLINE: Record<PlanId, string> = {
  free: "No monthly fee. Add money and pay for what you use.",
  starter: "For a small team's first AI employees.",
  growth: "For teams answering on every channel, every day.",
  scale: "For high volume, many employees and many teams.",
};
// The line under each card's button.
const NOTE: Record<PlanId, string> = {
  free: "*Plus usage, from a prepaid wallet.",
  starter: "*Plus usage. Change plans any time.",
  growth: "*Plus usage. Change plans any time.",
  scale: "*Plus usage. Change plans any time.",
};
// The card drawn outlined, as the one most teams start from (a visual default, not a claim).
const FEATURED: PlanId = "growth";

const n = (v: number) => v.toLocaleString("en-US");

type Region = "india" | "international";
const price = (plan: PlanId, region: Region) => (region === "india" ? `₹${PLANS[plan].monthlyInr.toLocaleString("en-IN")}` : `$${n(PLANS[plan].monthlyUsd)}`);

/** The four plan cards on /pricing, priced for India or everywhere else. */
export function PlanGrid() {
  return (
    <Tabs defaultValue="india" className="gap-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <TabsList className="rounded-full">
          <TabsTrigger value="india" className="rounded-full px-4">
            India
          </TabsTrigger>
          <TabsTrigger value="international" className="rounded-full px-4">
            International
          </TabsTrigger>
        </TabsList>
      </div>
      {(["india", "international"] as const).map((region) => (
        <TabsContent key={region} value={region} className="flex flex-col gap-4 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
          <Cards region={region} />
          {region === "india" && (
            <p className="text-xs text-muted-foreground">Prices are before GST. Plan fees and usage are paid from a prepaid wallet.</p>
          )}
        </TabsContent>
      ))}
    </Tabs>
  );
}

function Cards({ region }: { region: Region }) {
  const cards = planCards();
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {cards.map((plan, i) => {
        const featured = plan.id === FEATURED;
        return (
          <Card key={plan.id} className={cn("gap-0 rounded-2xl py-0 shadow-sm", featured && "border-foreground/40 ring-1 ring-foreground/10")}>
            <div className="flex flex-col gap-4 p-6">
              <h3 className="font-semibold">{plan.name}</h3>
              <p className="min-h-10 text-sm text-muted-foreground">{TAGLINE[plan.id]}</p>
              <p className="flex items-baseline gap-1.5">
                <span className="text-4xl font-semibold tracking-tight tabular-nums">{price(plan.id, region)}</span>
                <span className="text-sm text-muted-foreground">per month</span>
              </p>
              <div className="flex flex-col gap-2">
                <Button asChild className="w-full rounded-full" variant={featured ? "default" : "outline"}>
                  <Link href="/sign-up">Sign up</Link>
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

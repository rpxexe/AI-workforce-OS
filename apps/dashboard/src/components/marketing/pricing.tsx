import { Check } from "lucide-react";
import Link from "next/link";
import { DemoButton } from "@/components/marketing/demo-button";
import { FadeIn } from "@/components/marketing/fade-in";
import { SectionLabel } from "@/components/marketing/section-label";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { planCards } from "@/lib/plan-cards";
import { cn } from "@/lib/utils";

export function Pricing() {
  return (
    <section id="pricing" className="scroll-mt-20">
      <div className="mx-auto flex max-w-6xl flex-col gap-10 px-4 py-24">
        <FadeIn className="flex max-w-2xl flex-col gap-3">
          <SectionLabel n={4}>Pricing</SectionLabel>
          <h2 data-reveal className="text-3xl font-semibold tracking-tight text-balance sm:text-5xl">
            Start free. Grow when your employees do.
          </h2>
        </FadeIn>
        <FadeIn className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {planCards().map((plan) => (
            <Card key={plan.id} data-reveal className={cn("rounded-2xl", plan.cta === "demo-and-signup" && "border-foreground/40")}>
              <CardHeader>
                <CardTitle>{plan.name}</CardTitle>
                <CardDescription className="text-3xl font-semibold tracking-tight text-foreground">{plan.priceLabel}</CardDescription>
              </CardHeader>
              <CardContent className="flex-1">
                <ul className="flex flex-col gap-2 text-sm text-muted-foreground">
                  {plan.limits.map((line) => (
                    <li key={line} className="flex gap-2">
                      <Check className="mt-0.5 size-4 shrink-0 text-foreground" />
                      {line}
                    </li>
                  ))}
                </ul>
              </CardContent>
              <CardFooter className="flex flex-col gap-2">
                <Button className="w-full rounded-full" variant={plan.cta === "demo-and-signup" ? "default" : "outline"} asChild>
                  <Link href="/sign-up">Sign up</Link>
                </Button>
                {plan.cta === "demo-and-signup" && <DemoButton variant="ghost" className="rounded-full" />}
              </CardFooter>
            </Card>
          ))}
        </FadeIn>
        <p className="text-sm text-muted-foreground">Plus usage: AI, voice minutes, messages</p>
      </div>
    </section>
  );
}

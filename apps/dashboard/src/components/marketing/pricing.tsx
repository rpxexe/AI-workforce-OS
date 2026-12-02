import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { PlanGrid } from "@/components/marketing/plan-grid";
import { Button } from "@/components/ui/button";

export function Pricing() {
  return (
    <section id="pricing" className="scroll-mt-24">
      <div className="mx-auto flex max-w-6xl flex-col gap-10 px-4 py-24">
        <div className="flex max-w-2xl flex-col gap-3">
          <h2 className="text-3xl font-semibold tracking-tight text-balance sm:text-5xl">Start free. Grow when your employees do.</h2>
          <p className="text-muted-foreground text-pretty">Every plan has every channel and feature; plans differ in their limits.</p>
        </div>
        <PlanGrid />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">Plus usage: AI, voice minutes, messages. Prices in USD.</p>
          <Button variant="ghost" className="rounded-full" asChild>
            <Link href="/pricing#breakdown">
              Compare plans in detail <ArrowRight />
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}

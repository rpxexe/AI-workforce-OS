import Link from "next/link";
import { DemoButton } from "@/components/marketing/demo-button";
import { FadeIn } from "@/components/marketing/fade-in";
import { GRID_BG } from "@/components/marketing/hero";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function FinalCta() {
  return (
    <section className="relative overflow-hidden">
      <div className={cn("pointer-events-none absolute inset-0", GRID_BG)} />
      <FadeIn className="relative mx-auto flex max-w-3xl flex-col items-center gap-6 px-4 py-24 text-center">
        <h2 data-reveal className="text-3xl font-semibold tracking-tight text-balance sm:text-5xl">
          Hire your first AI employee today
        </h2>
        <p data-reveal className="max-w-xl text-muted-foreground text-pretty">
          Start on the free plan, or let us show you how it fits your business.
        </p>
        <div data-reveal className="flex flex-wrap justify-center gap-3">
          <Button size="lg" asChild>
            <Link href="/sign-up">Sign up</Link>
          </Button>
          <DemoButton size="lg" />
        </div>
      </FadeIn>
    </section>
  );
}

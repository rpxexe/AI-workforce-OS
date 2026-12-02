import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { DemoButton } from "@/components/marketing/demo-button";
import { FadeIn } from "@/components/marketing/fade-in";
import { Waveform } from "@/components/marketing/waveform";
import { Button } from "@/components/ui/button";

export function FinalCta() {
  return (
    <section className="px-4 pb-24">
      <FadeIn className="relative mx-auto max-w-6xl overflow-hidden rounded-3xl border bg-card">
        <div className="absolute -top-24 left-1/2 -z-0 h-64 w-2/3 -translate-x-1/2 rounded-full bg-foreground/5 blur-3xl" />
        <div className="relative flex flex-col items-center gap-6 px-6 py-20 text-center">
          <Waveform className="h-8" />
          <h2 data-reveal className="max-w-2xl text-3xl font-semibold tracking-tight text-balance sm:text-5xl">
            Hire your first AI employee today
          </h2>
          <p data-reveal className="max-w-xl text-muted-foreground text-pretty">
            Start on the free plan, or let us show you how it fits your business.
          </p>
          <div data-reveal className="flex flex-wrap justify-center gap-3">
            <Button size="lg" className="rounded-full" asChild>
              <Link href="/sign-up">
                Sign up free <ArrowRight />
              </Link>
            </Button>
            <DemoButton size="lg" className="rounded-full" />
          </div>
        </div>
      </FadeIn>
    </section>
  );
}

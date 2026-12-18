import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { AppFrame } from "@/components/marketing/app-frame";
import { DemoButton } from "@/components/marketing/demo-button";
import { IconCycle } from "@/components/marketing/icon-cycle";
import { ParticleMorph } from "@/components/marketing/particle-morph";
import { Waveform } from "@/components/marketing/waveform";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** A pill set inline in the headline, sized to the text. */
function Chip({ children, flush = false }: { children: React.ReactNode; flush?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "mx-[0.2em] inline-flex h-[0.8em] -translate-y-[0.06em] items-center gap-2 overflow-hidden rounded-full border bg-muted align-middle",
        flush ? "w-[1.6em] px-0" : "px-[0.35em]",
      )}
    >
      {children}
    </span>
  );
}

// Entrance, staggered by inline animation-delay. CSS (tw-animate-css), so it runs before hydration with no flash.
const IN = "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-6 motion-safe:duration-1000 motion-safe:ease-out fill-mode-both";
const delay = (ms: number) => ({ animationDelay: `${ms}ms` });

export function Hero() {
  return (
    <section data-hero className="relative overflow-hidden">
      {/* Fills the first screen; the figure takes the empty right column on wide screens. Fades out at the bottom. */}
      <ParticleMorph className="absolute inset-x-0 top-0 h-[min(100svh,56rem)] min-h-[40rem] w-full [mask-image:linear-gradient(to_bottom,black_75%,transparent)]" />
      <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 pt-16 pb-16 sm:pt-24 lg:min-h-[min(calc(100svh-5rem),48rem)] lg:grid-cols-2 lg:pt-8">
        <div className="flex flex-col items-center gap-6 text-center lg:items-start lg:text-left">
          <h1 className={cn("max-w-4xl text-4xl font-semibold tracking-tight text-balance sm:text-6xl", IN)} style={delay(100)}>
            AI employees
            {/* A dense, low waveform across the whole pill. */}
            <Chip flush>
              <Waveform dense className="h-full w-full justify-between px-[0.08em] [&>span]:w-[0.07em]" />
            </Chip>
            that answer
            <Chip>
              <IconCycle />
            </Chip>
            every channel
          </h1>
          <p className={cn("max-w-xl text-lg text-muted-foreground text-pretty", IN)} style={delay(250)}>
            Build an AI employee once. It takes calls, replies on WhatsApp, chats on your website and answers email. It
            remembers every customer and hands off to your team when it should.
          </p>
          <div className={cn("flex flex-wrap justify-center gap-3", IN)} style={delay(400)}>
            <Button size="lg" className="rounded-full" asChild>
              <Link href="/sign-up">
                Sign up <ArrowRight />
              </Link>
            </Button>
            <DemoButton size="lg" className="rounded-full" />
          </div>
        </div>
        {/* Room for the particle figure. */}
        <div aria-hidden className="hidden lg:block" />
      </div>
      <div className={cn("relative mx-auto w-full max-w-5xl px-4 pb-20", IN)} style={delay(600)}>
        {/* PageMotion tilts this upright as it scrolls in. */}
        <div data-tilt>
          <AppFrame />
        </div>
      </div>
    </section>
  );
}

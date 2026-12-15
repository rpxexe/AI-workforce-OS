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

export function Hero() {
  return (
    <section className="relative overflow-hidden">
      {/* Behind the headline, faded out towards the edges so the text stays the focus. */}
      <ParticleMorph className="absolute inset-x-0 top-0 h-[34rem] w-full [mask-image:radial-gradient(ellipse_at_center,black_35%,transparent_75%)] sm:h-[40rem]" />
      <div className="relative mx-auto flex max-w-6xl flex-col items-center gap-14 px-4 pt-16 pb-20 sm:pt-24">
        <div className="flex flex-col items-center gap-6 text-center">
          <h1 className="max-w-4xl text-4xl font-semibold tracking-tight text-balance sm:text-6xl lg:text-7xl">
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
          <p className="max-w-xl text-lg text-muted-foreground text-pretty">
            Build an AI employee once. It takes calls, replies on WhatsApp, chats on your website and answers email. It
            remembers every customer and hands off to your team when it should.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Button size="lg" className="rounded-full" asChild>
              <Link href="/sign-up">
                Sign up free <ArrowRight />
              </Link>
            </Button>
            <DemoButton size="lg" className="rounded-full" />
          </div>
        </div>
        <div className="w-full max-w-5xl">
          <AppFrame />
        </div>
      </div>
    </section>
  );
}

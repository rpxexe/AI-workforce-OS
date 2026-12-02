import Link from "next/link";
import { ChannelCard } from "@/components/marketing/channel-card";
import { CHANNELS } from "@/components/marketing/channel-list";
import { DemoButton } from "@/components/marketing/demo-button";
import { FadeIn } from "@/components/marketing/fade-in";
import { HeroCycle } from "@/components/marketing/hero-cycle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Faint grid lines in the border colour, fading out towards the bottom. */
export const GRID_BG =
  "bg-[linear-gradient(to_right,var(--border)_1px,transparent_1px),linear-gradient(to_bottom,var(--border)_1px,transparent_1px)] bg-[size:56px_56px] [mask-image:radial-gradient(ellipse_80%_60%_at_50%_0%,black,transparent)]";

export function Hero() {
  return (
    <section className="relative overflow-hidden border-b">
      <div className={cn("pointer-events-none absolute inset-0", GRID_BG)} />
      <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 py-20 sm:py-28 lg:grid-cols-[1.1fr_1fr] [&>*]:min-w-0">
        <FadeIn onLoad className="flex flex-col items-start gap-6">
          <Badge data-reveal variant="outline" className="font-mono text-xs text-muted-foreground">
            Voice · WhatsApp · Web chat · Email
          </Badge>
          <h1 data-reveal className="text-4xl font-semibold tracking-tight text-balance sm:text-6xl">
            AI employees that answer every channel
          </h1>
          <p data-reveal className="max-w-xl text-lg text-muted-foreground text-pretty">
            Build an AI employee once. It takes calls, replies on WhatsApp, chats on your website and answers email. It
            remembers every customer and hands off to your team when it should.
          </p>
          <div data-reveal className="flex flex-wrap gap-3">
            <Button size="lg" asChild>
              <Link href="/sign-up">Sign up</Link>
            </Button>
            <DemoButton size="lg" />
          </div>
        </FadeIn>
        <HeroCycle className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            {CHANNELS.map((c, i) => (
              <Badge key={c.id} data-chip variant="secondary" className={cn("gap-1.5", i > 0 && "opacity-40")}>
                <c.icon className="size-3" /> {c.name}
              </Badge>
            ))}
          </div>
          {/* Slides share one grid cell, so the box keeps the height of the tallest. */}
          <div className="grid">
            {CHANNELS.map((c, i) => (
              <div key={c.id} data-slide className={cn("[grid-area:1/1]", i > 0 && "invisible opacity-0")}>
                <ChannelCard channel={c} />
              </div>
            ))}
          </div>
        </HeroCycle>
      </div>
    </section>
  );
}

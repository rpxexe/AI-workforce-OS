"use client";

import { ChevronRight, CircleCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { LogoMark } from "@/components/logo";
import { CHANNELS } from "@/components/marketing/channel-list";
import { ChannelScene } from "@/components/marketing/channel-scene";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

const STEP_MS = 6000; // matches the channel-progress animation in globals.css (6s)
// Staggered entry for the overlay card's rows; replays when the tab's content remounts.
const IN = "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-500 fill-mode-both";

/**
 * One pill per channel, auto-advancing with a progress bar; a click selects one and restarts its timer.
 * The right side is a tall panel: the channel's scene, with the conversation card over its lower edge.
 * One timeout per step (no per-frame React state); the bar is a CSS animation. Advances only while on screen.
 */
export function ChannelSteps({ heading }: { heading: React.ReactNode }) {
  const [active, setActive] = useState(CHANNELS[0]!.id);
  const [round, setRound] = useState(0); // bumped by a click, so the same card restarts its timer and bar
  const [auto, setAuto] = useState(false);
  const [inView, setInView] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setAuto(!reduced.matches);
    update();
    reduced.addEventListener("change", update);
    const observer = new IntersectionObserver(([entry]) => setInView(!!entry?.isIntersecting), { threshold: 0.25 });
    if (ref.current) observer.observe(ref.current);
    return () => {
      reduced.removeEventListener("change", update);
      observer.disconnect();
    };
  }, []);

  const running = auto && inView;
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => {
      const i = CHANNELS.findIndex((c) => c.id === active);
      setActive(CHANNELS[(i + 1) % CHANNELS.length]!.id);
    }, STEP_MS);
    return () => clearTimeout(timer);
  }, [running, active, round]);

  const select = (id: string) => {
    setActive(id);
    setRound((r) => r + 1);
  };

  return (
    <Tabs ref={ref} value={active} onValueChange={select} orientation="vertical" className="grid items-center gap-10 lg:grid-cols-[1fr_1.1fr] [&>*]:min-w-0">
      <div className="flex flex-col gap-10">
        {heading}
        <TabsList className="h-auto w-full flex-col items-stretch gap-3 bg-transparent p-0">
          {CHANNELS.map((c) => {
            const on = c.id === active;
            return (
              <TabsTrigger
                key={c.id}
                value={c.id}
                className="relative h-auto flex-col items-stretch gap-2 overflow-hidden rounded-2xl border border-transparent bg-muted/50 px-6 py-5 text-left whitespace-normal text-muted-foreground transition-colors duration-300 hover:text-foreground data-[state=active]:border-border data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-none"
              >
                <span className="flex items-center gap-3 text-lg font-semibold tracking-tight sm:text-xl">
                  <c.icon className="size-5 shrink-0" />
                  {c.name}
                </span>
                {/* Only the open pill shows its line; the grid row animates its height open. */}
                <span className={cn("grid transition-[grid-template-rows,opacity] duration-500 ease-out motion-reduce:transition-none", on ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
                  <span className="flex flex-col gap-4 overflow-hidden">
                    <span className="text-sm font-normal text-muted-foreground">{c.description}</span>
                    {running && on && (
                      // Remounted per step (key), which restarts the CSS fill; decorative, so hidden from screen readers.
                      <Progress
                        key={`${active}-${round}`}
                        value={100}
                        aria-hidden
                        className="h-1 bg-foreground/10 [&>[data-slot=progress-indicator]]:rounded-full [&>[data-slot=progress-indicator]]:animate-[channel-progress_6s_linear_both]"
                      />
                    )}
                  </span>
                </span>
              </TabsTrigger>
            );
          })}
        </TabsList>
      </div>
      {CHANNELS.map((c) => (
        <TabsContent key={c.id} value={c.id} className="relative h-[34rem] overflow-hidden rounded-3xl border bg-muted/30" aria-label={c.name}>
          <ChannelScene id={c.id} className="absolute inset-0" />
          <div aria-hidden className={cn("absolute inset-x-4 bottom-4 flex flex-col overflow-hidden rounded-2xl border bg-card/95 shadow-2xl backdrop-blur sm:inset-x-6 sm:bottom-6", IN)}>
            <div className="flex items-center gap-2 border-b px-4 py-3 text-sm">
              <c.icon className="size-4 text-muted-foreground" />
              <span className="font-medium">{c.name}</span>
              <span className="text-muted-foreground">· {c.meta}</span>
              <Badge variant="outline" className="ml-auto gap-1.5 text-xs">
                <span className="size-1.5 rounded-full bg-success" /> live
              </Badge>
            </div>
            <div className="flex flex-col gap-3 p-4">
              {c.lines.map((line, i) =>
                line.from === "customer" ? (
                  <span key={line.text} className={cn("max-w-[85%] self-end rounded-2xl bg-muted px-3.5 py-2 text-sm", IN)} style={{ animationDelay: `${250 + i * 500}ms` }}>
                    {line.text}
                  </span>
                ) : (
                  <span key={line.text} className="flex flex-col gap-2">
                    <span className={cn("flex items-center gap-1.5 text-xs text-muted-foreground", IN)} style={{ animationDelay: `${250 + i * 500}ms` }}>
                      <CircleCheck className="size-3.5 text-success" /> Completed 1 step · {c.step}
                      <ChevronRight className="size-3.5" />
                    </span>
                    <span className={cn("flex items-start gap-2 text-sm", IN)} style={{ animationDelay: `${550 + i * 500}ms` }}>
                      <LogoMark className="mt-0.5 size-3.5 shrink-0" />
                      {line.text}
                    </span>
                  </span>
                ),
              )}
            </div>
          </div>
        </TabsContent>
      ))}
    </Tabs>
  );
}

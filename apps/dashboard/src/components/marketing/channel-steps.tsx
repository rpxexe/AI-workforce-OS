"use client";

import { useEffect, useRef, useState } from "react";
import { ChannelCard } from "@/components/marketing/channel-card";
import { CHANNELS } from "@/components/marketing/channel-list";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const STEP_MS = 6000; // matches the channel-progress animation in globals.css (6s)

/**
 * One card per channel, auto-advancing with a progress bar; a click selects one and restarts its timer.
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
    <Tabs ref={ref} value={active} onValueChange={select} orientation="vertical" className="grid items-center gap-10 md:grid-cols-2 [&>*]:min-w-0">
      <div className="flex flex-col gap-8">
        {heading}
        <TabsList className="h-auto w-full flex-col items-stretch gap-2 bg-transparent p-0">
          {CHANNELS.map((c) => (
            <TabsTrigger
              key={c.id}
              value={c.id}
              className="h-auto flex-col items-stretch gap-3 rounded-2xl border border-transparent p-4 text-left whitespace-normal text-muted-foreground data-[state=active]:border-border data-[state=active]:bg-card data-[state=active]:text-foreground"
            >
              <span className="flex items-center gap-3">
                <c.icon className="size-4 shrink-0" />
                <span className="font-medium">{c.name}</span>
              </span>
              <span className="text-sm font-normal text-muted-foreground">{c.description}</span>
              {running && c.id === active && (
                // Remounted per step (key), which restarts the CSS fill; decorative, so hidden from screen readers.
                <Progress
                  key={`${active}-${round}`}
                  value={100}
                  aria-hidden
                  className="h-0.5 bg-muted [&>[data-slot=progress-indicator]]:animate-[channel-progress_6s_linear_both]"
                />
              )}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {CHANNELS.map((c) => (
        <TabsContent key={c.id} value={c.id} className="relative">
          <div className="absolute inset-8 -z-10 rounded-full bg-foreground/5 blur-3xl" />
          <ChannelCard channel={c} className="rounded-2xl" />
        </TabsContent>
      ))}
    </Tabs>
  );
}

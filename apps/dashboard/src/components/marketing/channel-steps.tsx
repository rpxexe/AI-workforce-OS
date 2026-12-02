"use client";

import { useEffect, useRef, useState } from "react";
import { ChannelCard } from "@/components/marketing/channel-card";
import { CHANNELS } from "@/components/marketing/channel-list";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const STEP_MS = 6000;

/** One card per channel, auto-advancing with a progress bar; a click selects one and restarts its timer. */
export function ChannelSteps({ heading }: { heading: React.ReactNode }) {
  const [active, setActive] = useState(CHANNELS[0]!.id);
  const [elapsed, setElapsed] = useState(0);
  const [auto, setAuto] = useState(false);
  const startedAt = useRef(0);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setAuto(!reduced.matches);
    update();
    reduced.addEventListener("change", update);
    return () => reduced.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!auto) return;
    // Each step (selected by the timer or a click) starts its own clock.
    startedAt.current = performance.now();
    const timer = setInterval(() => {
      const t = performance.now() - startedAt.current;
      if (t < STEP_MS) return setElapsed(t);
      const i = CHANNELS.findIndex((c) => c.id === active);
      setActive(CHANNELS[(i + 1) % CHANNELS.length]!.id);
      setElapsed(0);
    }, 50);
    return () => clearInterval(timer);
  }, [auto, active]);

  const select = (id: string) => {
    setActive(id);
    setElapsed(0);
    startedAt.current = performance.now(); // clicking the active card restarts it too
  };

  return (
    <Tabs value={active} onValueChange={select} orientation="vertical" className="grid items-center gap-10 md:grid-cols-2 [&>*]:min-w-0">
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
              {auto && c.id === active && (
                <Progress value={(elapsed / STEP_MS) * 100} className="h-0.5 bg-muted [&>[data-slot=progress-indicator]]:transition-none" />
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

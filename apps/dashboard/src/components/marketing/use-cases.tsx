"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CallPhone, PhoneControls } from "@/components/marketing/call-phone";
import { SectionHeading } from "@/components/marketing/section-heading";
import { ALL, CASE_ICON, GROUPS } from "@/components/marketing/use-case-data";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

export function UseCases() {
  const [groupId, setGroupId] = useState(GROUPS[0]!.id);
  const group = GROUPS.find((g) => g.id === groupId)!;
  const [caseId, setCaseId] = useState(group.cases[0]!.id);
  const useCase = group.cases.find((c) => c.id === caseId) ?? group.cases[0]!;
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(true);
  const [rate, setRate] = useState(1);
  const progress = useRef<HTMLSpanElement>(null);
  const section = useRef<HTMLElement>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const el = section.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setInView(Boolean(e?.isIntersecting)), { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // After a conversation ends the next case opens; past the last one in a tab, the next tab.
  const next = () => {
    const n = ALL[(ALL.findIndex((c) => c.id === useCase.id) + 1) % ALL.length]!;
    setGroupId(n.group);
    setCaseId(n.id);
  };
  // Straight to the DOM: the bar moves every frame, and the list need not re-render for it.
  const showProgress = (f: number) => {
    if (progress.current) progress.current.style.transform = `scaleX(${f})`;
  };
  const pick = (id: string) => {
    setCaseId(id);
    setPaused(false);
  };

  return (
    <section ref={section} id="use-cases" className="scroll-mt-24">
      <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-12 px-4 py-24 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-8">
          <SectionHeading lead="One employee." rest="Every channel, every job." text="Pick a job and listen to how an AI employee handles it." />
          <Tabs
            value={groupId}
            onValueChange={(v) => {
              setGroupId(v);
              pick(GROUPS.find((g) => g.id === v)!.cases[0]!.id);
            }}
          >
            <TabsList className="max-w-full justify-start overflow-x-auto rounded-full">
              {GROUPS.map((g) => (
                <TabsTrigger key={g.id} value={g.id} className="rounded-full px-3 duration-300 sm:px-4">
                  {g.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <Accordion
            key={groupId}
            type="single"
            value={useCase.id}
            onValueChange={(v) => v && pick(v)}
            className="flex flex-col gap-1 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-500"
          >
            {group.cases.map((c) => {
              const Icon = CASE_ICON[c.id]!;
              const on = c.id === useCase.id;
              return (
                <AccordionItem key={c.id} value={c.id} className={cn("relative overflow-hidden rounded-lg border-b-0 px-4 transition-colors duration-300", on ? "bg-card shadow-sm" : "hover:bg-card/60")}>
                  <AccordionTrigger className={cn("items-center gap-3 py-4 hover:no-underline [&>svg:last-child]:hidden", !on && "text-muted-foreground")}>
                    <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-md transition-colors", on ? "bg-primary/10 text-primary" : "bg-muted")}>
                      <Icon className="size-4" />
                    </span>
                    <span className="flex-1 text-base font-semibold tracking-tight">{c.title}</span>
                    <Badge variant="outline" className="rounded-full font-normal">
                      {c.industry}
                    </Badge>
                  </AccordionTrigger>
                  <AccordionContent className="pl-11 text-pretty text-muted-foreground">{c.text}</AccordionContent>
                  {/* Fills as the call plays (CallPhone drives it). */}
                  {on && <span ref={progress} aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 origin-left scale-x-0 bg-primary" />}
                </AccordionItem>
              );
            })}
          </Accordion>
          <Button variant="ghost" className="-ml-3 self-start rounded-full" asChild>
            <Link href="/use-cases">
              All use cases <ArrowRight />
            </Link>
          </Button>
        </div>

        <div className="flex flex-col items-center gap-5 rounded-lg border bg-muted/40 bg-[radial-gradient(var(--border)_1px,transparent_1px)] [background-size:16px_16px] px-4 py-8">
          <CallPhone key={useCase.id} useCase={useCase} playing={!paused && inView} muted={muted} rate={rate} onDone={next} onProgress={showProgress} />
          <div className="flex w-full max-w-[20rem] items-center justify-between gap-3">
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-sm font-medium">{useCase.title}</span>
              <span className="text-xs text-muted-foreground">{useCase.channel === "voice" ? (muted ? "Sound off" : "Sound on") : "Chat"}</span>
            </span>
            <PhoneControls paused={paused} onPaused={setPaused} rate={rate} onRate={setRate} muted={muted} onMuted={setMuted} voice={useCase.channel === "voice"} />
          </div>
        </div>
      </div>
    </section>
  );
}

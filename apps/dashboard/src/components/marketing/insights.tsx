"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { Check, Copy, Download, Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Bar, BarChart, XAxis } from "recharts";
import { BARS, clock, loadPeaks, seeded } from "@/components/marketing/audio-wave";
import { ScrollReveal } from "@/components/marketing/scroll-reveal";
import { SectionHeading } from "@/components/marketing/section-heading";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { cn } from "@/lib/utils";

gsap.registerPlugin(useGSAP);

type Call = {
  id: string;
  topic: string;
  subtitle: string;
  caller: string;
  completed: string;
  status: "Success" | "Handed off";
  /** Seconds, shown until the recording's own length is known. */
  length: number;
  criteria: [met: number, total: number];
  scores: { label: string; value: number }[];
  issues: { tag: string; title: string; text: string }[];
};

// Example calls (invented). Each recording goes in public/audio/insights/<id>.mp3.
const CALLS: Call[] = [
  {
    id: "insurance",
    topic: "Insurance",
    subtitle: "Motor insurance renewal",
    caller: "Rahul",
    completed: "Dec 2, 10:19 am",
    status: "Success",
    length: 238,
    criteria: [1, 1],
    scores: [
      { label: "Accuracy", value: 82 },
      { label: "Tool calls", value: 100 },
      { label: "Tone", value: 84 },
    ],
    issues: [
      { tag: "Grounding", title: "Misstated the policy", text: "Said roadside help is included; the policy document lists it as an add-on." },
      { tag: "Resolution", title: "Start date left unconfirmed", text: "The customer asked when the new cover starts; the call ended without an answer." },
    ],
  },
  {
    id: "ecommerce",
    topic: "E-commerce",
    subtitle: "Abandoned cart",
    caller: "Ananya",
    completed: "Dec 2, 11:42 am",
    status: "Success",
    length: 329,
    criteria: [2, 2],
    scores: [
      { label: "Accuracy", value: 94 },
      { label: "Tool calls", value: 100 },
      { label: "Tone", value: 91 },
    ],
    issues: [{ tag: "Policy", title: "Discount offered too early", text: "Offered the 10% code before asking what stopped the order." }],
  },
  {
    id: "support",
    topic: "Customer support",
    subtitle: "Wallet refund",
    caller: "Vikram",
    completed: "Dec 2, 2:05 pm",
    status: "Handed off",
    length: 127,
    criteria: [1, 2],
    scores: [
      { label: "Accuracy", value: 88 },
      { label: "Tool calls", value: 50 },
      { label: "Tone", value: 95 },
    ],
    issues: [{ tag: "Tool use", title: "Refund lookup failed", text: "The order API timed out, so the employee handed the call to a person." }],
  },
];

const src = (id: string) => `/audio/insights/${id}.mp3`;
/** Play, pause and seek one recording; the waveform is the seek bar. */
function Player({ call, onPlaying }: { call: Call; onPlaying: (playing: boolean) => void }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(call.length);
  const [missing, setMissing] = useState(false);
  const [bars, setBars] = useState(() => seeded(call.id));
  // Picking another call unmounts a playing player without a pause event.
  useEffect(() => () => onPlaying(false), [onPlaying]);

  useEffect(() => {
    const abort = new AbortController();
    loadPeaks(src(call.id), abort.signal)
      .then((p) => !abort.signal.aborted && setBars(p))
      .catch(() => {}); // No file yet, or not decodable: keep the stand-in bars.
    return () => abort.abort();
  }, [call.id]);

  const seek = (seconds: number) => {
    const a = audio.current;
    if (!a || missing) return;
    a.currentTime = Math.min(Math.max(seconds, 0), duration);
    setTime(a.currentTime);
  };
  const progress = duration ? time / duration : 0;

  return (
    <div className="flex items-center gap-3 rounded-full border bg-muted/40 py-2 pr-3 pl-2 sm:gap-4">
      <audio
        ref={audio}
        src={src(call.id)}
        preload="metadata"
        onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && setDuration(e.currentTarget.duration)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onPlay={() => (setPlaying(true), onPlaying(true))}
        onPause={() => (setPlaying(false), onPlaying(false))}
        onEnded={() => (setPlaying(false), onPlaying(false))}
        onError={() => setMissing(true)}
      />
      <Button
        size="icon"
        className="size-10 shrink-0 rounded-full"
        disabled={missing}
        aria-label={playing ? "Pause recording" : "Play recording"}
        onClick={() => (playing ? audio.current?.pause() : void audio.current?.play().catch(() => setMissing(true)))}
      >
        {playing ? <Pause className="fill-current" /> : <Play className="fill-current" />}
      </Button>
      <span className="w-9 shrink-0 text-sm tabular-nums">{clock(time)}</span>
      <div
        role="slider"
        tabIndex={missing ? -1 : 0}
        aria-label="Seek"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(time)}
        aria-valuetext={`${clock(time)} of ${clock(duration)}`}
        aria-disabled={missing}
        className={cn("flex h-9 min-w-0 flex-1 items-center gap-[2px] rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50", !missing && "cursor-pointer")}
        onPointerDown={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          seek(((e.clientX - box.left) / box.width) * duration);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") seek(time + 5);
          else if (e.key === "ArrowLeft") seek(time - 5);
          else if (e.key === "Home") seek(0);
          else if (e.key === "End") seek(duration);
          else return;
          e.preventDefault();
        }}
      >
        {bars.map((h, i) => (
          <span
            key={i}
            data-bar
            className={cn("flex-1 rounded-full transition-colors", i / BARS < progress ? "bg-primary" : "bg-muted-foreground/30")}
            style={{ height: `${h * 100}%` }}
          />
        ))}
      </div>
      <span className="hidden w-12 shrink-0 text-right text-sm text-muted-foreground tabular-nums sm:block">
        {missing ? "--:--" : `-${clock(Math.max(duration - time, 0))}`}
      </span>
      {missing ? (
        <Button variant="ghost" size="icon" disabled aria-label="Download recording">
          <Download />
        </Button>
      ) : (
        <Button variant="ghost" size="icon" asChild>
          <a href={src(call.id)} download aria-label="Download recording">
            <Download />
          </a>
        </Button>
      )}
    </div>
  );
}

// Invented weeks, one per call type: calls graded per day, split by whether any check flagged them.
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const week = (passed: number[], flagged: number[]) => DAYS.map((day, i) => ({ day, passed: passed[i]!, flagged: flagged[i]! }));
const TRENDS: Record<string, ReturnType<typeof week>> = {
  insurance: week([42, 51, 48, 60, 57, 22, 14], [9, 7, 8, 5, 6, 2, 1]),
  ecommerce: week([88, 96, 92, 110, 124, 140, 131], [6, 5, 7, 4, 4, 6, 5]),
  support: week([65, 72, 70, 68, 74, 31, 25], [14, 12, 15, 11, 9, 5, 4]),
};
const trendConfig = {
  passed: { label: "Passed", color: "var(--success)" },
  flagged: { label: "Flagged", color: "var(--warning)" },
} satisfies ChartConfig;

/** The selected call type's week. Same chart instance across calls, so the bars animate to the new values. */
function Trends({ call }: { call: Call }) {
  const data = TRENDS[call.id]!;
  const graded = data.reduce((n, d) => n + d.passed + d.flagged, 0);
  const passRate = Math.round((data.reduce((n, d) => n + d.passed, 0) / graded) * 100);
  return (
    <div className="flex flex-col gap-3 rounded-2xl border p-4">
      <span className="flex items-end justify-between gap-2">
        <span className="flex flex-col gap-0.5">
          <span className="text-sm font-semibold">{call.topic} calls this week</span>
          <span className="text-xs text-muted-foreground">{graded.toLocaleString("en-US")} calls</span>
        </span>
        <span className="flex flex-col items-end">
          <span className="text-2xl font-semibold tracking-tight text-success tabular-nums">{passRate}%</span>
          <span className="text-xs text-muted-foreground">passed</span>
        </span>
      </span>
      <ChartContainer config={trendConfig} className="aspect-auto h-44 w-full">
        <BarChart data={data} margin={{ top: 4, right: 0, bottom: 0, left: 0 }} barCategoryGap="22%">
          <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={8} />
          <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="dot" />} />
          <Bar dataKey="passed" stackId="calls" fill="var(--color-passed)" radius={[0, 0, 3, 3]} animationDuration={600} />
          <Bar dataKey="flagged" stackId="calls" fill="var(--color-flagged)" radius={[3, 3, 0, 0]} animationDuration={600} />
        </BarChart>
      </ChartContainer>
      <ChartLegendInline />
    </div>
  );
}

/** The two series, named under the bars. */
function ChartLegendInline() {
  return (
    <span className="flex gap-4 text-xs text-muted-foreground">
      {Object.values(trendConfig).map((s) => (
        <span key={s.label} className="flex items-center gap-1.5">
          <span className="size-2 rounded-sm" style={{ background: s.color }} />
          {s.label}
        </span>
      ))}
    </span>
  );
}

function CopyId({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="ghost"
      size="sm"
      // self-start: a flex column would stretch it and centre the label; -ml-2.5 cancels its padding (px-2.5 with an icon).
      className="-ml-2.5 h-7 self-start text-muted-foreground"
      onClick={() =>
        void navigator.clipboard.writeText(`call_${id}`).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        })
      }
    >
      {copied ? "Copied" : "Copy call ID"} {copied ? <Check /> : <Copy />}
    </Button>
  );
}

// Seconds each call stays on screen before the next one.
const DWELL = 7;
const nextId = (id: string) => CALLS[(CALLS.findIndex((c) => c.id === id) + 1) % CALLS.length]!.id;

export function Insights() {
  const [activeId, setActiveId] = useState(CALLS[0]!.id);
  const call = CALLS.find((c) => c.id === activeId)!;
  const [met, total] = call.criteria;
  const panel = useRef<HTMLDivElement>(null);
  const progress = useRef<HTMLSpanElement>(null);
  const timer = useRef<gsap.core.Tween | null>(null);
  const fill = useRef<gsap.core.Tween | null>(null);
  // Paused while a keyboard user is inside the panel (WCAG 2.2.2); a mouse click focuses too, but must not stop it.
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => setInView(Boolean(entry?.isIntersecting)), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Per call: after DWELL seconds the next call opens (always, reduced motion too; the content just swaps then).
  // With motion allowed, the details also enter in turn, the waveform grows, the scores count up and the bar under the
  // call fills in step with the timer.
  useGSAP(
    () => {
      timer.current = gsap.delayedCall(DWELL, () => setActiveId(nextId));
      gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from("[data-anim]", { autoAlpha: 0, y: 16, duration: 0.5, ease: "power3.out", stagger: 0.07 });
        gsap.from("[data-bar]", { scaleY: 0.1, duration: 0.6, ease: "power2.out", stagger: { amount: 0.5 } });
        for (const el of gsap.utils.toArray<HTMLElement>("[data-count]")) {
          const n = { v: 0 };
          gsap.to(n, { v: Number(el.dataset.count), duration: 1.1, delay: 0.25, ease: "power2.out", onUpdate: () => void (el.textContent = `${Math.round(n.v)}%`) });
        }
        if (progress.current) fill.current = gsap.fromTo(progress.current, { scaleX: 0 }, { scaleX: 1, duration: DWELL, ease: "none" });
      });
      return () => {
        timer.current = null;
        fill.current = null;
      };
    },
    { scope: panel, dependencies: [activeId], revertOnUpdate: true },
  );

  // Not on hover: the panel is nearly full width, so a resting mouse would stop it for good.
  useEffect(() => {
    const hold = keyboardFocus || playing || !inView;
    timer.current?.paused(hold);
    fill.current?.paused(hold);
  }, [keyboardFocus, playing, inView, activeId]);

  return (
    <section id="insights" className="scroll-mt-24">
      <div className="mx-auto flex max-w-6xl flex-col gap-10 px-4 py-24">
        <SectionHeading
          lead="Insights on"
          rest="every conversation."
          text="Every call and chat is graded for accuracy, tone and policy. Failing patterns turn into suggested improvements to the employee. Pick a call to listen to it."
        />
        <ScrollReveal>
          <div
            ref={panel}
            data-reveal
            className="grid overflow-hidden rounded-3xl border bg-card shadow-sm lg:grid-cols-[320px_1fr]"
            onFocus={(e) => setKeyboardFocus(e.target.matches(":focus-visible"))}
            onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setKeyboardFocus(false)}
          >
            <div className="flex flex-col gap-4 border-b p-3 lg:border-r lg:border-b-0">
              <span className="flex items-center justify-between px-3 pt-2 text-sm font-semibold">
                Recent calls <span className="font-normal text-muted-foreground tabular-nums">{CALLS.length}</span>
              </span>
              <div className="flex flex-col gap-1">
                {CALLS.map((c) => (
                  <Button
                    key={c.id}
                    variant="ghost"
                    aria-pressed={c.id === activeId}
                    className={cn("relative h-auto justify-start gap-3 overflow-hidden rounded-xl px-3 py-2.5 text-left transition-colors duration-300", c.id === activeId && "bg-muted")}
                    onClick={() => setActiveId(c.id)}
                  >
                    {/* Fills while the call is on screen; full means the next call opens. Stays empty under reduced motion. */}
                    {c.id === activeId && <span ref={progress} aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 origin-left scale-x-0 bg-primary" />}
                    <span className={cn("size-2 shrink-0 rounded-full", c.status === "Success" ? "bg-success" : "bg-warning")} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate font-medium">{c.topic}</span>
                      <span className="truncate text-xs font-normal text-muted-foreground">{c.subtitle}</span>
                    </span>
                    <span className="self-start text-xs font-normal text-muted-foreground tabular-nums">{clock(c.length)}</span>
                  </Button>
                ))}
              </div>
              <Trends call={call} />
            </div>

            {/* Keyed so the player and its state start fresh for each call. */}
            <div key={call.id} className="flex min-w-0 flex-col gap-6 p-4 sm:p-6">
              <div data-anim className="flex items-start gap-4">
                <Avatar className="size-14 rounded-2xl">
                  <AvatarFallback className="rounded-2xl text-lg">{call.caller[0]}</AvatarFallback>
                </Avatar>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-xl font-semibold tracking-tight sm:text-2xl">
                    {call.caller}
                  </span>
                  <span className="truncate text-sm text-muted-foreground">{call.subtitle}</span>
                  <CopyId id={call.id} />
                </span>
              </div>

              <dl data-anim className="flex flex-wrap gap-x-10 gap-y-3 text-sm">
                {[
                  ["Call completed", call.completed],
                  ["Call duration", clock(call.length)],
                ].map(([k, v]) => (
                  <div key={k} className="flex flex-col gap-1">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="font-medium">{v}</dd>
                  </div>
                ))}
                <div className="flex flex-col gap-1">
                  <dt className="text-muted-foreground">Call status</dt>
                  <dd className={cn("font-medium", call.status === "Success" ? "text-success" : "text-warning")}>{call.status}</dd>
                </div>
              </dl>

              <div data-anim>
                <Player call={call} onPlaying={setPlaying} />
              </div>

              <div data-anim className="grid grid-cols-2 overflow-hidden rounded-2xl border sm:grid-cols-4 [&>*]:border-border">
                {[
                  { label: "Criteria met", text: `${met}/${total}`, count: undefined, good: met === total },
                  ...call.scores.map((s) => ({ label: s.label, text: `${s.value}%`, count: s.value, good: s.value >= 80 })),
                ].map((s, i) => (
                  <div key={s.label} className={cn("flex flex-col gap-1 p-4", i % 2 === 1 && "border-l", i > 1 && "border-t sm:border-t-0", i === 2 && "sm:border-l")}>
                    <span data-count={s.count} className={cn("text-3xl font-semibold tracking-tight tabular-nums", s.good ? "text-success" : "text-warning")}>
                      {s.text}
                    </span>
                    <span className="text-sm text-muted-foreground">{s.label}</span>
                  </div>
                ))}
              </div>

              <div className="flex flex-col gap-3">
                <span className="flex items-center justify-between text-sm">
                  <span className="font-semibold">Issues in this call</span>
                  <span className="text-muted-foreground">{call.issues.length} flagged</span>
                </span>
                <div className="flex flex-col divide-y rounded-2xl border">
                  {call.issues.map((issue) => (
                    <div key={issue.title} data-anim className="flex flex-col gap-2 p-4">
                      <span className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" className="rounded-full border-transparent bg-destructive/10 text-destructive">
                          {issue.tag}
                        </Badge>
                        <span className="font-semibold">{issue.title}</span>
                      </span>
                      <p className="text-sm text-pretty text-muted-foreground">{issue.text}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}

"use client";

import { NODE_LABELS, type NodeType, type WorkflowStepExecution } from "@workforce/shared";
import { useEffect, useRef, useState } from "react";
import { SectionHeading } from "@/components/marketing/section-heading";
import { NODE_ICONS, RunStatusBadge } from "@/components/workflows/meta";
import { cn } from "@/lib/utils";

type Status = WorkflowStepExecution["status"];

// A sample journey drawn in plain SVG, with node cards styled like the dashboard's workflow editor.
// Coordinates are in the SVG's own units (W x H); `x` is a node's centre, `y` its top.
const W = 640;
const H = 560;
const NODE_W = 210;
const NODE_H = 58;
type DemoNode = { id: string; type: NodeType; name: string; x: number; y: number };
const NODES: DemoNode[] = [
  { id: "lead", type: "trigger", name: "Website sends a lead", x: 320, y: 20 },
  { id: "call", type: "voice_call", name: "Call the lead", x: 320, y: 120 },
  { id: "booked", type: "condition", name: "Meeting booked?", x: 320, y: 220 },
  { id: "confirm", type: "message", name: "Send the confirmation", x: 165, y: 360 },
  { id: "crm", type: "crm_update", name: "Mark lead as booked", x: 165, y: 470 },
  { id: "wait", type: "wait", name: "Wait 2 days", x: 475, y: 360 },
  { id: "again", type: "voice_call", name: "Call again", x: 475, y: 470 },
];
const BY_ID = Object.fromEntries(NODES.map((n) => [n.id, n]));
// A condition leaves from two points on its bottom edge, like the editor's yes/no handles.
const EDGES: { source: string; target: string; branch?: "yes" | "no" }[] = [
  { source: "lead", target: "call" },
  { source: "call", target: "booked" },
  { source: "booked", target: "confirm", branch: "yes" },
  { source: "confirm", target: "crm" },
  { source: "booked", target: "wait", branch: "no" },
  { source: "wait", target: "again" },
];

function edgePath(e: (typeof EDGES)[number]) {
  const s = BY_ID[e.source]!;
  const t = BY_ID[e.target]!;
  const x1 = e.branch ? s.x + (e.branch === "yes" ? -0.2 : 0.2) * NODE_W : s.x;
  const y1 = s.y + NODE_H;
  const y2 = t.y;
  const mid = (y1 + y2) / 2;
  return x1 === t.x ? `M ${x1} ${y1} L ${t.x} ${y2}` : `M ${x1} ${y1} C ${x1} ${mid}, ${t.x} ${mid}, ${t.x} ${y2}`;
}

// The two runs it plays in turn: one customer books, the next does not.
const RUNS = [
  { label: "Priya booked a visit", path: ["lead", "call", "booked", "confirm", "crm"] },
  { label: "Arjun did not pick up", path: ["lead", "call", "booked", "wait", "again"] },
];
const STEP_MS = 1100;
const HOLD_MS = 2200;

/** Plays the runs one step at a time, the way a real run fills in on the run page. */
function useDemoRun(active: boolean) {
  const [run, setRun] = useState(0);
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!active) return;
    const path = RUNS[run]!.path;
    const t = setTimeout(
      () => {
        if (step < path.length) setStep(step + 1);
        else {
          setRun((run + 1) % RUNS.length);
          setStep(0);
        }
      },
      step < path.length ? STEP_MS : HOLD_MS,
    );
    return () => clearTimeout(t);
  }, [active, run, step]);

  const path = RUNS[run]!.path;
  const statuses: Record<string, Status> = {};
  path.slice(0, step).forEach((id, i) => {
    // The newest step is still going (a wait waits); everything before it has succeeded.
    statuses[id] = i < step - 1 || step === path.length ? "SUCCEEDED" : BY_ID[id]!.type === "wait" ? "WAITING" : "RUNNING";
  });
  return { run: RUNS[run]!, path, step, statuses };
}

const DOT: Record<Status, string> = {
  SUCCEEDED: "bg-success",
  WAITING: "bg-warning",
  RUNNING: "bg-info motion-safe:animate-pulse",
  FAILED: "bg-destructive",
};

/** A node card: the same parts as the editor's (icon tile, name, type, status dot). */
function NodeCard({ node, status }: { node: DemoNode; status?: Status }) {
  const Icon = NODE_ICONS[node.type];
  return (
    <div
      className={cn(
        "flex h-full items-center gap-2 rounded-lg border bg-card px-3 text-card-foreground shadow-sm transition-[box-shadow,border-color] duration-300 dark:shadow-none",
        (status === "RUNNING" || status === "WAITING") && "border-primary/50 ring-4 ring-primary/10",
      )}
    >
      <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted">
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{node.name}</span>
        <span className="block truncate text-xs text-muted-foreground">{NODE_LABELS[node.type]}</span>
      </span>
      <span className={cn("size-2 shrink-0 rounded-full transition-colors duration-300", status ? DOT[status] : "bg-muted-foreground/20")} />
    </div>
  );
}

export function JourneyCanvas() {
  const ref = useRef<HTMLElement>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setInView(Boolean(e?.isIntersecting)), { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const { run, path, step, statuses } = useDemoRun(inView);
  const done = step === path.length;

  return (
    <section ref={ref} id="journeys" className="scroll-mt-24">
      <div className="mx-auto flex max-w-6xl flex-col gap-10 px-4 py-24">
        <SectionHeading
          lead="Every follow-up."
          rest="One canvas."
          text="Draw what happens next: wait, call, email, update your CRM and branch on what the customer said. Then watch each run go through it."
        />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
          {/* Decorative: the run log beside it says the same in text. Scrolls sideways on narrow phones. */}
          <div aria-hidden className="overflow-x-auto rounded-lg border bg-muted/40 bg-[radial-gradient(var(--border)_1px,transparent_1px)] [background-size:16px_16px]">
            <svg viewBox={`0 0 ${W} ${H}`} className="mx-auto block w-full min-w-[34rem] max-w-3xl">
              {EDGES.map((e) => {
                const d = edgePath(e);
                // Drawn in once the run has gone from its source to its target.
                const lit = statuses[e.source] === "SUCCEEDED" && statuses[e.target] !== undefined;
                return (
                  <g key={`${e.source}-${e.target}`}>
                    <path d={d} fill="none" className="stroke-border" strokeWidth={1.5} />
                    <path
                      d={d}
                      fill="none"
                      pathLength={1}
                      strokeDasharray={1}
                      strokeDashoffset={lit ? 0 : 1}
                      strokeWidth={2}
                      strokeLinecap="round"
                      className="stroke-primary transition-[stroke-dashoffset] duration-700 ease-out motion-reduce:transition-none"
                    />
                  </g>
                );
              })}
              {(["yes", "no"] as const).map((b) => {
                const s = BY_ID.booked!;
                return (
                  <text key={b} x={s.x + (b === "yes" ? -0.2 : 0.2) * NODE_W} y={s.y + NODE_H + 18} textAnchor="middle" className="fill-muted-foreground text-[11px]">
                    {b}
                  </text>
                );
              })}
              {NODES.map((n) => (
                <foreignObject key={n.id} x={n.x - NODE_W / 2} y={n.y} width={NODE_W} height={NODE_H} className="overflow-visible">
                  <NodeCard node={n} status={statuses[n.id]} />
                </foreignObject>
              ))}
            </svg>
          </div>

          <div className="flex flex-col gap-4 rounded-lg border bg-card p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="flex flex-col">
                <span className="text-sm font-semibold">Run</span>
                <span className="text-xs text-muted-foreground">{run.label}</span>
              </span>
              <RunStatusBadge status={done ? "COMPLETED" : "RUNNING"} />
            </div>
            <ol className="flex flex-col gap-1" aria-live="polite">
              {path.map((id) => {
                const node = BY_ID[id]!;
                const Icon = NODE_ICONS[node.type];
                const status = statuses[id];
                return (
                  <li
                    key={`${run.label}-${id}`}
                    className={cn(
                      "flex items-center gap-3 rounded-md px-2 py-2 text-sm transition-opacity duration-500",
                      status ? "opacity-100" : "opacity-35",
                      (status === "RUNNING" || status === "WAITING") && "bg-muted",
                    )}
                  >
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted">
                      <Icon className="size-4" aria-hidden />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate font-medium">{node.name}</span>
                      <span className="truncate text-xs text-muted-foreground">{NODE_LABELS[node.type]}</span>
                    </span>
                    <span className={cn("size-2 shrink-0 rounded-full transition-colors duration-300", status ? DOT[status] : "bg-muted-foreground/30")} />
                    <span className="sr-only">{status ? status.toLowerCase() : "not started"}</span>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      </div>
    </section>
  );
}

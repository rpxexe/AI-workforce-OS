"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Popover, PopoverAnchor, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { parseSkipped } from "@/lib/setup-steps";
import { readStored, useStored, writeStored } from "@/lib/stored";
import { employeeFromPath, nextInFlow, SETUP_FLOW, stepPage, TOUR_NAMES, TOURS, type Tour, type TourId } from "@/lib/tours";

// The running tour lives in sessionStorage, so it survives page changes and a reload, and ends with the tab.
const KEY = "tour:active";
type Active = {
  id: TourId;
  step: number;
  employeeId: string | null;
  /** Started from the checklist: the next part of SETUP_FLOW follows, skipping the parts in `done`. */
  flow?: boolean;
  done?: TourId[];
  /** The checklist's localStorage key for skipped steps; skipping a part here records it there. */
  skipKey?: string;
  /** Showing the card before this part instead of its first step. */
  intro?: boolean;
};
/** How long to wait for a step's element before offering to skip it. */
const FIND_MS = 5_000;

const read = (raw: string | null): Active | null => {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Active;
    return value.id in TOURS ? value : null;
  } catch {
    return null;
  }
};
const save = (value: Active | null) => writeStored("session", KEY, value && JSON.stringify(value));

/**
 * Starts a tour at its first step; `employeeId` fills in the steps on an employee's pages. With `flow`, the setup
 * parts after it follow one by one, leaving out those in `done`.
 */
export function startTour(id: TourId, employeeId: string | null = null, flow?: { done: TourId[]; skipKey?: string }) {
  save({ id, step: 0, employeeId, ...(flow && { flow: true, done: flow.done, skipKey: flow.skipKey }) });
}

/** The visible element: Next keeps pages you left in the DOM, hidden, so the first visible match wins. */
function findVisible(selector: string) {
  for (const el of document.querySelectorAll<HTMLElement>(selector)) if (el.getClientRects().length > 0) return el;
  return null;
}
const byTarget = (target: string) => `[data-tour="${CSS.escape(target)}"]`;

/** CardTitle or PopoverTitle (and their descriptions): the same text in a floating card or a bubble. */
type TextPart = ComponentType<{ className?: string; children?: ReactNode }>;

type Box = { top: number; left: number; width: number; height: number };
const same = (a: Box | null, b: Box | null) => a?.top === b?.top && a?.left === b?.left && a?.width === b?.width && a?.height === b?.height;

/** A card at the top centre of the page, for steps with nothing to point at. */
function FloatingCard({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Card role="dialog" aria-label={label} className="fixed top-20 left-1/2 z-50 w-80 -translate-x-1/2 gap-0 p-4 shadow-lg">
      {children}
    </Card>
  );
}

/** Mounted once in the app shell: draws the running tour's spotlight and bubble. */
export function GuidedTour() {
  const active = read(useStored("session", KEY));
  const router = useRouter();
  const pathname = usePathname();
  const tour: Tour | null = active ? TOURS[active.id] : null;
  const step = tour && active && !active.intro ? tour.steps[active.step] : undefined;
  const page = step && active ? stepPage(step, active.employeeId) : undefined;
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [lost, setLost] = useState(false);

  const end = () => save(null);
  const go = (to: number) => {
    if (!tour || !active) return;
    // The employee just created becomes the one the rest of the flow is about.
    const employeeId = (step?.captureEmployee && employeeFromPath(window.location.pathname)) || active.employeeId;
    if (to < tour.steps.length) return save({ ...active, employeeId, step: Math.max(0, to) });
    if (tour.done) toast.success(tour.done);
    const next = active.flow ? nextInFlow(active.id, active.done ?? []) : null;
    if (next) return save({ ...active, id: next, step: 0, employeeId, intro: true });
    end();
    if (active.flow) toast.success(TOUR_NAMES.flowDone);
  };
  // The frame loop below calls the latest `go`, not the one from when the step started.
  const goRef = useRef(go);
  useEffect(() => {
    goRef.current = go;
  });

  // Open the step's page when the person is elsewhere (a click step usually got them there already).
  useEffect(() => {
    if (page && pathname !== page.split("?")[0]) router.push(page);
  }, [page, pathname, router]);

  // Find the element (it may render late) and follow it on screen every frame; wait steps also watch for `until`.
  useEffect(() => {
    if (!step || !active) return;
    const at = active.step;
    const started = Date.now();
    let frame = 0;
    let first = true;
    let found: HTMLElement | null = null;
    let last: Box | null = null;
    const tick = () => {
      // Forget the previous step's element on the first frame, not in the effect body (no cascading render).
      if (first) {
        first = false;
        setEl(null);
        setBox(null);
        setLost(false);
      }
      if (step.advanceOn === "wait" && step.until && findVisible(step.until)) return goRef.current(at + 1);
      if (step.target && (!found || !found.isConnected || found.getClientRects().length === 0)) {
        found = findVisible(byTarget(step.target));
        if (found) {
          found.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
          setEl(found);
          setLost(false);
        } else if (step.advanceOn !== "wait" && Date.now() - started > FIND_MS) setLost(true);
      }
      const r = found?.isConnected ? found.getBoundingClientRect() : undefined;
      const next = r ? { top: r.top, left: r.left, width: r.width, height: r.height } : null;
      if (!same(next, last)) setBox((last = next));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // Restart only when the step changes or the page does; `active` is re-read from storage on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, active?.step, active?.id, pathname]);

  // Click steps: the person's own click on the element moves the tour on (and still does what the button does).
  useEffect(() => {
    if (!step?.target || step.advanceOn !== "click" || !active) return;
    const selector = byTarget(step.target);
    const onClick = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest(selector)) go(active.step + 1);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  });

  if (!tour || !active) return null;
  /** Skips this part of the flow: marked skipped on the checklist, then the card before the next part. */
  const skipPart = () => {
    if (active.skipKey) {
      const list = parseSkipped(readStored("local", active.skipKey));
      if (!list.includes(active.id)) writeStored("local", active.skipKey, JSON.stringify([...list, active.id]));
    }
    const next = nextInFlow(active.id, active.done ?? []);
    if (next) save({ ...active, id: next, step: 0, intro: true });
    else end();
  };
  const part = active.flow ? (SETUP_FLOW as readonly TourId[]).indexOf(active.id) : -1;
  const partLabel = part >= 0 ? `Part ${part + 1} of ${SETUP_FLOW.length}` : null;

  // Between parts of the flow: what comes next, and the choice to start it, skip it or stop.
  if (active.intro) {
    return (
      <FloatingCard label={`${partLabel ?? ""} ${tour.title}`}>
        <div className="flex flex-col gap-1 text-sm">
          <span className="text-xs text-muted-foreground">{partLabel}</span>
          <CardTitle>{tour.title}</CardTitle>
          <CardDescription>{tour.summary}</CardDescription>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" onClick={end}>
            End tour
          </Button>
          <div className="ml-auto flex gap-2">
            <Button variant="outline" size="sm" onClick={skipPart}>
              Skip
            </Button>
            <Button size="sm" onClick={() => save({ ...active, intro: false })}>
              Start
            </Button>
          </div>
        </div>
      </FloatingCard>
    );
  }

  if (!step) return null;
  const count = `${partLabel ? `${partLabel} · ` : ""}Step ${active.step + 1} of ${tour.steps.length}`;
  const lastStep = active.step === tour.steps.length - 1;
  const waiting = step.advanceOn === "wait";
  const actions = (skip: boolean) => (
    <div className="mt-4 flex flex-wrap items-center gap-2">
      <Button variant="ghost" size="sm" onClick={end}>
        End tour
      </Button>
      {active.flow && (
        <Button variant="ghost" size="sm" onClick={skipPart}>
          Skip part
        </Button>
      )}
      <div className="ml-auto flex gap-2">
        {active.step > 0 && (
          <Button variant="outline" size="sm" onClick={() => go(active.step - 1)}>
            Back
          </Button>
        )}
        {(skip || step.advanceOn === "next") && (
          <Button size="sm" onClick={() => go(active.step + 1)}>
            {skip ? "Skip" : lastStep ? "Done" : "Next"}
          </Button>
        )}
      </div>
    </div>
  );
  const header = (title: string, body: string, Title: TextPart, Description: TextPart) => (
    <div className="flex flex-col gap-1 text-sm">
      <span className="text-xs text-muted-foreground" aria-live="polite">
        {tour.title} · {count}
      </span>
      <Title className="flex items-center gap-2">
        {waiting && <Spinner className="text-muted-foreground" aria-hidden />}
        {title}
      </Title>
      <Description>{body}</Description>
    </div>
  );

  if (!el) {
    // A wait step with nothing to point at, or an element that never showed up.
    if (step.target && !lost) return null;
    return (
      <FloatingCard label={`${tour.title}, ${count}`}>
        {lost ? header("Can't find this button", "It may be on another page, or your role cannot see it. Skip this step or end the tour.", CardTitle, CardDescription) : header(step.title, step.body, CardTitle, CardDescription)}
        {actions(lost)}
      </FloatingCard>
    );
  }

  return (
    <>
      {box && (
        // Visual only: the dimmed page with a hole around the element; clicks pass through to the real page.
        <div
          aria-hidden
          className="pointer-events-none fixed z-50 rounded-md ring-2 ring-primary shadow-[0_0_0_9999px_color-mix(in_oklab,var(--background)_55%,transparent)] transition-all duration-200 motion-reduce:transition-none"
          style={{ top: box.top - 4, left: box.left - 4, width: box.width + 8, height: box.height + 8 }}
        />
      )}
      <Popover open onOpenChange={() => {}}>
        <PopoverAnchor virtualRef={{ current: el }} />
        <PopoverContent
          side={step.side ?? "bottom"}
          align="start"
          sideOffset={10}
          updatePositionStrategy="always"
          className="w-80"
          onEscapeKeyDown={end}
          onInteractOutside={(e) => e.preventDefault()}
          aria-label={`${tour.title}, ${count}`}
        >
          <PopoverHeader>{header(step.title, step.body, PopoverTitle, PopoverDescription)}</PopoverHeader>
          {actions(false)}
        </PopoverContent>
      </Popover>
    </>
  );
}

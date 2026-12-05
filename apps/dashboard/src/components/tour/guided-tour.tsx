"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Popover, PopoverAnchor, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle } from "@/components/ui/popover";
import { useStored, writeStored } from "@/lib/stored";
import { stepPage, TOURS, type Tour, type TourId } from "@/lib/tours";

// The running tour lives in sessionStorage, so it survives page changes and a reload, and ends with the tab.
const KEY = "tour:active";
type Active = { id: TourId; step: number; employeeId: string | null };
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

/** Starts a tour from its first step; `employeeId` fills in the steps on an employee's pages. */
export function startTour(id: TourId, employeeId: string | null = null) {
  save({ id, step: 0, employeeId });
}

/** The visible element for a step: Next keeps pages you left in the DOM, hidden, so the first visible match wins. */
function findTarget(target: string) {
  for (const el of document.querySelectorAll<HTMLElement>(`[data-tour="${CSS.escape(target)}"]`)) if (el.getClientRects().length > 0) return el;
  return null;
}

type Box = { top: number; left: number; width: number; height: number };
const same = (a: Box | null, b: Box | null) => a?.top === b?.top && a?.left === b?.left && a?.width === b?.width && a?.height === b?.height;

/** Mounted once in the app shell: draws the running tour's spotlight and bubble. */
export function GuidedTour() {
  const active = read(useStored("session", KEY));
  const router = useRouter();
  const pathname = usePathname();
  const tour: Tour | null = active ? TOURS[active.id] : null;
  const step = tour && active ? tour.steps[active.step] : undefined;
  const page = step && active ? stepPage(step, active.employeeId) : undefined;
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [lost, setLost] = useState(false);

  const end = () => save(null);
  const go = (to: number) => {
    if (!tour || !active) return;
    if (to >= tour.steps.length) {
      end();
      if (tour.done) toast.info(tour.done);
      return;
    }
    save({ ...active, step: Math.max(0, to) });
  };

  // Open the step's page when the person is elsewhere (a click step usually got them there already).
  useEffect(() => {
    if (page && pathname !== page) router.push(page);
  }, [page, pathname, router]);

  // Find the element (it may render late), then follow it on screen every frame: scrolling, resizing, layout shifts.
  useEffect(() => {
    if (!step) return;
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
      if (!found || !found.isConnected || found.getClientRects().length === 0) {
        found = findTarget(step.target);
        if (found) {
          found.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
          setEl(found);
          setLost(false);
        } else if (Date.now() - started > FIND_MS) setLost(true);
      }
      const r = found?.getBoundingClientRect();
      const next = r ? { top: r.top, left: r.left, width: r.width, height: r.height } : null;
      if (!same(next, last)) setBox((last = next));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [step, pathname]);

  // Click steps: the person's own click on the element moves the tour on (and still does what the button does).
  useEffect(() => {
    if (!step || step.advanceOn !== "click" || !active) return;
    const onClick = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest(`[data-tour="${CSS.escape(step.target)}"]`)) go(active.step + 1);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  });

  if (!tour || !step || !active) return null;
  const count = `Step ${active.step + 1} of ${tour.steps.length}`;
  const last = active.step === tour.steps.length - 1;
  const actions = (skip: boolean) => (
    <div className="mt-4 flex items-center gap-2">
      <Button variant="ghost" size="sm" onClick={end}>
        End tour
      </Button>
      <div className="ml-auto flex gap-2">
        {active.step > 0 && (
          <Button variant="outline" size="sm" onClick={() => go(active.step - 1)}>
            Back
          </Button>
        )}
        {(skip || step.advanceOn === "next") && (
          <Button size="sm" onClick={() => go(active.step + 1)}>
            {skip ? "Skip" : last ? "Done" : "Next"}
          </Button>
        )}
      </div>
    </div>
  );
  const progress = (
    <span className="text-xs text-muted-foreground" aria-live="polite">
      {tour.title} · {count}
    </span>
  );

  if (!el) {
    if (!lost) return null;
    // The element never showed up: say so where the bubble would be, top centre.
    return (
      <Card role="dialog" aria-label={`${tour.title}, ${count}`} className="fixed top-20 left-1/2 z-50 w-80 -translate-x-1/2 gap-0 p-4 shadow-lg">
        <div className="flex flex-col gap-1 text-sm">
          {progress}
          <CardTitle>Can&apos;t find this button</CardTitle>
          <CardDescription>It may be on another page, or your role cannot see it. Skip this step or end the tour.</CardDescription>
        </div>
        {actions(true)}
      </Card>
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
          <PopoverHeader>
            {progress}
            <PopoverTitle>{step.title}</PopoverTitle>
            <PopoverDescription>{step.body}</PopoverDescription>
          </PopoverHeader>
          {actions(false)}
        </PopoverContent>
      </Popover>
    </>
  );
}

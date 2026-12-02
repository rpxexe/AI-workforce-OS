"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { useRef } from "react";

gsap.registerPlugin(useGSAP);

/**
 * Plays its `[data-msg]` children in turn (by `data-order`, else document order), holds, fades them out and starts again.
 * A `[data-typing]` child opens, shows for a moment and collapses before the next one: a typing indicator.
 * A `[data-grow]` child opens from zero height (a new row arriving); a `[data-write]` child is revealed left to right (text being written).
 * A `[data-clock="<seconds>"]` element ticks as mm:ss.
 * With reduced motion nothing animates: every message shows and typing indicators stay hidden (their default classes).
 */
export function InTurn({ children, className }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      const items = gsap.utils
        .toArray<HTMLElement>("[data-msg]", ref.current)
        .map((el, i) => ({ el, order: Number(el.dataset.order ?? i) }))
        .sort((a, b) => a.order - b.order)
        .map((x) => x.el);
      gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
        const tl = gsap.timeline({ repeat: -1, repeatDelay: 0.4, delay: 0.6 });
        for (const el of items) {
          if (el.dataset.typing !== undefined)
            tl.fromTo(el, { autoAlpha: 0, height: 0 }, { autoAlpha: 1, height: "auto", duration: 0.25 }, "+=0.35").to(el, { autoAlpha: 0, height: 0, duration: 0.2 }, "+=1");
          else if (el.dataset.grow !== undefined)
            tl.fromTo(el, { autoAlpha: 0, height: 0 }, { autoAlpha: 1, height: "auto", duration: 0.45, ease: "power2.out" }, "+=0.35");
          else if (el.dataset.write !== undefined) tl.from(el, { clipPath: "inset(0 100% 0 0)", duration: 1.6, ease: "none" }, "+=0.35");
          else tl.from(el, { autoAlpha: 0, y: 10, duration: 0.45, ease: "power2.out" }, "+=0.35");
        }
        tl.to(items.filter((el) => el.dataset.typing === undefined), { autoAlpha: 0, duration: 0.4 }, "+=4");
        // A ticking mm:ss clock, starting from data-clock seconds. Writes the DOM only when the second changes.
        for (const el of gsap.utils.toArray<HTMLElement>("[data-clock]", ref.current)) {
          const start = Number(el.dataset.clock);
          const t = { s: start };
          let shown = -1;
          gsap.to(t, {
            s: start + 3600,
            duration: 3600,
            ease: "none",
            repeat: -1,
            onUpdate: () => {
              const s = Math.floor(t.s);
              if (s === shown) return;
              shown = s;
              el.textContent = `${String(Math.floor(s / 60) % 100).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
            },
          });
        }
      });
    },
    { scope: ref },
  );
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}

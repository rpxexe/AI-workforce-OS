"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { useRef } from "react";

gsap.registerPlugin(useGSAP);

/**
 * Cycles through its `[data-slide]` children (stacked in one grid cell) and lights the matching `[data-chip]`.
 * Before hydration and with reduced motion, the first slide shows alone.
 */
export function HeroCycle({ children, className }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      const slides = gsap.utils.toArray<HTMLElement>("[data-slide]", ref.current);
      const chips = gsap.utils.toArray<HTMLElement>("[data-chip]", ref.current);
      if (slides.length < 2) return;
      gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
        // Start states set once; the loop only uses .to (a fromTo renders immediately and would hide slide 0 at build time).
        gsap.set(slides.slice(1), { y: 12 });
        const tl = gsap.timeline({ repeat: -1 });
        slides.forEach((slide, i) => {
          const next = (i + 1) % slides.length;
          tl.to({}, { duration: 3 }) // hold
            .to(slide, { autoAlpha: 0, y: -12, duration: 0.5, ease: "power2.in" })
            .to(chips[i] ?? {}, { opacity: 0.4, duration: 0.3 }, "<")
            .to(slides[next]!, { autoAlpha: 1, y: 0, duration: 0.5, ease: "power2.out" })
            .to(chips[next] ?? {}, { opacity: 1, duration: 0.3 }, "<");
        });
      });
    },
    { scope: ref },
  );
  return (
    <div ref={ref} className={className} aria-hidden>
      {children}
    </div>
  );
}

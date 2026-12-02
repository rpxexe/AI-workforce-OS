"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useRef } from "react";

gsap.registerPlugin(ScrollTrigger, useGSAP);

/**
 * Desktop with motion: pins its content and scrubs through the `[data-step]` / `[data-panel]` pairs, one at a time.
 * Otherwise (mobile, reduced motion, before hydration) every step and panel simply shows in order.
 */
export function ChannelsPin({ children, className }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      const steps = gsap.utils.toArray<HTMLElement>("[data-step]", ref.current);
      const panels = gsap.utils.toArray<HTMLElement>("[data-panel]", ref.current);
      gsap.matchMedia().add("(min-width: 768px) and (prefers-reduced-motion: no-preference)", () => {
        // Full-screen height only while pinned; otherwise the section is as tall as its content.
        gsap.set(ref.current, { minHeight: "100svh" });
        gsap.set(panels, { gridArea: "1 / 1" });
        gsap.set(panels.slice(1), { autoAlpha: 0, y: 24 });
        gsap.set(steps.slice(1), { opacity: 0.35 });
        const tl = gsap.timeline({
          scrollTrigger: { trigger: ref.current, pin: true, start: "top top", end: `+=${(panels.length - 1) * 70}%`, scrub: 0.5 },
        });
        for (let i = 1; i < panels.length; i++)
          tl.to(panels[i - 1]!, { autoAlpha: 0, y: -24 })
            .to(steps[i - 1]!, { opacity: 0.35 }, "<")
            .to(panels[i]!, { autoAlpha: 1, y: 0 })
            .to(steps[i]!, { opacity: 1 }, "<");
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

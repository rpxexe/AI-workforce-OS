"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { useRef } from "react";

gsap.registerPlugin(useGSAP);

/** Plays its `[data-msg]` children in one by one, holds, fades them out and starts again. All shown with reduced motion. */
export function InTurn({ children, className }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      const msgs = gsap.utils.toArray<HTMLElement>("[data-msg]", ref.current);
      gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
        gsap
          .timeline({ repeat: -1, repeatDelay: 0.4, delay: 0.6 })
          .from(msgs, { autoAlpha: 0, y: 10, duration: 0.45, ease: "power2.out", stagger: 1.3 })
          .to(msgs, { autoAlpha: 0, duration: 0.4 }, "+=4");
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

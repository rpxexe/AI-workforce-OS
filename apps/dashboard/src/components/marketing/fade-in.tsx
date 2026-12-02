"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useRef } from "react";

gsap.registerPlugin(ScrollTrigger, useGSAP);

/**
 * Fades and lifts its `[data-reveal]` children in (or itself, when it has none), staggered, when it scrolls into view.
 * Below the fold only: above it, the hide-then-fade at hydration would flicker. Content is in the server HTML; with
 * reduced motion nothing animates.
 */
export function FadeIn({ children, className }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      const el = ref.current;
      if (!el) return;
      const items = gsap.utils.toArray<HTMLElement>("[data-reveal]", el);
      gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from(items.length ? items : el, {
          autoAlpha: 0,
          y: 24,
          duration: 0.8,
          ease: "power3.out",
          stagger: 0.08,
          scrollTrigger: { trigger: el, start: "top 85%", once: true },
        });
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

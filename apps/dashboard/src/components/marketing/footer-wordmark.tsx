"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useRef } from "react";
import { Logo } from "@/components/logo";

gsap.registerPlugin(ScrollTrigger, useGSAP);

/** The wordmark across the bottom of every marketing page, rising into place as the footer scrolls in. Decorative. */
export function FooterWordmark() {
  const ref = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from("[data-wordmark]", {
          yPercent: 45,
          ease: "none",
          scrollTrigger: { trigger: ref.current, start: "top bottom", end: "bottom bottom", scrub: true },
        });
      });
    },
    { scope: ref },
  );
  return (
    <div ref={ref} aria-hidden className="pointer-events-none mx-auto max-w-6xl overflow-hidden px-4">
      <div data-wordmark>
        <Logo className="-mb-[6%] h-auto w-full text-muted-foreground/15" />
      </div>
    </div>
  );
}

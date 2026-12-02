"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { useRef } from "react";
import { cn } from "@/lib/utils";

gsap.registerPlugin(useGSAP);

// Resting heights (in % of the box), so the static waveform (reduced motion, before hydration) still reads as a voice.
const BARS = [35, 70, 50, 100, 60, 80, 40, 65, 30];
// Dense: more bars, lower and calmer, for the wide headline chip.
const DENSE = [40, 55, 35, 60, 45, 58, 38, 52, 42, 60, 36, 50, 44, 57, 39, 54, 41, 59, 37, 48, 43, 56];

/** The voice waveform, Avoxbot's signature mark. Decorative. */
export function Waveform({ className, dense = false }: { className?: string; dense?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  useGSAP(
    () => {
      gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
        gsap.utils.toArray<HTMLElement>("[data-bar]", ref.current).forEach((bar) => {
          gsap.to(bar, {
            scaleY: () => gsap.utils.random(dense ? 0.55 : 0.25, 1),
            duration: () => gsap.utils.random(0.25, 0.5),
            ease: "sine.inOut",
            repeat: -1,
            repeatRefresh: true,
            yoyo: true,
          });
        });
      });
    },
    { scope: ref },
  );
  return (
    <span ref={ref} aria-hidden className={cn("inline-flex h-full items-center gap-[3px]", className)}>
      {(dense ? DENSE : BARS).map((h, i) => (
        <span key={i} data-bar className="w-[3px] origin-center rounded-full bg-foreground" style={{ height: `${h}%` }} />
      ))}
    </span>
  );
}

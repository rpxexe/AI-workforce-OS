"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { Bot, Mail, MessageCircle, MessagesSquare } from "lucide-react";
import { useRef } from "react";

gsap.registerPlugin(useGSAP);

// The employee, then the channels it answers on (WhatsApp, web chat, email).
const ICONS = [Bot, MessageCircle, MessagesSquare, Mail];

/**
 * The headline chip's icons, stacked in one cell: the next one slides in from the right and bumps the current one out
 * to the left, looping.
 * Before hydration and with reduced motion, only the robot shows. Decorative.
 */
export function IconCycle() {
  const ref = useRef<HTMLSpanElement>(null);
  useGSAP(
    () => {
      const icons = gsap.utils.toArray<SVGElement>("[data-icon]", ref.current);
      gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
        // Waiting icons sit just off the right edge (the chip clips them).
        gsap.set(icons.slice(1), { xPercent: 110, autoAlpha: 1 });
        const tl = gsap.timeline({ repeat: -1 });
        icons.forEach((icon, i) => {
          const next = icons[(i + 1) % icons.length]!;
          tl.to({}, { duration: 1.6 }) // hold
            // The next icon rushes in from the right and overshoots a little...
            .fromTo(next, { xPercent: 110 }, { xPercent: 0, duration: 0.55, ease: "back.out(2.2)", immediateRender: false })
            // ...bumping the current one out to the left as it arrives.
            .to(icon, { xPercent: -120, duration: 0.3, ease: "power3.in" }, "<0.12");
        });
      });
    },
    { scope: ref },
  );
  return (
    <span ref={ref} aria-hidden className="grid size-[0.45em] overflow-hidden">
      {ICONS.map((Icon, i) => (
        <Icon key={i} data-icon className={i === 0 ? "size-full [grid-area:1/1]" : "invisible size-full [grid-area:1/1]"} />
      ))}
    </span>
  );
}

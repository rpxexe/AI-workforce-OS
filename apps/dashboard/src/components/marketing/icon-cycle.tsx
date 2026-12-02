"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { Bot, Mail, MessageCircle, MessagesSquare } from "lucide-react";
import { useRef } from "react";
import { cn } from "@/lib/utils";

gsap.registerPlugin(useGSAP);

// The employee, then the channels it answers on (WhatsApp, web chat, email).
const ICONS = [Bot, MessageCircle, MessagesSquare, Mail];

/**
 * The headline chip's icons, solid, stacked in one cell: the current one spins away as the next pops in, looping.
 * Solid: filled in the text colour, their inner lines cut out in the chip's colour (stroke = bg-muted).
 * Before hydration and with reduced motion, only the robot shows. Decorative.
 */
export function IconCycle() {
  const ref = useRef<HTMLSpanElement>(null);
  useGSAP(
    () => {
      const icons = gsap.utils.toArray<SVGElement>("[data-icon]", ref.current);
      gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
        // Waiting icons sit shrunk to nothing, turned back a quarter.
        gsap.set(icons, { transformOrigin: "50% 50%" });
        gsap.set(icons.slice(1), { scale: 0, rotate: -90, autoAlpha: 1 });
        const tl = gsap.timeline({ repeat: -1 });
        icons.forEach((icon, i) => {
          const next = icons[(i + 1) % icons.length]!;
          tl.to({}, { duration: 1.6 }) // hold
            // The current icon winds up and spins away...
            .to(icon, { scale: 0, rotate: 90, duration: 0.3, ease: "back.in(2)" })
            // ...and the next pops in with a springy settle.
            .fromTo(next, { scale: 0, rotate: -90 }, { scale: 1, rotate: 0, duration: 0.7, ease: "elastic.out(1, 0.55)", immediateRender: false }, "-=0.05");
        });
      });
    },
    { scope: ref },
  );
  return (
    <span ref={ref} aria-hidden className="grid size-[0.55em]">
      {ICONS.map((Icon, i) => (
        <Icon key={i} data-icon strokeWidth={1.5} className={cn("size-full fill-current stroke-muted [grid-area:1/1]", i > 0 && "invisible")} />
      ))}
    </span>
  );
}

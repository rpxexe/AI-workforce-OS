"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { Bot, Mail, MessageCircle, MessagesSquare } from "lucide-react";
import { useRef } from "react";
import { ICON_EVENT } from "@/components/marketing/particle-morph";
import { cn } from "@/lib/utils";

gsap.registerPlugin(useGSAP);

// The employee, then the channels it answers on (WhatsApp, web chat, email).
const ICONS = [Bot, MessageCircle, MessagesSquare, Mail];
// Solid: filled in the text colour, inner lines cut out in the chip's colour.
const SOLID = "size-full fill-current stroke-muted [grid-area:1/1]";

/**
 * The headline chip's icons, solid, stacked in one cell: the current one spins away as the next pops in, looping.
 * Solid: filled in the text colour, their inner lines cut out in the chip's colour (stroke = bg-muted).
 * Before hydration and with reduced motion, only the robot shows. Decorative.
 */
export function IconCycle() {
  const ref = useRef<HTMLSpanElement>(null);
  useGSAP(
    () => {
      const icons = gsap.utils.toArray<HTMLElement>("[data-icon]", ref.current);
      gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
        // Waiting icons sit shrunk to nothing, turned back a quarter.
        gsap.set(icons, { transformOrigin: "50% 50%" });
        gsap.set(icons.slice(1), { scale: 0, rotate: -90, autoAlpha: 1 });
        const tl = gsap.timeline({ repeat: -1 });
        icons.forEach((icon, i) => {
          const next = icons[(i + 1) % icons.length]!;
          tl.to({}, { duration: 1.6 }) // hold
            // Tells the hero particles (ParticleMorph) to re-form into the next icon as this one leaves.
            .call(() => dispatchEvent(new CustomEvent(ICON_EVENT, { detail: (i + 1) % icons.length })))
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
        <span key={i} data-icon className={cn("grid size-full [grid-area:1/1]", i > 0 && "invisible")}>
          {/* The robot's antenna is a line: filled it becomes a triangle, so it stays a stroke in the text colour. */}
          <Icon strokeWidth={1.5} className={cn(SOLID, Icon === Bot && "[&>path:first-of-type]:fill-none [&>path:first-of-type]:stroke-current")} />
          {/* Mail draws its envelope after the flap, so filling hides the flap: draw the flap again on top. */}
          {Icon === Mail && <Mail strokeWidth={1.5} className="size-full fill-none stroke-muted [grid-area:1/1] [&_rect]:hidden" />}
        </span>
      ))}
    </span>
  );
}

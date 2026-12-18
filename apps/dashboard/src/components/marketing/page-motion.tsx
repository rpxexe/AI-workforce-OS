"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";

gsap.registerPlugin(ScrollTrigger, SplitText, useGSAP);

// Blocks that rise in as they scroll into view. Sections with their own timelines (use cases, journeys) and anything
// already animated (ScrollReveal's [data-reveal], InTurn's [data-msg]) are left alone.
const ITEMS = ":is(li, [data-slot=card], [data-slot=accordion-item], [data-slot=table], [data-slot=tabs])";
const OWN = "#use-cases, #journeys, [data-hero], [data-reveal], [data-msg]";

/**
 * Scroll motion for the whole landing page, mounted once: section headings rise in word by word from behind a mask,
 * cards and list items fade up a few at a time, and the hero's product frame `[data-tilt]` tilts upright as it scrolls
 * in. Renders nothing. Off under reduced motion, where everything simply shows.
 */
export function PageMotion() {
  useGSAP(() => {
    gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
      const main = document.querySelector("main");
      if (!main) return;

      for (const heading of main.querySelectorAll<HTMLElement>("section h2")) {
        if (heading.closest("[data-hero]")) continue;
        const split = SplitText.create(heading, { type: "words", mask: "words" });
        gsap.from(split.words, {
          yPercent: 110,
          duration: 0.9,
          ease: "power4.out",
          stagger: 0.06,
          scrollTrigger: { trigger: heading, start: "top 88%", once: true },
        });
      }

      // Only the outermost match: a list inside a card moves with its card.
      const items = [...main.querySelectorAll<HTMLElement>(`section ${ITEMS}`)].filter(
        (el) => !el.closest(OWN) && !el.parentElement?.closest(ITEMS) && !el.querySelector("[data-reveal]"),
      );
      gsap.set(items, { autoAlpha: 0, y: 28, filter: "blur(6px)" });
      ScrollTrigger.batch(items, {
        start: "top 90%",
        once: true,
        onEnter: (batch) => gsap.to(batch, { autoAlpha: 1, y: 0, filter: "blur(0px)", duration: 0.8, ease: "power3.out", stagger: 0.08, clearProps: "filter" }),
      });

      const tilt = main.querySelector<HTMLElement>("[data-tilt]");
      if (tilt)
        gsap.fromTo(
          tilt,
          { rotateX: 22, scale: 0.92, y: 40, transformPerspective: 1400, transformOrigin: "50% 0%" },
          { rotateX: 0, scale: 1, y: 0, ease: "none", scrollTrigger: { trigger: tilt, start: "top bottom", end: "top 30%", scrub: 0.6 } },
        );
    });
  });
  return null;
}

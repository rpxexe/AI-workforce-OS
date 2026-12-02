"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import "lenis/dist/lenis.css";

gsap.registerPlugin(ScrollTrigger, useGSAP);

/** Lenis smooth scrolling for the marketing pages, driven by GSAP's ticker so ScrollTrigger stays in sync. */
export function SmoothScroll({ children }: { children: React.ReactNode }) {
  useGSAP(() => {
    const mm = gsap.matchMedia();
    // With reduced motion Lenis never starts: native scrolling and anchor jumps (sections carry scroll-mt-24 for the header).
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      const lenis = new Lenis();
      lenis.on("scroll", ScrollTrigger.update);
      const tick = (time: number) => lenis.raf(time * 1000);
      gsap.ticker.add(tick);
      gsap.ticker.lagSmoothing(0);
      // Same-page hash links: Lenis's own `anchors` option does not cancel the click, so Next's Link would also jump.
      // Capture phase runs before Link's handler; stopping it leaves one smooth scroll.
      const onClick = (event: MouseEvent) => {
        const link = (event.target as Element | null)?.closest?.("a[href*='#']");
        if (!(link instanceof HTMLAnchorElement) || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
        const url = new URL(link.href);
        if (url.origin !== location.origin || url.pathname !== location.pathname || !url.hash) return;
        const target = document.getElementById(decodeURIComponent(url.hash.slice(1)));
        if (!target) return;
        event.preventDefault();
        event.stopPropagation();
        history.pushState(null, "", url.hash);
        lenis.scrollTo(target, { offset: -96 }); // clear of the sticky header bar (pt-3 + h-16) with a little air
      };
      document.addEventListener("click", onClick, true);
      return () => {
        document.removeEventListener("click", onClick, true);
        gsap.ticker.remove(tick);
        gsap.ticker.lagSmoothing(500, 33);
        lenis.destroy();
      };
    });
    return () => mm.revert();
  });
  return children;
}

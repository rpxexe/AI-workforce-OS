"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

/** The bordered, rounded header bar; it gains a shadow once the page has scrolled. */
export function HeaderShell({ children }: { children: React.ReactNode }) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return (
    // The wrapper spans the width but lets clicks through; only the bar takes them.
    <header className="pointer-events-none sticky top-0 z-40 px-3 pt-3">
      <div
        className={cn(
          "pointer-events-auto relative mx-auto flex h-16 max-w-7xl items-center gap-6 rounded-2xl border bg-background/80 px-4 backdrop-blur-md transition-shadow duration-300 motion-reduce:transition-none",
          scrolled && "shadow-lg",
        )}
      >
        {children}
      </div>
    </header>
  );
}

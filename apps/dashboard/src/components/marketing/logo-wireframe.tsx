"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

// three.js is large: load it in its own chunk, in the browser only.
const WireframeObject = dynamic(() => import("@/components/canvasui/WireframeObject").then((m) => m.WireframeObject), { ssr: false });

/**
 * The Avoxbot mark as a 3D technical drawing (Canvas UI WireframeObject): edges in the text colour, corner nodes and
 * the scan band in the brand colour. Drag to turn it on a mouse; on touch it stays still so the page scrolls. Decorative.
 */
export function LogoWireframe({ className }: { className?: string }) {
  const probe = useRef<HTMLSpanElement>(null);
  const [accent, setAccent] = useState("");
  const [fine, setFine] = useState(false);
  useEffect(() => {
    // shortcut: brand colour read once on mount, so a theme switch shows after reload; watch the class if it matters.
    setAccent(getComputedStyle(probe.current!).color);
    setFine(matchMedia("(pointer: fine)").matches);
  }, []);
  return (
    <div aria-hidden className={cn("relative text-foreground/70", className)}>
      <span ref={probe} hidden className="text-primary" />
      {accent && (
        <WireframeObject
          src="/logo-mark.svg"
          className="size-full"
          nodeColor={accent}
          scale={2.6}
          depth={0.22}
          bevel={0.3}
          topology={0.12}
          glow={0.7}
          scan={0.8}
          orbit={fine}
          zoom={false}
        />
      )}
    </div>
  );
}

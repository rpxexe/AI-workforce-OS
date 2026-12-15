"use client";

import { Bot, Mail, MessageCircle, MessagesSquare } from "lucide-react";
import { useEffect, useRef } from "react";
import { sampleShape } from "@/lib/particle-shapes";
import { cn } from "@/lib/utils";

// Same icons, in the same order, as the headline chip; it announces each swap with ICON_EVENT.
const ICONS = [Bot, MessageCircle, MessagesSquare, Mail];
export const ICON_EVENT = "avoxbot:icon";
// Icons are drawn at this size to be sampled; the 24-unit lucide grid at stroke 1.75 gives ~12 px outlines.
const RASTER = 160;
const ALPHA = 0.4;

type Particle = { x: number; y: number; vx: number; vy: number; seed: number };

async function shapeOf(svg: SVGSVGElement, count: number): Promise<Float32Array> {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = RASTER;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, RASTER, RASTER);
  return sampleShape(ctx.getImageData(0, 0, RASTER, RASTER).data, RASTER, RASTER, count, Math.random);
}

/**
 * Hero background: dots that keep re-forming into the employee and the channels it answers on, as the headline chip
 * swaps its icon (it sends ICON_EVENT). Scatter on each change, drift while they hold, and move out of the pointer's way. Pauses off screen
 * and in a hidden tab; with reduced motion the robot is drawn once and stays still. Decorative.
 */
export function ParticleMorph({ className }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const iconsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const count = canvas.clientWidth < 640 ? 600 : 1400;
    let shapes: Float32Array[] = [];
    let particles: Particle[] = [];
    let shape = 0;
    let width = 0;
    let height = 0;
    let frame = 0;
    let visible = true;
    let next = -1; // a swap announced by the chip, applied on the next frame
    let color = "";
    const pointer = { x: -1e4, y: -1e4 };
    let cancelled = false;

    // Shape coordinates (-0.5..0.5) to canvas pixels: centred on the headline, kept mostly clear of the paragraph.
    const scale = () => Math.min(width * 0.85, height * 0.62, 440);
    const target = (i: number) => {
      const s = shapes[shape]!;
      return { x: width / 2 + s[i * 2]! * scale(), y: height * 0.4 + s[i * 2 + 1]! * scale() };
    };

    const resize = () => {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      color = getComputedStyle(canvas).color;
    };

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = color;
      ctx.globalAlpha = ALPHA;
      for (const p of particles) ctx.fillRect(p.x - 1.25, p.y - 1.25, 2.5, 2.5);
    };

    const step = (now: number) => {
      frame = 0;
      if (!visible || cancelled) return;
      if (next >= 0) {
        shape = next % shapes.length;
        next = -1;
        color = getComputedStyle(canvas).color; // follows a theme switch
        // A small outward kick, so the change reads as the dots scattering and regrouping.
        for (const p of particles) {
          const a = p.seed * Math.PI * 2;
          p.vx += Math.cos(a) * 3;
          p.vy += Math.sin(a) * 3;
        }
      }
      const t = now / 1000;
      particles.forEach((p, i) => {
        const goal = target(i);
        // A spring towards the target with a slow wobble; each dot has its own stiffness, so they arrive in a wave.
        const k = 0.03 + p.seed * 0.03;
        p.vx = (p.vx + (goal.x + Math.sin(t + p.seed * 9) * 1.5 - p.x) * k) * 0.8;
        p.vy = (p.vy + (goal.y + Math.cos(t * 1.3 + p.seed * 7) * 1.5 - p.y) * k) * 0.8;
        const dx = p.x - pointer.x;
        const dy = p.y - pointer.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < 6400) {
          const push = (1 - Math.sqrt(d2) / 80) * 2.4;
          const d = Math.sqrt(d2) || 1;
          p.vx += (dx / d) * push;
          p.vy += (dy / d) * push;
        }
        p.x += p.vx;
        p.y += p.vy;
      });
      draw();
      frame = requestAnimationFrame(step);
    };

    const start = () => {
      if (!frame && visible && !reduced && !document.hidden && shapes.length > 0) frame = requestAnimationFrame(step);
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
    };

    const observer = new ResizeObserver(() => {
      resize();
      if (reduced) {
        particles.forEach((p, i) => Object.assign(p, target(i)));
        draw();
      }
    });
    const seen = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      if (visible) start();
      else stop();
    });
    const onVisibility = () => (document.hidden ? stop() : start());
    const onIcon = (event: Event) => {
      const index = (event as CustomEvent<number>).detail;
      if (Number.isInteger(index)) next = index;
    };
    const onPointer = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      const rect = canvas.getBoundingClientRect();
      pointer.x = event.clientX - rect.left;
      pointer.y = event.clientY - rect.top;
    };

    const svgs = [...iconsRef.current!.querySelectorAll("svg")];
    Promise.all(svgs.map((svg) => shapeOf(svg, count)))
      .then((sampled) => {
        if (cancelled) return;
        shapes = sampled;
        resize();
        // Start scattered across the canvas, so the first robot assembles as the page loads.
        particles = Array.from({ length: count }, (_, i) => {
          const seed = Math.random();
          const at = reduced ? target(i) : { x: Math.random() * width, y: Math.random() * height };
          return { ...at, vx: 0, vy: 0, seed };
        });
        draw();
        observer.observe(canvas);
        seen.observe(canvas);
        document.addEventListener("visibilitychange", onVisibility);
        addEventListener("pointermove", onPointer, { passive: true });
        addEventListener(ICON_EVENT, onIcon);
        start();
      })
      .catch(() => {}); // Decorative: if an icon cannot be drawn, the hero simply has no particles.

    return () => {
      cancelled = true;
      stop();
      observer.disconnect();
      seen.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      removeEventListener("pointermove", onPointer);
      removeEventListener(ICON_EVENT, onIcon);
    };
  }, []);

  return (
    <>
      <canvas ref={canvasRef} aria-hidden className={cn("pointer-events-none text-primary", className)} />
      {/* The icons to sample, drawn in black at the raster size; never shown. */}
      <div ref={iconsRef} hidden>
        {ICONS.map((Icon, i) => (
          <Icon key={i} width={RASTER} height={RASTER} stroke="#000" strokeWidth={1.75} fill="none" />
        ))}
      </div>
    </>
  );
}

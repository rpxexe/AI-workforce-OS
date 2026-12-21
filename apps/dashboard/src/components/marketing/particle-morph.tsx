"use client";

import { Bot, Mail, MessageCircle, MessagesSquare, Phone } from "lucide-react";
import { useEffect, useRef } from "react";
import { sampleShape } from "@/lib/particle-shapes";
import { cn } from "@/lib/utils";

// The employee, then the channels it answers on (voice, WhatsApp, web chat, email). The headline chip shows the same
// icons in the same order and announces each swap with ICON_EVENT.
export const HERO_ICONS = [Bot, Phone, MessageCircle, MessagesSquare, Mail];
export const ICON_EVENT = "avoxbot:icon";
const WORD = "Avoxbot";
// Icons are drawn at this size to be sampled; the 24-unit lucide grid at stroke 1.75 gives ~12 px outlines.
const RASTER = 160;
// The word opens the show for this long before the particles follow the chip.
const INTRO_MS = 3200;
// A shape change ripples through the dots over this long, so they leave in a wave rather than all at once.
const WAVE_MS = 450;

type Particle = { x: number; y: number; vx: number; vy: number; seed: number; accent: boolean; moved: boolean };

async function sampleImage(src: string, width: number, height: number, count: number): Promise<Float32Array> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, width, height);
  return sampleShape(ctx.getImageData(0, 0, width, height).data, width, height, count, Math.random);
}

const iconShape = (svg: SVGSVGElement, count: number) =>
  sampleImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`, RASTER, RASTER, count);

async function wordShape(font: string, count: number): Promise<Float32Array> {
  await document.fonts.ready;
  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 180;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.font = `700 150px ${font}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(WORD, 360, 95, 700);
  return sampleShape(ctx.getImageData(0, 0, 720, 180).data, 720, 180, count, Math.random);
}

/**
 * Hero background, filling the first screen: dots first spell the brand, then re-form into the employee and each channel as the headline chip swaps its icon. The figure
 * sits in the right column on wide screens and behind the headline on small ones. Dots scatter as the page scrolls
 * and move out of the pointer's way. Pauses off screen and in a hidden tab; with reduced motion the word is drawn
 * once and stays still. Decorative.
 */
export function ParticleMorph({ className }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const iconsRef = useRef<HTMLDivElement>(null);
  const accentRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const small = canvas.clientWidth < 640;
    const count = small ? 700 : 1800;
    let shapes: Float32Array[] = [];
    let particles: Particle[] = [];
      let shape = 0; // 0 is the word, 1.. the icons
    let from = 0;
    let changedAt = 0;
    let chip = -1; // the chip's latest icon, applied once the intro is over
    let introUntil = 0;
    let width = 0;
    let height = 0;
    let frame = 0;
    let visible = true;
    let scrolled = 0;
    const colors = { main: "", accent: "" };
    const pointer = { x: -1e4, y: -1e4 };
    let cancelled = false;

    const wide = () => width >= 1024;
    // Where the figure sits and how big it is: the right column of the max-w-6xl container, or behind the headline.
    const frameOf = (index: number) => {
      const column = Math.min(width, 1152) / 2;
      const word = index === 0;
      if (wide()) return { cx: width / 2 + column / 2, cy: height * 0.44, size: word ? column * 0.92 : Math.min(height * 0.55, 420) };
      return { cx: width / 2, cy: height * 0.3, size: word ? width * 0.9 : Math.min(width * 0.8, 320) };
    };
    const goalOf = (index: number, i: number, p: Particle) => {
      const s = shapes[index]!;
      const f = frameOf(index);
      // Scrolling pushes each dot out along its own direction.
      const a = p.seed * Math.PI * 2;
      const out = scrolled * 260 * (0.5 + p.seed);
      return { x: f.cx + s[i * 2]! * f.size + Math.cos(a) * out, y: f.cy + s[i * 2 + 1]! * f.size + Math.sin(a) * out };
    };

    const readColors = () => {
      colors.main = getComputedStyle(canvas).color;
      colors.accent = getComputedStyle(accentRef.current!).color;
    };

    const resize = () => {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      readColors();
    };

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      const fade = 1 - scrolled * 0.8;
      // The figure: mostly the primary colour, with a sprinkle of the accent.
      ctx.globalAlpha = (wide() ? 0.85 : 0.35) * fade;
      for (const accent of [false, true]) {
        ctx.fillStyle = accent ? colors.accent : colors.main;
        for (const p of particles) {
          if (p.accent !== accent) continue;
          const r = 0.7 + p.seed * 0.8;
          ctx.fillRect(p.x - r, p.y - r, r * 2, r * 2);
        }
      }
    };

    const morphTo = (next: number, now: number) => {
      if (next === shape) return;
      from = shape;
      shape = next;
      changedAt = now;
      for (const p of particles) p.moved = false;
      readColors(); // follows a theme switch
    };

    const step = (now: number) => {
      frame = 0;
      if (!visible || cancelled) return;
      if (now >= introUntil && chip >= 0) morphTo(chip + 1, now);
      const t = now / 1000;
      particles.forEach((p, i) => {
        // Each dot leaves the old shape at its own moment in the wave, with a small outward kick.
        const going = now >= changedAt + p.seed * WAVE_MS;
        if (going && !p.moved) {
          p.moved = true;
          const a = p.seed * Math.PI * 2;
          p.vx += Math.cos(a) * 4;
          p.vy += Math.sin(a) * 4;
        }
        const goal = goalOf(going ? shape : from, i, p);
        // A spring towards the goal with a slow wobble; each dot has its own stiffness.
        const k = 0.03 + p.seed * 0.03;
        p.vx = (p.vx + (goal.x + Math.sin(t + p.seed * 9) * 1.5 - p.x) * k) * 0.8;
        p.vy = (p.vy + (goal.y + Math.cos(t * 1.3 + p.seed * 7) * 1.5 - p.y) * k) * 0.8;
        const dx = p.x - pointer.x;
        const dy = p.y - pointer.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < 10000) {
          const d = Math.sqrt(d2) || 1;
          const push = (1 - d / 100) * 2.6;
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

    const settle = () => {
      particles.forEach((p, i) => Object.assign(p, goalOf(shape, i, p)));
      draw();
    };
    const observer = new ResizeObserver(() => {
      resize();
      if (reduced) settle();
    });
    const seen = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      if (visible) start();
      else stop();
    });
    const onVisibility = () => (document.hidden ? stop() : start());
    const onIcon = (event: Event) => {
      const index = (event as CustomEvent<number>).detail;
      if (Number.isInteger(index)) chip = index;
    };
    const onPointer = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      const rect = canvas.getBoundingClientRect();
      pointer.x = event.clientX - rect.left;
      pointer.y = event.clientY - rect.top;
    };
    const onScroll = () => {
      scrolled = Math.min(1, Math.max(0, scrollY / (height * 0.9 || 1)));
    };

    const svgs = [...iconsRef.current!.querySelectorAll("svg")];
    const font = getComputedStyle(document.body).fontFamily;
    Promise.all([wordShape(font, count), ...svgs.map((svg) => iconShape(svg, count))])
      .then((sampled) => {
        if (cancelled) return;
        shapes = sampled;
        resize();
        // Start scattered across the screen, so the word assembles as the page loads.
        particles = Array.from({ length: count }, () => {
          const seed = Math.random();
          return { x: Math.random() * width, y: Math.random() * height, vx: 0, vy: 0, seed, accent: Math.random() < 0.18, moved: true };
        });
        introUntil = performance.now() + INTRO_MS;
        onScroll();
        if (reduced) settle();
        else draw();
        observer.observe(canvas);
        seen.observe(canvas);
        document.addEventListener("visibilitychange", onVisibility);
        addEventListener("pointermove", onPointer, { passive: true });
        addEventListener("scroll", onScroll, { passive: true });
        addEventListener(ICON_EVENT, onIcon);
        start();
      })
      .catch(() => {}); // Decorative: if a shape cannot be drawn, the hero simply has no particles.

    return () => {
      cancelled = true;
      stop();
      observer.disconnect();
      seen.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      removeEventListener("pointermove", onPointer);
      removeEventListener("scroll", onScroll);
      removeEventListener(ICON_EVENT, onIcon);
    };
  }, []);

  return (
    <>
      <canvas ref={canvasRef} aria-hidden className={cn("pointer-events-none text-primary", className)} />
      {/* Theme colour for the accent dots, read from this. */}
      <span ref={accentRef} hidden className="text-chart-2" />
      {/* The icons to sample, drawn in black at the raster size; never shown. */}
      <div ref={iconsRef} hidden>
        {HERO_ICONS.map((Icon, i) => (
          <Icon key={i} width={RASTER} height={RASTER} stroke="#000" strokeWidth={1.75} fill="none" />
        ))}
      </div>
    </>
  );
}

"use client";

import { WIDGET_SIZES, type WidgetAppearance } from "@workforce/shared";
import {
  ArrowDownLeft,
  ArrowDownRight,
  ArrowUpLeft,
  ArrowUpRight,
  Bot,
  Check,
  CircleHelp,
  Headphones,
  MessageCircle,
  MessageSquare,
  MessagesSquare,
  Pipette,
  Play,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

// Swatches and the picker show the customer's own brand colors, so these are data, not theme colors.
const PRESETS = ["#1f6b4a", "#2563eb", "#7c3aed", "#e11d48", "#ea580c", "#171717"];
// Same icons, same order, as ICONS in apps/api/src/channels/widget.js.
const ICONS: [NonNullable<WidgetAppearance["icon"]>, LucideIcon, string][] = [
  ["chat", MessageSquare, "Chat"],
  ["bubble", MessageCircle, "Bubble"],
  ["chats", MessagesSquare, "Conversation"],
  ["help", CircleHelp, "Help"],
  ["headset", Headphones, "Support"],
  ["bot", Bot, "Bot"],
];
const POSITIONS: [NonNullable<WidgetAppearance["position"]>, LucideIcon, string][] = [
  ["top-left", ArrowUpLeft, "Top left"],
  ["top-right", ArrowUpRight, "Top right"],
  ["left", ArrowDownLeft, "Bottom left"],
  ["right", ArrowDownRight, "Bottom right"],
];
const HEX = /^#[0-9a-f]{6}$/i;

/** Black or white, whichever reads better on the color (same rule as the widget). */
const onColor = (hex: string) => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? "#111111" : "#ffffff";
};

/** Starter questions as the API takes them: up to 4 non-empty lines of up to 120 characters. */
export const startersOf = (text: string) =>
  text
    .split("\n")
    .map((s) => s.trim().slice(0, 120))
    .filter(Boolean)
    .slice(0, 4);

/** Drops unset and empty fields, so the stored settings stay minimal and the widget's defaults apply. */
export const cleanAppearance = (a: WidgetAppearance, starters: string): WidgetAppearance => {
  const suggestions = startersOf(starters);
  const out = { ...a, suggestions: suggestions.length ? suggestions : undefined };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined && v !== "")) as WidgetAppearance;
};

/** How the web chat widget looks, in three tabs, with the real widget framed beside it on unsaved settings. */
export function WidgetCustomize({
  value,
  starters,
  onChange,
  onStarters,
  disabled,
  previewUrl,
  name,
}: {
  value: WidgetAppearance;
  starters: string;
  onChange: (a: WidgetAppearance) => void;
  onStarters: (text: string) => void;
  disabled: boolean;
  /** The saved channel's preview page; null before the channel is added. */
  previewUrl: string | null;
  /** The intro's default name when no title is set. */
  name: string;
}) {
  const set = (patch: Partial<WidgetAppearance>) => onChange({ ...value, ...patch });
  const a = value;

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,400px)]">
      <Tabs defaultValue="style" className="gap-5">
        <TabsList>
          <TabsTrigger value="style">Style</TabsTrigger>
          <TabsTrigger value="button">Button</TabsTrigger>
          <TabsTrigger value="content">Content</TabsTrigger>
        </TabsList>

        <TabsContent value="style" className="flex flex-col gap-5">
          <Row label="Theme" hint="Auto follows the visitor's system setting">
            <ToggleGroup
              type="single"
              variant="outline"
              value={a.theme ?? "auto"}
              onValueChange={(v) => v && set({ theme: v === "auto" ? undefined : (v as WidgetAppearance["theme"]) })}
              disabled={disabled}
              aria-label="Theme"
            >
              <ToggleGroupItem value="auto">Auto</ToggleGroupItem>
              <ToggleGroupItem value="light">Light</ToggleGroupItem>
              <ToggleGroupItem value="dark">Dark</ToggleGroupItem>
            </ToggleGroup>
          </Row>
          <Row label="Accent color" hint="Chat button, send button and the focus glow">
            <div className="flex flex-wrap items-center gap-2">
              <Swatch label="Default" active={!a.color} disabled={disabled} onClick={() => set({ color: undefined })} className="bg-[conic-gradient(var(--foreground)_0_50%,var(--background)_0)]" />
              {PRESETS.map((c) => (
                <Swatch key={c} label={c} color={c} active={a.color === c} disabled={disabled} onClick={() => set({ color: c })} />
              ))}
              <span className="mx-1 h-5 w-px bg-border" aria-hidden />
              <ColorPicker value={a.color} active={!!a.color && !PRESETS.includes(a.color)} disabled={disabled} onChange={(color) => set({ color })} />
              {a.color && <span className="font-mono text-xs text-muted-foreground uppercase">{a.color}</span>}
            </div>
          </Row>
          <Row label="Chat colors" hint="Leave on Theme to follow light or dark">
            <div className="grid gap-3 sm:grid-cols-3">
              {(
                [
                  ["background", "Background"],
                  ["text", "Text"],
                  ["bubble", "Visitor message"],
                ] as const
              ).map(([k, label]) => (
                <ColorRow key={k} name={label} value={a[k]} fallback="Theme" disabled={disabled} onChange={(c) => set({ [k]: c })} />
              ))}
            </div>
          </Row>
        </TabsContent>

        <TabsContent value="button" className="flex flex-col gap-5">
          <Row label="Position" hint="Corner of the page the chat button sits in">
            <IconChoice options={POSITIONS} value={a.position ?? "right"} disabled={disabled} onChange={(position) => set({ position })} label="Position" />
          </Row>
          <Row label="Icon" hint="On the chat button while the chat is closed">
            <IconChoice options={ICONS} value={a.icon ?? "chat"} disabled={disabled} onChange={(icon) => set({ icon })} label="Button icon" round />
          </Row>
          <Row label="Logo" htmlFor="widget-logo" hint="https image address; replaces the icon on the button and shows in the header">
            <Input
              id="widget-logo"
              type="url"
              maxLength={500}
              placeholder="https://example.com/logo.png"
              value={a.logoUrl ?? ""}
              disabled={disabled}
              onChange={(e) => set({ logoUrl: e.target.value })}
            />
          </Row>
          <Row label="Size" hint="Chat window: compact 340x480, standard 380x600, large 440x720">
            <ToggleGroup
              type="single"
              variant="outline"
              value={a.size ?? "standard"}
              onValueChange={(v) => v && set({ size: v === "standard" ? undefined : (v as WidgetAppearance["size"]) })}
              disabled={disabled}
              aria-label="Size"
            >
              {WIDGET_SIZES.map((s) => (
                <ToggleGroupItem key={s} value={s} className="capitalize">
                  {s}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Row>
          <Row label="Intro" hint="On a visitor's first page, the button arrives as a pill with this text, then folds into the icon">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <Label className="font-normal">
                <Switch checked={a.intro !== false} disabled={disabled} onCheckedChange={(on) => set({ intro: on ? undefined : false })} />
                {a.intro === false ? "Off" : "On"}
              </Label>
              <Input
                aria-label="Intro text"
                className="sm:max-w-64"
                maxLength={40}
                disabled={disabled || a.intro === false}
                placeholder={`Ask ${a.title?.trim() || name}`}
                value={a.introText ?? ""}
                onChange={(e) => set({ introText: e.target.value })}
              />
            </div>
          </Row>
          <Row label="Badge color" hint="The count on the button when a reply arrives while the chat is closed">
            <div className="sm:max-w-56">
              <ColorRow name="Badge" value={a.badge} fallback="Red" disabled={disabled} onChange={(badge) => set({ badge })} />
            </div>
          </Row>
        </TabsContent>

        <TabsContent value="content" className="flex flex-col gap-5">
          <Row label="Header title" htmlFor="widget-title" hint="Empty: the employee's name">
            <Input id="widget-title" maxLength={60} placeholder={name} value={a.title ?? ""} disabled={disabled} onChange={(e) => set({ title: e.target.value })} />
          </Row>
          <Row label="Starter questions" htmlFor="widget-starters" hint="Up to 4, one per line. Shown under the greeting as buttons, and in the message box's hints">
            <Textarea
              id="widget-starters"
              rows={4}
              value={starters}
              disabled={disabled}
              onChange={(e) => onStarters(e.target.value)}
              placeholder={"Where is my order?\nWhat is your refund policy?"}
            />
          </Row>
        </TabsContent>
      </Tabs>

      <Preview url={previewUrl} look={cleanAppearance(a, starters)} />
    </div>
  );
}

/** The real widget on a plain backdrop, reloaded shortly after the settings stop changing. Chats here are real. */
function Preview({ url, look }: { url: string | null; look: WidgetAppearance }) {
  const json = JSON.stringify(look);
  const [shown, setShown] = useState(json);
  const [intro, setIntro] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setShown(json), 500);
    return () => clearTimeout(t);
  }, [json]);
  if (!url)
    return (
      <div className="grid h-40 place-items-center rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
        Add web chat to see a live preview.
      </div>
    );
  const src = `${url}?${new URLSearchParams({ look: shown, ...(intro > 0 && { intro: "1", n: String(intro) }) })}`;
  return (
    <div className="flex flex-col gap-2 xl:sticky xl:top-22">
      <div className="flex items-center gap-2">
        <p className="mr-auto text-xs text-muted-foreground">Preview · messages sent here reach the employee</p>
        <Button type="button" variant="outline" size="sm" onClick={() => setIntro((n) => n + 1)} disabled={look.intro === false}>
          <Play aria-hidden />
          Play intro
        </Button>
      </div>
      <iframe key={src} title="Widget preview" src={src} className="h-[640px] w-full rounded-xl border bg-background" />
    </div>
  );
}

function Row({ label, hint, htmlFor, children }: { label: string; hint?: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={htmlFor} className="text-xs">
        {label}
        {hint && <span className="font-normal text-muted-foreground"> · {hint}</span>}
      </Label>
      {children}
    </div>
  );
}

/** One row of icon buttons; hovering or focusing one names it. */
function IconChoice<T extends string>({
  options,
  value,
  onChange,
  label,
  round,
  disabled,
}: {
  options: [T, LucideIcon, string][];
  value: T;
  onChange: (v: T) => void;
  label: string;
  round?: boolean;
  disabled: boolean;
}) {
  return (
    <ToggleGroup type="single" variant="outline" spacing={2} value={value} onValueChange={(v) => v && onChange(v as T)} disabled={disabled} aria-label={label}>
      {options.map(([id, Icon, name]) => (
        <Tooltip key={id}>
          <TooltipTrigger asChild>
            <ToggleGroupItem value={id} aria-label={name} className={cn("size-10 p-0", round && "rounded-full")}>
              <Icon className="size-[18px]" strokeWidth={1.75} aria-hidden />
            </ToggleGroupItem>
          </TooltipTrigger>
          <TooltipContent>{name}</TooltipContent>
        </Tooltip>
      ))}
    </ToggleGroup>
  );
}

/** A named color with the picker, its hex (or what applies when unset), and a reset back to that. */
function ColorRow({
  name,
  value,
  fallback,
  disabled,
  onChange,
}: {
  name: string;
  value?: string;
  fallback: string;
  disabled: boolean;
  onChange: (c: string | undefined) => void;
}) {
  return (
    <div className="flex items-center gap-2.5 rounded-lg border p-2">
      <ColorPicker label={`${name} color`} value={value} active={!!value} disabled={disabled} onChange={onChange} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm">{name}</span>
        <span className="font-mono text-xs text-muted-foreground uppercase">{value ?? fallback}</span>
      </div>
      {value && (
        <Button type="button" variant="ghost" size="icon-xs" aria-label={`Reset ${name.toLowerCase()} color`} disabled={disabled} onClick={() => onChange(undefined)}>
          <X aria-hidden />
        </Button>
      )}
    </div>
  );
}

const SWATCH = "size-8 rounded-full p-0 ring-offset-2 ring-offset-background";

function Swatch({
  label,
  color,
  active,
  disabled,
  onClick,
  className,
}: {
  label: string;
  color?: string;
  active: boolean;
  disabled: boolean;
  onClick: () => void;
  className?: string;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      aria-label={label}
      aria-pressed={active}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(SWATCH, active && "ring-2 ring-foreground", className)}
      style={color ? { background: color, color: onColor(color) } : undefined}
    >
      {active && color && <Check className="size-4" aria-hidden />}
    </Button>
  );
}

type Hsv = { h: number; s: number; v: number };

function toHex({ h, s, v }: Hsv) {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return `#${[f(5), f(3), f(1)].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}

function toHsv(hex: string): Hsv {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = d === 0 ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max };
}

const clamp = (n: number) => Math.min(1, Math.max(0, n));

/** Shade area, hue slider and hex field in a popover, styled with the app's tokens instead of the browser's picker. */
function ColorPicker({
  value,
  onChange,
  active,
  disabled,
  label = "Custom color",
}: {
  value?: string;
  onChange: (hex: string) => void;
  active: boolean;
  disabled: boolean;
  label?: string;
}) {
  const [hsv, setHsv] = useState<Hsv>(() => toHsv(value && HEX.test(value) ? value : PRESETS[0]!));
  const [text, setText] = useState(value ?? "");
  const area = useRef<HTMLDivElement>(null);
  const hex = toHex(hsv);

  // Follow outside changes (a preset), but keep the hue while dragging through grays, where hex can't carry it.
  const [prev, setPrev] = useState(value);
  if (value !== prev) {
    setPrev(value);
    if (value && HEX.test(value) && value.toLowerCase() !== hex) setHsv(toHsv(value));
    setText(value ?? "");
  }

  const pick = (next: Hsv) => {
    setHsv(next);
    const h = toHex(next);
    setText(h);
    onChange(h);
  };
  const fromPointer = (e: PointerEvent<HTMLDivElement>) => {
    const r = area.current!.getBoundingClientRect();
    pick({ h: hsv.h, s: clamp((e.clientX - r.left) / r.width), v: clamp(1 - (e.clientY - r.top) / r.height) });
  };
  const onKey = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.01;
    const move: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    const m = move[e.key];
    if (!m) return;
    e.preventDefault();
    pick({ h: hsv.h, s: clamp(hsv.s + m[0]), v: clamp(hsv.v + m[1]) });
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          aria-label={label}
          title={label}
          disabled={disabled}
          className={cn(SWATCH, "bg-[conic-gradient(from_90deg,#ef4444,#eab308,#22c55e,#06b6d4,#3b82f6,#a855f7,#ef4444)]", active && "ring-2 ring-foreground")}
          style={active && value ? { background: value, color: onColor(value) } : undefined}
        >
          {active && <Pipette className="size-3.5" aria-hidden />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-64 flex-col gap-3 p-3">
        <div
          ref={area}
          role="slider"
          tabIndex={0}
          aria-label="Saturation and brightness"
          aria-valuenow={Math.round(hsv.s * 100)}
          aria-valuetext={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
          className="relative h-36 cursor-crosshair touch-none rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hsv.h} 100% 50%))` }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            fromPointer(e);
          }}
          onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && fromPointer(e)}
          onKeyDown={onKey}
        >
          <span
            aria-hidden
            className="pointer-events-none absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.3),0_1px_3px_rgb(0_0_0/0.3)]"
            style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: hex }}
          />
        </div>
        <Slider
          aria-label="Hue"
          min={0}
          max={359}
          value={[Math.round(hsv.h)]}
          onValueChange={([h = 0]) => pick({ ...hsv, h })}
          className="[&_[data-slot=slider-range]]:bg-transparent [&_[data-slot=slider-thumb]]:size-4 [&_[data-slot=slider-thumb]]:border-2 [&_[data-slot=slider-thumb]]:border-white [&_[data-slot=slider-track]]:h-3! [&_[data-slot=slider-track]]:bg-[linear-gradient(to_right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)]"
        />
        <div className="flex items-center gap-2">
          <span className="size-8 shrink-0 rounded-md border" style={{ background: hex }} aria-hidden />
          <Input
            aria-label="Hex color"
            className="h-8 font-mono text-xs uppercase"
            maxLength={7}
            value={text}
            onChange={(e) => {
              const t = e.target.value.startsWith("#") ? e.target.value : `#${e.target.value}`;
              setText(t);
              if (HEX.test(t)) {
                setHsv(toHsv(t));
                onChange(t.toLowerCase());
              }
            }}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}

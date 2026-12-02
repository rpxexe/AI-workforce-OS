"use client";

import { ArrowUpRight, Braces, Code2, Webhook, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { LogoMark } from "@/components/logo";
import { CHANNELS } from "@/components/marketing/channel-list";
import { ChannelScene } from "@/components/marketing/channel-scene";
import { FEATURES, MOCKS } from "@/components/marketing/features";
import { NavigationMenuLink } from "@/components/ui/navigation-menu";
import { cn } from "@/lib/utils";

type Item = { id: string; icon: LucideIcon; title: string; text: string; href: string; external?: boolean };

// Entry for preview pieces; a new key on the preview replays it. tw-animate-css, off under reduced motion.
const IN = "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-300 fill-mode-both";

/**
 * A dropdown panel: links on the left; hovering or focusing one swaps the preview on the right.
 * `compact` drops each link's line of text, for long lists laid out in two columns.
 */
function PreviewMenu<T extends Item>({ items, preview, compact = false }: { items: T[]; preview: (item: T) => React.ReactNode; compact?: boolean }) {
  const [active, setActive] = useState(items[0]!.id);
  const current = items.find((i) => i.id === active) ?? items[0]!;
  return (
    <div>
      <div className={cn("grid gap-2 p-3", compact ? "grid-cols-[1.25fr_1fr]" : "grid-cols-[1fr_1.1fr]")}>
        <ul className={cn("grid content-start gap-1", compact && "grid-cols-2")}>
          {items.map((item) => {
            const body = (
              <>
                <span className={cn("flex shrink-0 items-center justify-center rounded-lg border bg-background", compact ? "size-8" : "size-9")}>
                  <item.icon className="size-4 text-foreground" />
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex items-center gap-1 font-medium">
                    {item.title}
                    {item.external && <ArrowUpRight className="size-3.5 text-muted-foreground" />}
                  </span>
                  {!compact && <span className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{item.text}</span>}
                </span>
              </>
            );
            return (
              <li key={item.id}>
                <NavigationMenuLink
                  asChild
                  active={item.id === active}
                  className={cn("flex-row gap-3 rounded-xl transition-colors duration-200", compact ? "items-center p-2" : "items-start p-3")}
                  onMouseEnter={() => setActive(item.id)}
                  onFocus={() => setActive(item.id)}
                >
                  {item.external ? (
                    <a href={item.href} target="_blank" rel="noreferrer">
                      {body}
                    </a>
                  ) : (
                    <Link href={item.href}>{body}</Link>
                  )}
                </NavigationMenuLink>
              </li>
            );
          })}
        </ul>
        <div aria-hidden className="relative min-h-72 overflow-hidden rounded-xl border bg-muted/40">
          {/* Keyed, so the preview replays its entry on every switch. */}
          <div key={current.id} className="absolute inset-0">
            {preview(current)}
          </div>
        </div>
      </div>
    </div>
  );
}

const CHANNEL_ITEMS = CHANNELS.map((c) => ({ id: c.id, icon: c.icon, title: c.name, text: c.description, href: "/#channels", channel: c }));

export function ProductPanel() {
  return (
    <PreviewMenu
      items={CHANNEL_ITEMS}
      preview={({ channel }) => {
        const reply = channel.lines.find((l) => l.from === "employee");
        return (
          <>
            <ChannelScene id={channel.id} className="absolute inset-0 scale-90" />
            <div className={cn("absolute inset-x-3 bottom-3 flex flex-col gap-2 rounded-xl border bg-card/95 p-3 text-xs shadow-lg backdrop-blur", IN)}>
              <span className="flex items-center gap-1.5 font-medium">
                <channel.icon className="size-3.5 text-muted-foreground" /> {channel.name}
                <span className="font-normal text-muted-foreground">· {channel.step}</span>
              </span>
              {reply && (
                <span className="flex items-start gap-1.5 text-muted-foreground">
                  <LogoMark className="mt-0.5 size-3 shrink-0 text-foreground" />
                  <span className="line-clamp-2">{reply.text}</span>
                </span>
              )}
            </div>
          </>
        );
      }}
    />
  );
}

const FEATURE_ITEMS = FEATURES.map((f) => ({ id: f.id, icon: f.icon, title: f.title, text: f.text, href: "/#product" }));

export function FeaturesPanel() {
  return (
    <PreviewMenu
      compact
      items={FEATURE_ITEMS}
      preview={(f) => (
        <div className="flex h-full flex-col">
          {/* The same preview as the feature's card on the page, scaled to fit. */}
          <div className={cn("flex flex-1 items-center justify-center overflow-hidden px-4", IN)}>
            <div className="flex w-[125%] shrink-0 scale-[0.8] justify-center">{MOCKS[f.id]?.()}</div>
          </div>
          <div className={cn("flex flex-col gap-1 border-t bg-card/80 p-3", IN)} style={{ animationDelay: "80ms" }}>
            <span className="text-sm font-medium">{f.title}</span>
            <span className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{f.text}</span>
          </div>
        </div>
      )}
    />
  );
}

const API = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/+$/, "");

// Illustrative snippets, shaped like the real SDK, webhook and OpenAPI document.
const DEV_ITEMS = [
  {
    id: "sdk",
    icon: Code2,
    title: "API and SDK",
    text: "Send messages and stream replies from your own code.",
    href: "/#developers",
    file: "app.ts",
    code: ['import { createClient } from "@workforce/sdk";', "", "const wf = createClient({ apiKey });", "const stream = wf.employees.streamMessage(id, {", '  message: "Can I move my appointment?",', "});"],
  },
  {
    id: "webhooks",
    icon: Webhook,
    title: "Webhooks",
    text: "Signed events for conversations, customers and more.",
    href: "/#developers",
    file: "POST /your/webhook",
    code: ["webhook-id: msg_2f81…", "webhook-signature: v1,K5o…", "", "{", '  "type": "conversation.completed",', '  "data": { "channel": "whatsapp" }', "}"],
  },
  {
    id: "openapi",
    icon: Braces,
    title: "OpenAPI document",
    text: "Every route, scope and shape in OpenAPI 3.1.",
    href: `${API}/v1/openapi.json`,
    external: true,
    file: "openapi.json",
    code: ["{", '  "openapi": "3.1.0",', '  "paths": {', '    "/v1/conversations": { … },', '    "/v1/employees/{id}/messages": { … }', "  }", "}"],
  },
];

export function DevelopersPanel() {
  return (
    <PreviewMenu
      items={DEV_ITEMS}
      preview={(d) => (
        <div className="flex h-full flex-col p-3">
          <div className={cn("flex flex-1 flex-col overflow-hidden rounded-lg border bg-card shadow-sm", IN)}>
            <span className="flex items-center gap-1.5 border-b px-3 py-2 font-mono text-[11px] text-muted-foreground">
              <d.icon className="size-3.5" /> {d.file}
            </span>
            <span className="flex flex-col p-3 font-mono text-[11px] leading-5">
              {d.code.map((line, i) => (
                <span key={i} className={cn("flex gap-3 whitespace-pre", IN)} style={{ animationDelay: `${60 + i * 45}ms` }}>
                  <span className="w-3 shrink-0 text-right text-muted-foreground/50 tabular-nums">{i + 1}</span>
                  <span className="truncate">{line}</span>
                </span>
              ))}
            </span>
          </div>
        </div>
      )}
    />
  );
}

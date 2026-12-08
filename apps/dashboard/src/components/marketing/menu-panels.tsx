"use client";

import {
  ArrowUpRight,
  Blocks,
  Braces,
  Briefcase,
  Code2,
  Landmark,
  LayoutGrid,
  MessageCircle,
  Phone,
  ShieldCheck,
  Stethoscope,
  Umbrella,
  Wallet,
  Webhook,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { LogoMark } from "@/components/logo";
import { CHANNELS } from "@/components/marketing/channel-list";
import { ChannelScene } from "@/components/marketing/channel-scene";
import { FEATURES, MOCKS } from "@/components/marketing/features";
import { CASE_ICON, findCase } from "@/components/marketing/use-case-data";
import { NavigationMenuLink } from "@/components/ui/navigation-menu";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

/** `group`: items sharing one are listed under that heading, with a divider before each new group. */
type Item = { id: string; icon: LucideIcon; title: string; text: string; href: string; external?: boolean; group?: string };

// Entry for preview pieces; a new key on the preview replays it. tw-animate-css, off under reduced motion.
const IN = "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-300 fill-mode-both";

/**
 * A dropdown panel: links on the left; hovering or focusing one swaps the preview on the right.
 * `compact` drops each link's line of text, for long lists laid out in two columns.
 * `columns` lays links out in two columns and keeps their text (a wider panel).
 */
function PreviewMenu<T extends Item>({
  items,
  preview,
  compact = false,
  columns = false,
}: {
  items: T[];
  preview: (item: T) => React.ReactNode;
  compact?: boolean;
  columns?: boolean;
}) {
  const [active, setActive] = useState(items[0]!.id);
  const current = items.find((i) => i.id === active) ?? items[0]!;
  return (
    <div>
      <div className={cn("grid gap-2 p-3", compact ? "grid-cols-[1.25fr_1fr]" : columns ? "grid-cols-[1.9fr_1fr]" : "grid-cols-[1fr_1.1fr]")}>
        <ul className={cn("grid content-start", compact || columns ? "grid-cols-2 gap-x-1 gap-y-0.5" : "gap-1")}>
          {items.flatMap((item, i) => {
            const heading =
              item.group && item.group !== items[i - 1]?.group ? (
                <li key={`group-${item.group}`} className="col-span-full flex flex-col gap-1.5 px-2 pt-1">
                  {i > 0 && <Separator className="my-1" />}
                  <span className="text-xs font-medium text-muted-foreground">{item.group}</span>
                </li>
              ) : null;
            return [heading, renderItem(item)];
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

  function renderItem(item: T) {
    const body = (
      <>
        <span className={cn("flex shrink-0 items-center justify-center rounded-lg border bg-background", compact || columns ? "size-8" : "size-9")}>
          <item.icon className="size-4 text-foreground" />
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="flex items-center gap-1 font-medium">
            {item.title}
            {item.external && <ArrowUpRight className="size-3.5 text-muted-foreground" />}
          </span>
          {!compact && <span className={cn("text-xs leading-relaxed text-muted-foreground", columns ? "line-clamp-1" : "line-clamp-2")}>{item.text}</span>}
        </span>
      </>
    );
    return (
      <li key={item.id}>
        <NavigationMenuLink
          asChild
          active={item.id === active}
          className={cn("flex-row gap-3 rounded-xl transition-colors duration-200", compact || columns ? "items-center p-2" : "items-start p-3")}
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
  }
}

const CHANNEL_ITEMS = CHANNELS.map((c) => ({ id: c.id, icon: c.icon, title: c.name, text: c.description, href: "/#use-cases", channel: c }));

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

// Features with a full section of their own link there instead of the feature grid.
const SECTION_OF: Record<string, string> = { quality: "/#insights", journeys: "/#journeys" };
const FEATURE_GROUP: Record<string, string> = {
  versions: "Build",
  knowledge: "Build",
  tools: "Build",
  marketplace: "Build",
  memory: "Run",
  handoff: "Run",
  journeys: "Run",
  quality: "Run",
};
const FEATURE_ITEMS = [
  ...["Build", "Run"].flatMap((g) =>
    FEATURES.filter((f) => FEATURE_GROUP[f.id] === g).map((f) => ({ id: f.id, icon: f.icon, title: f.title, text: f.text, href: SECTION_OF[f.id] ?? "/#product", group: g })),
  ),
  { id: "use-cases", icon: Briefcase, group: "Platform", title: "Use cases", text: "Sales, retention and support jobs an AI employee takes on.", href: "/#use-cases" },
  { id: "integrations", icon: Blocks, group: "Platform", title: "Integrations", text: "Phone carriers, WhatsApp, CRMs, AI models, email and storage.", href: "/#integrations" },
  { id: "security", icon: ShieldCheck, group: "Platform", title: "Security", text: "Data kept per organization, sealed keys, signed webhooks, audit logs.", href: "/#security" },
];

export function FeaturesPanel() {
  return (
    <PreviewMenu
      columns
      items={FEATURE_ITEMS}
      preview={(f) => (
        <div className="flex h-full flex-col">
          {/* The same preview as the feature's card on the page, scaled to fit. */}
          <div className={cn("flex flex-1 items-center justify-center overflow-hidden px-4", IN)}>
            <div className="flex w-[125%] shrink-0 scale-[0.8] justify-center">
              {MOCKS[f.id]?.() ?? (
                <span className="flex size-20 items-center justify-center rounded-3xl border bg-card shadow-sm">
                  <f.icon className="size-8" />
                </span>
              )}
            </div>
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

// What the Solutions menu offers. Each item previews a conversation from the use cases; there are no product or
// industry pages yet, so links go to the matching use-case card or the landing demo.
const SOLUTION_ITEMS: (Item & { caseId?: string })[] = [
  { id: "voice", icon: Phone, group: "Products", title: "Voice agents", text: "Answers and places phone calls, day and night.", href: "/#use-cases", caseId: "lead-qualification" },
  { id: "whatsapp", icon: MessageCircle, group: "Products", title: "WhatsApp", text: "Replies on your business number, with templates.", href: "/#use-cases", caseId: "appointment-booking" },
  { id: "banking", icon: Landmark, group: "Industries", title: "Banking", text: "Account opening and KYC follow-up calls.", href: "/use-cases#kyc-onboarding", caseId: "kyc-onboarding" },
  { id: "insurance", icon: Umbrella, group: "Industries", title: "Insurance", text: "Renewal reminders and premium questions.", href: "/use-cases#renewals", caseId: "renewals" },
  { id: "fintech", icon: Wallet, group: "Industries", title: "Fintech", text: "Payment and refund support, around the clock.", href: "/use-cases#payments-support", caseId: "payments-support" },
  { id: "healthcare", icon: Stethoscope, group: "Industries", title: "Healthcare", text: "Appointments, reminders and rebooking.", href: "/use-cases#appointment-booking", caseId: "visit-reminders" },
  { id: "support", icon: CASE_ICON["payments-support"]!, group: "Use cases", title: "AI customer support", text: "Answers from your knowledge, hands off the rest.", href: "/use-cases#payments-support", caseId: "it-triage" },
  { id: "kyc", icon: CASE_ICON["kyc-onboarding"]!, group: "Use cases", title: "AI KYC onboarding", text: "Tells customers what is missing and follows up.", href: "/use-cases#kyc-onboarding", caseId: "kyc-onboarding" },
  { id: "booking", icon: CASE_ICON["appointment-booking"]!, group: "Use cases", title: "AI appointment booking", text: "Books, moves and cancels on your calendar.", href: "/use-cases#appointment-booking", caseId: "appointment-booking" },
  { id: "cart", icon: CASE_ICON["cart-recovery"]!, group: "Use cases", title: "AI abandoned cart recovery", text: "Answers what stopped the shopper.", href: "/use-cases#cart-recovery", caseId: "cart-recovery" },
  { id: "all", icon: LayoutGrid, group: "Use cases", title: "View all use cases", text: "Every job, each with a call to listen to.", href: "/use-cases" },
];

export function SolutionsPanel() {
  return (
    <PreviewMenu
      columns
      items={SOLUTION_ITEMS}
      preview={(item) => {
        const c = item.caseId ? findCase(item.caseId) : undefined;
        return (
          <div className="flex h-full flex-col">
            <div className="flex flex-1 flex-col justify-center gap-2 overflow-hidden px-4">
              {c ? (
                c.lines.slice(0, 3).map((l, i) => (
                  <span
                    key={l.at}
                    className={cn(
                      "max-w-[85%] rounded-2xl px-3 py-1.5 text-xs",
                      l.from === "employee" ? "self-start rounded-bl-md bg-card shadow-sm" : "self-end rounded-br-md bg-primary text-primary-foreground",
                      IN,
                    )}
                    style={{ animationDelay: `${i * 140}ms` }}
                  >
                    {l.text}
                  </span>
                ))
              ) : (
                // View all: every case's icon.
                <div className={cn("grid grid-cols-4 gap-2 self-center", IN)}>
                  {Object.entries(CASE_ICON).map(([id, Icon]) => (
                    <span key={id} className="flex size-10 items-center justify-center rounded-lg border bg-card">
                      <Icon className="size-4" />
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className={cn("flex flex-col gap-1 border-t bg-card/80 p-3", IN)} style={{ animationDelay: "80ms" }}>
              <span className="text-sm font-medium">{c ? `${c.business}: ${c.title}` : item.title}</span>
              <span className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{c ? c.text : item.text}</span>
            </div>
          </div>
        );
      }}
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

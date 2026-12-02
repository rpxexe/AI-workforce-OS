import { BookOpen, Brain, CalendarCheck, Check, FileText, GitBranch, GitCommitVertical, Headset, Mail, Phone, ShieldCheck, Sparkles, Store, Webhook, Wrench, type LucideIcon } from "lucide-react";
import { LogoMark } from "@/components/logo";
import { InTurn } from "@/components/marketing/in-turn";
import { ScrollReveal } from "@/components/marketing/scroll-reveal";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

// lg: 3 columns; wide cards span 2, ordered so every row fills (2+1, 1+2, 2+1, 1+2).
export const FEATURES: { id: string; icon: LucideIcon; title: string; text: string; wide?: boolean }[] = [
  {
    id: "versions",
    icon: GitCommitVertical,
    title: "Versioned employees",
    text: "Write instructions, personality and goals. Every save is a new version; publishing moves the live one, and you can compare or roll back.",
    wide: true,
  },
  { id: "knowledge", icon: BookOpen, title: "Your knowledge, with sources", text: "Upload PDFs, documents and spreadsheets. Answers cite the passages they came from." },
  { id: "memory", icon: Brain, title: "Customer memory", text: "Preferences and facts carry across calls and chats. You can review, edit or clear what it remembers." },
  { id: "tools", icon: Wrench, title: "Tools", text: "Book meetings, send email, call your APIs and webhooks, with permissions, timeouts and an audit log.", wide: true },
  {
    id: "handoff",
    icon: Headset,
    title: "Humans in the loop",
    text: "It hands a conversation to your team when a customer asks, when it is unsure, or when the stakes are high. A Copilot drafts the reply.",
    wide: true,
  },
  { id: "quality", icon: ShieldCheck, title: "Quality checks", text: "Conversations are graded for accuracy, tone and policy, and failing patterns become suggested improvements." },
  { id: "journeys", icon: GitBranch, title: "Journey builder", text: "Draw follow-ups visually: wait, call, message, branch on what the customer said." },
  { id: "marketplace", icon: Store, title: "Marketplace", text: "Start from ready-made employees and journeys instead of a blank page.", wide: true },
];

// Small framed piece of UI inside the previews.
const PANEL = "rounded-xl border bg-card shadow-sm";
const PILL = "rounded-lg border bg-card px-3 py-1.5 text-xs";

/** One illustrative preview per feature (invented content). Decorative: the card's text says the same. */
export const MOCKS: Record<string, () => React.ReactNode> = {
  versions: () => (
    <div className="flex w-full max-w-md flex-col gap-4">
      <div className={cn(PANEL, "flex items-center gap-3 p-4")}>
        <span className="flex flex-col gap-1">
          <span className="text-sm font-medium">
            Receptionist <span className="font-normal text-muted-foreground">/front-desk</span>
          </span>
          <span className="text-xs text-muted-foreground">Edited 2 min ago</span>
        </span>
        {/* A switch drawn as decoration, not a control. */}
        <span className="ml-auto flex h-5 w-9 items-center rounded-full bg-primary p-0.5">
          <span className="ml-auto size-4 rounded-full bg-primary-foreground" />
        </span>
      </div>
      <InTurn className="flex flex-wrap items-center gap-2">
        {["v10", "v11"].map((v) => (
          <span key={v} className={cn(PILL, "text-muted-foreground")}>
            {v}
          </span>
        ))}
        <span data-msg className={cn(PILL, "flex items-center gap-1.5 border-foreground/30")}>
          v12 <Badge className="h-4 px-1.5 text-[10px]">Live</Badge>
        </span>
        <span data-msg className="text-xs text-muted-foreground">
          Published · compare with v11
        </span>
      </InTurn>
    </div>
  ),
  knowledge: () => (
    <div className="flex w-full max-w-xs flex-col gap-2">
      <span className="self-end rounded-2xl bg-muted px-3 py-1.5 text-xs">Do you take insurance?</span>
      <span className={cn(PANEL, "flex flex-col gap-2 p-3 text-xs")}>
        <span className="flex items-start gap-1.5">
          <LogoMark className="mt-0.5 size-3 shrink-0" /> Yes, most major plans.
        </span>
        <span className="flex flex-wrap gap-1.5">
          {["policy.pdf · p.3", "faq.docx"].map((s) => (
            <span key={s} className="flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
              <FileText className="size-3" /> {s}
            </span>
          ))}
        </span>
      </span>
    </div>
  ),
  memory: () => (
    <InTurn className="flex w-full max-w-xs flex-col gap-2">
      <span className="flex items-center gap-2 pb-1 text-xs">
        <span className="flex size-7 items-center justify-center rounded-full bg-muted text-[10px] font-medium">PS</span>
        <span className="font-medium">Priya Shah</span>
      </span>
      {["Prefers mornings", "Called on Monday", "Wrote on WhatsApp Friday"].map((m) => (
        <span key={m} data-msg className={cn(PILL, "flex items-center gap-1.5")}>
          <Brain className="size-3 text-muted-foreground" /> {m}
        </span>
      ))}
    </InTurn>
  ),
  tools: () => (
    <InTurn className={cn(PANEL, "flex w-full max-w-md flex-col divide-y text-xs")}>
      {[
        { icon: CalendarCheck, name: "calendar.reschedule", ms: "182 ms" },
        { icon: Mail, name: "email.send", ms: "240 ms" },
        { icon: Webhook, name: "POST /crm/visits", ms: "96 ms" },
      ].map((t) => (
        <span key={t.name} data-msg className="flex items-center gap-2.5 px-4 py-3">
          <t.icon className="size-3.5 text-muted-foreground" />
          <span className="font-mono">{t.name}</span>
          <span className="ml-auto text-muted-foreground tabular-nums">{t.ms}</span>
          <Check className="size-3.5 text-success" />
        </span>
      ))}
    </InTurn>
  ),
  handoff: () => (
    <InTurn className="flex w-full max-w-md flex-col gap-2.5">
      <span className="self-start rounded-2xl bg-muted px-3 py-1.5 text-xs">I think I was charged twice.</span>
      <span data-msg className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
        <Headset className="size-3.5" /> Handed to Billing
      </span>
      <span data-msg className={cn(PANEL, "flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground")}>
        <Sparkles className="size-3.5 shrink-0" />
        <span data-msg data-write className="truncate">
          Sorry, Priya. I&apos;ve refunded the duplicate charge…
        </span>
        <span className="ml-auto rounded-md bg-primary px-2 py-0.5 text-primary-foreground">Send</span>
      </span>
    </InTurn>
  ),
  quality: () => (
    <div className={cn(PANEL, "flex w-full max-w-xs flex-col gap-3 p-4 text-xs")}>
      {[
        ["Accuracy", 96],
        ["Tone", 92],
        ["Policy", 100],
      ].map(([label, v]) => (
        <span key={label} className="flex flex-col gap-1.5">
          <span className="flex justify-between">
            {label} <span className="text-muted-foreground tabular-nums">{v}</span>
          </span>
          <Progress value={Number(v)} className="h-1.5" />
        </span>
      ))}
    </div>
  ),
  journeys: () => (
    <div className="flex flex-col items-center text-xs">
      <span className={PILL}>Wait 1 day</span>
      <span className="h-4 w-px bg-border" />
      <span className={cn(PILL, "flex items-center gap-1.5")}>
        <Phone className="size-3" /> Call
      </span>
      <span className="h-4 w-px bg-border" />
      <span className="flex gap-3">
        <span className={PILL}>Booked</span>
        <span className={cn(PILL, "text-muted-foreground")}>No answer</span>
      </span>
    </div>
  ),
  marketplace: () => (
    <div className="grid w-full max-w-md grid-cols-3 gap-3">
      {[
        ["Receptionist", "Voice"],
        ["Sales follow-up", "Journey"],
        ["Support desk", "Email"],
      ].map(([name, kind]) => (
        <span key={name} className={cn(PANEL, "flex flex-col gap-3 p-3 text-xs")}>
          <span className="flex size-7 items-center justify-center rounded-lg bg-muted">
            <LogoMark className="size-3.5" />
          </span>
          <span className="font-medium">{name}</span>
          <Badge variant="outline" className="text-[10px]">
            {kind}
          </Badge>
        </span>
      ))}
    </div>
  ),
};

export function Features() {
  return (
    <section id="product" className="scroll-mt-24">
      <div className="mx-auto flex max-w-6xl flex-col gap-12 px-4 py-24">
        <h2 className="max-w-2xl text-3xl font-semibold tracking-tight text-balance sm:text-5xl">Everything an AI employee needs to do real work</h2>
        <ScrollReveal className="grid gap-4 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <article
              key={f.id}
              data-reveal
              className={cn("group flex flex-col rounded-3xl border bg-card p-2 transition-colors duration-300 hover:border-foreground/20", f.wide && "lg:col-span-2")}
            >
              <div
                aria-hidden
                className="flex h-60 items-center justify-center overflow-hidden rounded-2xl border bg-muted/40 p-6 transition-transform duration-500 ease-out group-hover:scale-[0.985] motion-reduce:transition-none"
              >
                {MOCKS[f.id]?.()}
              </div>
              <div className="flex flex-col gap-1.5 px-4 pt-5 pb-4">
                <h3 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
                  <f.icon className="size-4 text-muted-foreground" />
                  {f.title}
                </h3>
                <p className="text-sm text-pretty text-muted-foreground">{f.text}</p>
              </div>
            </article>
          ))}
        </ScrollReveal>
      </div>
    </section>
  );
}

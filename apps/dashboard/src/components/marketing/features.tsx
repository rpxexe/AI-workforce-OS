import { BookOpen, Brain, GitBranch, GitCommitVertical, Headset, ShieldCheck, Store, Wrench, type LucideIcon } from "lucide-react";
import { FadeIn } from "@/components/marketing/fade-in";
import { SectionLabel } from "@/components/marketing/section-label";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

// lg: 4 columns; wide cards span 2, ordered so every row fills (2+1+1, 1+2+1, 2+2).
export const FEATURES: { icon: LucideIcon; title: string; text: string; wide?: boolean }[] = [
  {
    icon: GitCommitVertical,
    title: "Versioned employees",
    text: "Write instructions, personality and goals. Every save is a new version; publishing moves the live one, and you can compare or roll back.",
    wide: true,
  },
  { icon: BookOpen, title: "Your knowledge, with sources", text: "Upload PDFs, documents and spreadsheets. Answers cite the passages they came from." },
  { icon: Brain, title: "Customer memory", text: "Preferences and facts carry across calls and chats. You can review, edit or clear what it remembers." },
  { icon: Wrench, title: "Tools", text: "Book meetings, send email, call your APIs and webhooks, with permissions, timeouts and an audit log." },
  {
    icon: Headset,
    title: "Humans in the loop",
    text: "It hands a conversation to your team when a customer asks, when it is unsure, or when the stakes are high. A Copilot drafts the reply.",
    wide: true,
  },
  { icon: ShieldCheck, title: "Quality checks", text: "Conversations are graded for accuracy, tone and policy, and failing patterns become suggested improvements." },
  { icon: GitBranch, title: "Journey builder", text: "Draw follow-ups visually: wait, call, message, branch on what the customer said.", wide: true },
  { icon: Store, title: "Marketplace", text: "Start from ready-made employees and journeys instead of a blank page.", wide: true },
];

export function Features() {
  return (
    <section id="product" className="scroll-mt-20">
      <div className="mx-auto flex max-w-6xl flex-col gap-10 px-4 py-24">
        <FadeIn className="flex max-w-2xl flex-col gap-3">
          <SectionLabel n={2}>Product</SectionLabel>
          <h2 data-reveal className="text-3xl font-semibold tracking-tight text-balance sm:text-5xl">
            Everything an AI employee needs to do real work
          </h2>
        </FadeIn>
        <FadeIn className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map((f) => (
            <Card key={f.title} data-reveal className={cn("gap-3 rounded-2xl transition-colors hover:border-foreground/20 hover:bg-muted/40", f.wide && "lg:col-span-2")}>
              <CardHeader className="gap-3">
                <span className="flex size-9 items-center justify-center rounded-xl border bg-muted">
                  <f.icon className="size-4" />
                </span>
                <CardTitle>{f.title}</CardTitle>
                <CardDescription className="text-pretty">{f.text}</CardDescription>
              </CardHeader>
            </Card>
          ))}
        </FadeIn>
      </div>
    </section>
  );
}

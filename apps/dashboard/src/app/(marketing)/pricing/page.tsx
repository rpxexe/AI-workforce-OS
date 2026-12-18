import { LIMIT_KEYS, LIMIT_LABELS, PLAN_IDS, PLANS, type LimitKey } from "@workforce/shared";
import { ArrowRight, ArrowUpRight, Check, FileText, Gauge, Layers, Wallet } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { DemoButton } from "@/components/marketing/demo-button";
import { FinalCta } from "@/components/marketing/final-cta";
import { PlanGrid } from "@/components/marketing/plan-grid";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const metadata: Metadata = {
  title: "Pricing · Avoxbot",
  description: "A prepaid wallet in rupees: pay as you go with no monthly fee, or a monthly plan with higher limits. Usage is provider cost plus 20%, with GST invoices.",
  alternates: { canonical: "/pricing" },
};

const n = (v: number) => v.toLocaleString("en-US");
const CELL: Record<LimitKey, (v: number) => string> = {
  employees: n,
  conversations: n,
  messages: n,
  voiceMinutes: n,
  storageMb: (v) => (v >= 1000 ? `${n(v / 1000)} GB` : `${n(v)} MB`),
  aiUsageUsd: (v) => `$${n(v)}`,
  toolCalls: n,
  voiceClones: n,
  concurrentCalls: n,
};

// Every plan includes all of these: plans differ only in their limits (packages/shared/src/billing.ts).
const INCLUDED: { group: string; rows: [name: string, detail: string][] }[] = [
  {
    group: "Channels",
    rows: [
      ["Voice calls", "Inbound and outbound phone calls in a natural voice"],
      ["WhatsApp", "Replies to customers on WhatsApp"],
      ["Web chat", "A chat widget for your website"],
      ["Email", "Answers your support inbox"],
    ],
  },
  {
    group: "AI employees",
    rows: [
      ["Versioned instructions", "Personality, goals and rules; publish when ready"],
      ["Knowledge base", "Answers from your documents, with sources"],
      ["Customer memory", "Remembers each customer across channels"],
      ["Tools", "Calendar, email, HTTP requests and webhooks"],
      ["Model routing", "Pick models per task, with fallback"],
    ],
  },
  {
    group: "Teams",
    rows: [
      ["Human handoff", "Hand a conversation to your team, with Sidekick drafts"],
      ["Quality checks", "Reviews conversations and suggests improvements"],
      ["Journey builder", "Multi-step customer journeys"],
      ["Marketplace templates", "Start from ready-made employees"],
    ],
  },
  {
    group: "Developers",
    rows: [
      ["API and SDKs", "Public REST API with 88 endpoints, TypeScript and Python SDKs"],
      ["Webhooks", "16 signed events delivered to your endpoints"],
      ["MCP server", "Connect Claude, ChatGPT, Cursor and other AI tools to your workspace"],
      ["OpenAPI file", "A machine-readable list of every endpoint, to generate clients or import into Postman"],
    ],
  },
];

const API = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/+$/, "");

// How the prepaid wallet works (apps/api/src/billing/wallet.ts, packages/shared/src/billing.ts).
const WALLET: { icon: typeof Wallet; title: string; text: string }[] = [
  { icon: Wallet, title: "Add money", text: "Top up your wallet from ₹500 with UPI, card or net banking through Razorpay. Turn on auto top-up so it never runs dry." },
  { icon: Layers, title: "Pick a plan", text: "Pay as you go has no monthly fee. Starter, Growth and Scale take their monthly fee from the wallet and raise your limits." },
  { icon: Gauge, title: "Pay for what you use", text: "AI messages, voice minutes, phone calls, WhatsApp and email are charged at our providers' cost plus 20%, as they happen." },
  { icon: FileText, title: "Get a GST invoice", text: "Every month's use comes with a GST invoice. Add your GSTIN in Billing to claim input tax credit." },
];

const FAQ = [
  {
    q: 'What does "plus usage" mean?',
    a: "Each AI message, voice minute, phone call, WhatsApp message and email costs us money at our providers. We charge that cost plus 20%, taken from your wallet as you use it. The plan fee is separate.",
  },
  { q: "Is there a free trial?", a: "No. Nothing runs until there is money in your wallet. Pay as you go has no monthly fee, so you can start with ₹500 and pay only for what you use." },
  { q: "What happens when my wallet is empty?", a: "Your AI employees pause until you add money. Turn on auto top-up and the wallet refills itself before it runs out." },
  { q: "Can I get a refund of my wallet balance?", a: "No. Money in the wallet is not refunded, but it stays in your wallet for any use or plan." },
  { q: "I bring my own provider accounts. What do I pay?", a: "You pay your provider directly, plus a small platform fee per call minute and per AI message from your wallet." },
  { q: "Do all plans have every feature?", a: "Yes. Every plan includes every channel and feature. Plans differ in their limits: employees, conversations, messages, voice minutes, storage and tool calls." },
  { q: "What happens when I reach a limit?", a: "That kind of work pauses with a clear message in the dashboard until the next period, or until you move to a bigger plan." },
  { q: "Can I change plans later?", a: "Yes, from Billing in the dashboard, at any time." },
];

export default function PricingPage() {

  return (
    <>
      <section className="mx-auto flex max-w-6xl flex-col gap-14 px-4 pt-16 pb-20 sm:pt-24">
        <div className="flex max-w-2xl flex-col items-start gap-5">
          <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-6xl">Pay for what your AI employees do</h1>
          <p className="text-lg text-muted-foreground text-pretty">
            One prepaid wallet in rupees. Start on Pay as you go with no monthly fee, then move to Starter, Growth or Scale as
            your volume grows. Every plan has every channel and feature; plans differ in their limits.
          </p>
          <div className="flex flex-wrap gap-3">
            <DemoButton className="rounded-full" />
            <Button variant="ghost" className="rounded-full" asChild>
              <Link href="#wallet">
                How billing works <ArrowRight />
              </Link>
            </Button>
          </div>
        </div>

        <PlanGrid />
      </section>

      <section id="wallet" className="scroll-mt-24 border-t">
        <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-20">
          <div className="flex max-w-2xl flex-col gap-3">
            <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">How billing works</h2>
            <p className="text-muted-foreground text-pretty">No bills to chase and no surprises: everything is paid from a wallet you fill in advance.</p>
          </div>
          <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {WALLET.map((step, i) => (
              <li key={step.title}>
                <Card className="h-full rounded-2xl">
                  <CardHeader className="gap-3">
                    <div className="flex items-center justify-between">
                      <span className="flex size-9 items-center justify-center rounded-lg border bg-muted">
                        <step.icon className="size-4" aria-hidden />
                      </span>
                      <span className="text-sm text-muted-foreground tabular-nums">{i + 1}</span>
                    </div>
                    <CardTitle>{step.title}</CardTitle>
                    <CardDescription className="leading-6">{step.text}</CardDescription>
                  </CardHeader>
                </Card>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="breakdown" className="scroll-mt-24 border-t bg-muted/30">
        <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-20">
          <div className="flex flex-col gap-3">
            <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">Feature breakdown</h2>
            <p className="text-muted-foreground">Limits per billing period, and everything every plan includes.</p>
          </div>
          <div className="overflow-hidden rounded-2xl border bg-card">
            <Table className="min-w-[44rem]">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-2/5 py-4 pl-6 text-base text-foreground">Limits</TableHead>
                  {PLAN_IDS.map((id) => (
                    <TableHead key={id} className="py-4 text-center">
                      <span className="block font-semibold text-foreground">{PLANS[id].name}</span>
                      <span className="text-xs font-normal">{PLANS[id].monthlyInr ? `₹${PLANS[id].monthlyInr.toLocaleString("en-IN")} per month` : "No monthly fee"}</span>
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {LIMIT_KEYS.filter((key) => key !== "aiUsageUsd").map((key) => (
                  <TableRow key={key}>
                    <TableCell className="pl-6 text-muted-foreground">{LIMIT_LABELS[key]}</TableCell>
                    {PLAN_IDS.map((id) => (
                      <TableCell key={id} className="text-center tabular-nums">
                        {CELL[key](PLANS[id].limits[key])}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
                {INCLUDED.map((g) => (
                  <IncludedGroup key={g.group} group={g.group} rows={g.rows} />
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      </section>

      <section className="border-t">
        <div className="mx-auto flex max-w-6xl flex-col items-start gap-4 px-4 py-20">
          <h2 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">Building AI employees into your own product?</h2>
          <p className="max-w-2xl text-muted-foreground text-pretty">
            Every plan includes the public API, TypeScript and Python SDKs, signed webhooks and an MCP server. Start
            conversations, place calls, read transcripts and react to events from your own code or AI tools.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button variant="outline" className="rounded-full" asChild>
              <Link href="/docs">
                Read the docs <ArrowRight />
              </Link>
            </Button>
            <Button variant="outline" className="rounded-full" asChild>
              <Link href="/docs/mcp">
                MCP server <ArrowRight />
              </Link>
            </Button>
            <Button variant="ghost" className="rounded-full" asChild>
              <a href={`${API}/v1/openapi.json`} target="_blank" rel="noreferrer">
                OpenAPI file <ArrowUpRight />
              </a>
            </Button>
            <Button variant="ghost" className="rounded-full" asChild>
              <Link href="/#developers">
                How it works <ArrowRight />
              </Link>
            </Button>
          </div>
        </div>
      </section>

      <section className="border-t">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-20 lg:grid-cols-[1fr_2fr]">
          <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">Questions</h2>
          <Accordion type="single" collapsible>
            {FAQ.map((f) => (
              <AccordionItem key={f.q} value={f.q}>
                <AccordionTrigger className="text-base">{f.q}</AccordionTrigger>
                <AccordionContent className="text-muted-foreground">{f.a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </section>

      <FinalCta />
    </>
  );
}

function IncludedGroup({ group, rows }: { group: string; rows: [string, string][] }) {
  return (
    <>
      <TableRow className="bg-muted/40 hover:bg-muted/40">
        <TableCell colSpan={PLAN_IDS.length + 1} className="py-3 pl-6 font-semibold">
          {group}
        </TableCell>
      </TableRow>
      {rows.map(([name, detail]) => (
        <TableRow key={name}>
          <TableCell className="pl-6 whitespace-normal">
            <span className="font-medium">{name}:</span> <span className="text-muted-foreground">{detail}</span>
          </TableCell>
          {PLAN_IDS.map((id) => (
            <TableCell key={id} className="text-center">
              <Check className="mx-auto size-4" aria-label="Included" />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </>
  );
}

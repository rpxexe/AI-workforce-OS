import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { DemoButton } from "@/components/marketing/demo-button";
import { Waveform } from "@/components/marketing/waveform";
import { Button } from "@/components/ui/button";

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/+$/, "");
const QUESTION = encodeURIComponent(`What is Avoxbot (${SITE}) and would its AI employees fit my business?`);
// Each assistant opens with the question filled in.
const ASK = [
  { name: "ChatGPT", href: `https://chatgpt.com/?q=${QUESTION}` },
  { name: "Claude", href: `https://claude.ai/new?q=${QUESTION}` },
  { name: "Perplexity", href: `https://www.perplexity.ai/search?q=${QUESTION}` },
];

export function FinalCta() {
  return (
    <section className="px-4 pb-24">
      <div className="relative mx-auto max-w-6xl overflow-hidden rounded-3xl border bg-card">
        <div className="relative flex flex-col items-center gap-6 px-6 py-20 text-center">
          <Waveform className="h-8" />
          <h2 className="max-w-2xl text-3xl font-semibold tracking-tight text-balance sm:text-5xl">
            Get started now.
            <span className="block">Set up in minutes.</span>
          </h2>
          <p className="max-w-xl text-muted-foreground text-pretty">Start on the free plan, or let us show you how it fits your business.</p>
          <div className="flex flex-wrap justify-center gap-3">
            <Button size="lg" className="rounded-full" asChild>
              <Link href="/sign-up">
                Sign up free <ArrowRight />
              </Link>
            </Button>
            <DemoButton size="lg" className="rounded-full" />
          </div>
          <div className="flex flex-col items-center gap-3 pt-6">
            <span className="text-sm text-muted-foreground">Not sure yet?</span>
            <div className="flex flex-wrap justify-center gap-2">
              {ASK.map((a) => (
                <Button key={a.name} variant="outline" size="sm" className="rounded-full" asChild>
                  <a href={a.href} target="_blank" rel="noreferrer">
                    Ask {a.name}
                  </a>
                </Button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

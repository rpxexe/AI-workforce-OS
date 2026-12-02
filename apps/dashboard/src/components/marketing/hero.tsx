import { ArrowRight, MessageCircle } from "lucide-react";
import Link from "next/link";
import { AppFrame } from "@/components/marketing/app-frame";
import { DemoButton } from "@/components/marketing/demo-button";
import { Waveform } from "@/components/marketing/waveform";
import { Button } from "@/components/ui/button";

/** A pill set inline in the headline, sized to the text. */
function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span aria-hidden className="mx-1 inline-flex h-[0.8em] -translate-y-[0.06em] items-center gap-2 rounded-full border bg-muted px-[0.35em] align-middle">
      {children}
    </span>
  );
}

export function Hero() {
  return (
    <section className="relative overflow-hidden">
      <div className="mx-auto flex max-w-6xl flex-col items-center gap-14 px-4 pt-16 pb-20 sm:pt-24">
        <div className="flex flex-col items-center gap-6 text-center">
          <Link
            href="/#channels"
            className="flex items-center gap-2 rounded-full border bg-muted/50 py-1 pr-3 pl-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <span className="rounded-full bg-foreground px-2 py-0.5 text-xs text-background">beta</span>
            One employee for voice, WhatsApp, web chat and email
            <ArrowRight className="size-3.5 shrink-0" />
          </Link>
          <h1 className="max-w-4xl text-4xl font-semibold tracking-tight text-balance sm:text-6xl lg:text-7xl">
            AI employees
            <Chip>
              <Waveform className="h-[0.45em]" />
            </Chip>
            that answer
            <Chip>
              <MessageCircle className="size-[0.45em]" />
            </Chip>
            every channel
          </h1>
          <p className="max-w-xl text-lg text-muted-foreground text-pretty">
            Build an AI employee once. It takes calls, replies on WhatsApp, chats on your website and answers email. It
            remembers every customer and hands off to your team when it should.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Button size="lg" className="rounded-full" asChild>
              <Link href="/sign-up">
                Sign up free <ArrowRight />
              </Link>
            </Button>
            <DemoButton size="lg" className="rounded-full" />
          </div>
        </div>
        <div className="w-full max-w-5xl">
          <AppFrame />
        </div>
      </div>
    </section>
  );
}

import { ArrowUp, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { CHANNELS } from "@/components/marketing/channel-list";
import { FooterWordmark } from "@/components/marketing/footer-wordmark";
import { StatusBadge } from "@/components/marketing/status-badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";

const API = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/+$/, "");

type FooterLink = { href: string; label: string; external?: boolean };

const COLUMNS: { title: string; links: FooterLink[] }[] = [
  {
    title: "Product",
    links: [
      { href: "/#product", label: "Features" },
      { href: "/use-cases", label: "Use cases" },
      { href: "/#insights", label: "Call insights" },
      { href: "/#journeys", label: "Journeys" },
      { href: "/#integrations", label: "Integrations" },
      { href: "/#security", label: "Security" },
      { href: "/pricing", label: "Pricing" },
      { href: "/pricing#breakdown", label: "Compare plans" },
      { href: "/#faq", label: "FAQ" },
    ],
  },
  {
    title: "Channels",
    links: [
      { href: "/#use-cases", label: "Voice calls" },
      { href: "/#use-cases", label: "WhatsApp" },
      { href: "/#use-cases", label: "Web chat" },
      { href: "/#use-cases", label: "Email" },
    ],
  },
  {
    title: "Developers",
    links: [
      { href: "/#developers", label: "API and SDK" },
      { href: "/#developers", label: "Webhooks" },
      { href: `${API}/v1/openapi.json`, label: "OpenAPI", external: true },
      { href: "/status", label: "Status" },
    ],
  },
  {
    title: "Account",
    links: [
      { href: "/sign-up", label: "Sign up free" },
      { href: "/sign-in", label: "Sign in" },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="relative overflow-hidden border-t bg-muted/30">
      <div className="mx-auto flex max-w-6xl flex-col gap-12 px-4 pt-16 pb-8">
        <div className="grid gap-12 lg:grid-cols-[1.5fr_3fr]">
          <div className="flex flex-col items-start gap-5">
            <Link href="/" aria-label="Avoxbot home" className="text-foreground">
              <Logo className="h-7" />
            </Link>
            <p className="max-w-xs text-sm text-pretty text-muted-foreground">
              AI employees that answer calls, WhatsApp, web chat and email, remember every customer and hand off to your team.
            </p>
            <ul className="flex gap-2" aria-label="Channels">
              {CHANNELS.map((c) => (
                <li key={c.id} className="flex size-9 items-center justify-center rounded-lg border bg-background text-muted-foreground">
                  <c.icon className="size-4" aria-hidden />
                  <span className="sr-only">{c.name}</span>
                </li>
              ))}
            </ul>
            <StatusBadge />
          </div>
          <div className="grid grid-cols-2 gap-10 sm:grid-cols-4">
            {COLUMNS.map((col) => (
              <nav key={col.title} aria-label={col.title} className="flex flex-col items-start gap-3">
                <p className="text-sm font-medium">{col.title}</p>
                {col.links.map((l) => (
                  <Button key={l.label} variant="link" className="h-auto p-0 text-sm font-normal text-muted-foreground hover:text-foreground" asChild>
                    {l.external ? (
                      <a href={l.href} target="_blank" rel="noreferrer">
                        {l.label} <ArrowUpRight className="size-3.5" />
                      </a>
                    ) : (
                      <Link href={l.href}>{l.label}</Link>
                    )}
                  </Button>
                ))}
              </nav>
            ))}
          </div>
        </div>
        <Separator />
        <div className="flex flex-wrap items-center justify-between gap-4 text-sm text-muted-foreground">
          {/* No year: new Date() in a server component breaks static prerendering under cacheComponents. */}
          <p>© Avoxbot. Prices in USD.</p>
          <Button variant="ghost" size="sm" className="rounded-full text-muted-foreground" asChild>
            <a href="#">
              Back to top <ArrowUp />
            </a>
          </Button>
        </div>
      </div>
      <FooterWordmark />
    </footer>
  );
}

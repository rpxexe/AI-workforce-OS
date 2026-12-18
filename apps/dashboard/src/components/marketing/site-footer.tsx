import { ArrowRight, ArrowUp, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { Logo } from "@/components/logo";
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
    ],
  },
  {
    title: "Pricing",
    links: [
      { href: "/pricing", label: "Plans" },
      { href: "/pricing#wallet", label: "How billing works" },
      { href: "/pricing#breakdown", label: "Compare plans" },
      { href: "/#faq", label: "FAQ" },
    ],
  },
  {
    title: "Developers",
    links: [
      { href: "/docs", label: "Docs" },
      { href: "/docs/quick-start", label: "Quick start" },
      { href: "/docs/webhooks", label: "Webhooks" },
      { href: "/docs/mcp", label: "MCP server" },
      { href: `${API}/v1/openapi.json`, label: "OpenAPI", external: true },
    ],
  },
  {
    title: "Company",
    links: [
      { href: "/demo", label: "Book a demo" },
      { href: "/status", label: "Status" },
      { href: "/sign-up", label: "Sign up" },
      { href: "/sign-in", label: "Sign in" },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="relative overflow-hidden border-t bg-muted/30">
      <div className="mx-auto flex max-w-6xl flex-col gap-14 px-4 pt-20 pb-8">
        <div className="grid gap-14 lg:grid-cols-[1.2fr_2fr]">
          <div className="flex flex-col items-start gap-6">
            <Link href="/" aria-label="Avoxbot home" className="text-foreground">
              <Logo className="h-7" />
            </Link>
            <p className="max-w-sm text-2xl font-semibold tracking-tight text-balance">
              AI employees for calls, WhatsApp, web chat and email.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" className="rounded-full" asChild>
                <Link href="/sign-up">
                  Sign up <ArrowRight />
                </Link>
              </Button>
              <StatusBadge />
            </div>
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
          <p>© Avoxbot</p>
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

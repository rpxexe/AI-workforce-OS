import Link from "next/link";
import { Logo, LogoMark } from "@/components/logo";
import { SECTIONS } from "@/components/marketing/site-header";
import { StatusBadge } from "@/components/marketing/status-badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";

const COLUMNS = [
  { title: "Product", links: SECTIONS },
  {
    title: "Account",
    links: [
      { href: "/sign-up", label: "Sign up" },
      { href: "/sign-in", label: "Sign in" },
    ],
  },
  { title: "Resources", links: [{ href: "/status", label: "Status" }] },
];

export function SiteFooter() {
  return (
    <footer className="border-t">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 sm:grid-cols-[1fr_repeat(3,auto)] sm:gap-16">
        <LogoMark className="size-7 text-foreground" />
        {COLUMNS.map((col) => (
          <nav key={col.title} aria-label={col.title} className="flex flex-col items-start gap-1">
            <p className="mb-1 text-sm font-medium">{col.title}</p>
            {col.links.map((l) => (
              <Button key={l.href} variant="link" size="sm" className="h-auto p-0 text-muted-foreground" asChild>
                <Link href={l.href}>{l.label}</Link>
              </Button>
            ))}
          </nav>
        ))}
      </div>
      <Separator />
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-6 text-sm text-muted-foreground">
        {/* No year: new Date() in a server component breaks static prerendering under cacheComponents. */}
        <p>© Avoxbot</p>
        <StatusBadge />
      </div>
      {/* The wordmark, huge and faint, cropped by the page bottom. */}
      <div aria-hidden className="mx-auto max-w-6xl overflow-hidden px-4">
        <Logo className="-mb-[4%] h-auto w-full text-muted-foreground/10" />
      </div>
    </footer>
  );
}

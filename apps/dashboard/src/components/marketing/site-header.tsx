import { Menu } from "lucide-react";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { DemoButton } from "@/components/marketing/demo-button";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

// "/#..." so the links also work from /status.
export const SECTIONS = [
  { href: "/#product", label: "Product" },
  { href: "/#channels", label: "Channels" },
  { href: "/#developers", label: "Developers" },
  { href: "/#pricing", label: "Pricing" },
];

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/70 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-4">
        <Link href="/" aria-label="Avoxbot home" className="text-foreground">
          <Logo className="h-6" />
        </Link>
        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {SECTIONS.map((s) => (
            <Button key={s.href} variant="ghost" size="sm" className="text-muted-foreground" asChild>
              <Link href={s.href}>{s.label}</Link>
            </Button>
          ))}
        </nav>
        <div className="ml-auto hidden items-center gap-2 md:flex">
          <Button variant="ghost" size="sm" asChild>
            <Link href="/sign-in">Sign in</Link>
          </Button>
          <DemoButton size="sm" />
          <Button size="sm" asChild>
            <Link href="/sign-up">Sign up</Link>
          </Button>
        </div>
        <Sheet>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" className="ml-auto md:hidden" aria-label="Open menu">
              <Menu />
            </Button>
          </SheetTrigger>
          <SheetContent side="right" className="w-72">
            <SheetHeader>
              <SheetTitle>
                <Logo className="h-5" />
              </SheetTitle>
            </SheetHeader>
            <nav aria-label="Mobile" className="flex flex-col gap-1 px-4">
              {SECTIONS.map((s) => (
                <SheetClose key={s.href} asChild>
                  <Button variant="ghost" className="justify-start" asChild>
                    <Link href={s.href}>{s.label}</Link>
                  </Button>
                </SheetClose>
              ))}
            </nav>
            <div className="mt-auto flex flex-col gap-2 p-4">
              <Button variant="ghost" asChild>
                <Link href="/sign-in">Sign in</Link>
              </Button>
              <DemoButton />
              <Button asChild>
                <Link href="/sign-up">Sign up</Link>
              </Button>
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </header>
  );
}

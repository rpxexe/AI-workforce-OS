import { Menu } from "lucide-react";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { AccountButtons } from "@/components/marketing/account-buttons";
import { DemoButton } from "@/components/marketing/demo-button";
import { HeaderShell } from "@/components/marketing/header-shell";
import { DevelopersPanel, FeaturesPanel, PANEL, ProductPanel, SolutionsPanel } from "@/components/marketing/nav-menus";
import { Waveform } from "@/components/marketing/waveform";
import { ThemeToggle } from "@/components/shell-parts";
import { Button } from "@/components/ui/button";
import {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
  navigationMenuTriggerStyle,
} from "@/components/ui/navigation-menu";
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

// "/#..." so the links also work from /status.
export const SECTIONS = [
  { href: "/#use-cases", label: "Use cases" },
  { href: "/#product", label: "Features" },
  { href: "/#integrations", label: "Integrations" },
  { href: "/#security", label: "Security" },
  { href: "/#developers", label: "Developers" },
  { href: "/pricing", label: "Pricing" },
  { href: "/#faq", label: "FAQ" },
];

const MENUS = [
  { label: "Product", Panel: ProductPanel },
  { label: "Solutions", Panel: SolutionsPanel, wide: true },
  { label: "Features", Panel: FeaturesPanel, wide: true },
  { label: "Developers", Panel: DevelopersPanel },
];

const TRIGGER = "h-10 rounded-lg bg-transparent px-3.5 text-[15px] data-[state=open]:bg-muted";

export function SiteHeader() {
  return (
    <HeaderShell>
      <Link href="/" aria-label="Avoxbot home" className="flex shrink-0 items-center gap-2.5 text-foreground">
        <Logo className="h-6" />
        <Waveform className="h-4 opacity-70" />
      </Link>
      <NavigationMenu className="hidden lg:flex [&_[data-slot=navigation-menu-viewport]]:mt-3 [&_[data-slot=navigation-menu-viewport]]:rounded-2xl [&_[data-slot=navigation-menu-viewport]]:shadow-xl">
        <NavigationMenuList className="gap-0.5">
          {MENUS.map(({ label, Panel, wide }) => (
            <NavigationMenuItem key={label} value={label}>
              <NavigationMenuTrigger className={TRIGGER}>{label}</NavigationMenuTrigger>
              <NavigationMenuContent className={cn(PANEL, wide && "md:w-[54rem]")}>
                <Panel />
              </NavigationMenuContent>
            </NavigationMenuItem>
          ))}
          <NavigationMenuItem>
            <NavigationMenuLink asChild className={cn(navigationMenuTriggerStyle(), TRIGGER)}>
              <Link href="/pricing">Pricing</Link>
            </NavigationMenuLink>
          </NavigationMenuItem>
        </NavigationMenuList>
      </NavigationMenu>
      <div className="ml-auto hidden items-center gap-1 lg:flex">
        <ThemeToggle />
        <DemoButton variant="ghost" className="text-[15px]" />
        <AccountButtons />
      </div>
      <div className="ml-auto lg:hidden">
        <ThemeToggle />
      </div>
      <Sheet>
        <SheetTrigger asChild>
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu">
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
            <DemoButton />
            <AccountButtons stacked />
          </div>
        </SheetContent>
      </Sheet>
    </HeaderShell>
  );
}

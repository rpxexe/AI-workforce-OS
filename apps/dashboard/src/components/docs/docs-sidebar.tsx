"use client";

import { cn } from "cn";
import { Menu } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { DocsSearch } from "@/components/docs/docs-search";
import { Button } from "@/components/ui/button";
import type { SearchEntry } from "@/lib/docs-site";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

type Groups = { group: string; links: { slug: string; title: string }[] }[];
const hrefOf = (slug: string) => (slug ? `/docs/${slug}` : "/docs");

function Links({ groups, onPick }: { groups: Groups; onPick?: () => void }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Docs" className="flex flex-col gap-6 pb-8 text-sm">
      {groups.map(({ group, links }) => (
        <div key={group} className="flex flex-col gap-1">
          <p className="px-2 pb-1 text-xs font-medium text-muted-foreground">{group}</p>
          {links.map((l) => {
            const href = hrefOf(l.slug);
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                onClick={onPick}
                aria-current={active ? "page" : undefined}
                className={cn("rounded-md px-2 py-1.5 text-foreground/80 transition-colors hover:bg-muted hover:text-foreground", active && "bg-muted font-medium text-foreground")}
              >
                {l.title}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

/** The docs' page list: a column on wide screens, a sheet behind a Menu button on small ones. */
// data-lenis-prevent: the marketing layout's Lenis smooth scroll would otherwise take the wheel and scroll the page, not the list.
export function DocsSidebar({ groups, entries }: { groups: Groups; entries: SearchEntry[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <aside className="hidden lg:sticky lg:top-24 lg:flex lg:h-[calc(100svh-7rem)] lg:flex-col lg:gap-4">
        <DocsSearch entries={entries} />
        <ScrollArea type="always" data-lenis-prevent className="min-h-0 flex-1 pr-4">
          <Links groups={groups} />
        </ScrollArea>
      </aside>
      <div className="flex gap-2 lg:hidden">
        <div className="flex-1">
          <DocsSearch entries={entries} hotkey={false} />
        </div>
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <Button variant="outline" size="sm">
              <Menu aria-hidden />
              Docs menu
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="w-72">
            <SheetHeader>
              <SheetTitle>Docs</SheetTitle>
            </SheetHeader>
            <ScrollArea data-lenis-prevent className="h-[calc(100svh-5rem)] px-4">
              <Links groups={groups} onPick={() => setOpen(false)} />
            </ScrollArea>
          </SheetContent>
        </Sheet>
      </div>
    </>
  );
}

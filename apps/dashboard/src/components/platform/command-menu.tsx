"use client";

import type { PlatformOrganizationPage } from "@workforce/shared";
import { Building2, LogOut, Moon, Search, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { chooseTheme } from "@/lib/auto-theme";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut } from "@/components/ui/command";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { useApiQuery } from "@/lib/api";

export type PlatformCommandPage = { href: string; label: string; icon: LucideIcon; group: string; key?: string };

/** Typing in a field must never trigger a page shortcut. */
const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

/**
 * The platform header's search box, like the organization app's: Ctrl+K jumps to a page or an organization, flips the theme
 * or signs out; G then a letter opens a page. Organizations load only while the palette is open.
 */
export function PlatformCommandMenu({ pages, onSignOut }: { pages: PlatformCommandPage[]; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);
  // The server searches by name or id, so organizations past the first page are found too.
  const orgs = useApiQuery<PlatformOrganizationPage>(open ? `/platform/organizations${search ? `?q=${encodeURIComponent(search)}` : ""}` : null, { keepPrevious: true });

  useEffect(() => {
    let gAt = 0; // when G was pressed, for "G then a letter"
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      const key = e.key.toLowerCase();
      if (Date.now() - gAt < 1500) {
        gAt = 0;
        const page = pages.find((p) => p.key === key);
        if (page) {
          e.preventDefault();
          router.push(page.href);
        }
      } else if (key === "g") gAt = Date.now();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [pages, router]);

  /** Closes the palette, then runs the choice. */
  const run = (action: () => void) => () => {
    setOpen(false);
    setQuery("");
    action();
  };
  const groups = [...new Set(pages.map((p) => p.group))];
  const organizations = orgs.data?.data ?? [];

  return (
    <>
      <Button
        variant="outline"
        onClick={() => setOpen(true)}
        className="h-9 w-full max-w-sm justify-start gap-2 bg-muted/40 px-3 font-normal text-muted-foreground shadow-none"
        aria-label="Search and jump to (Ctrl+K)"
      >
        <Search aria-hidden />
        <span className="hidden truncate sm:inline">Search pages, organizations…</span>
        <KbdGroup className="ml-auto hidden sm:flex">
          <Kbd>Ctrl</Kbd>
          <Kbd>K</Kbd>
        </KbdGroup>
      </Button>

      <CommandDialog open={open} onOpenChange={setOpen} title="Search and jump to" description="Find a page, an organization or an action.">
        <CommandInput placeholder="Type a page, an organization or an action…" value={query} onValueChange={setQuery} />
        <CommandList>
          <CommandEmpty>Nothing matches.</CommandEmpty>

          {groups.map((group) => (
            <CommandGroup key={group} heading={group}>
              {pages
                .filter((p) => p.group === group)
                .map((p) => (
                  <CommandItem key={p.href} value={`${p.label} ${group}`} onSelect={run(() => router.push(p.href))}>
                    <p.icon aria-hidden />
                    {p.label}
                    {p.key && <CommandShortcut>G {p.key.toUpperCase()}</CommandShortcut>}
                  </CommandItem>
                ))}
            </CommandGroup>
          ))}

          <CommandSeparator />
          <CommandGroup heading="Actions">
            <CommandItem value="Toggle theme dark light mode" onSelect={run(() => chooseTheme(setTheme, resolvedTheme === "dark" ? "light" : "dark"))}>
              <Moon aria-hidden />
              Switch to {resolvedTheme === "dark" ? "light" : "dark"} mode
            </CommandItem>
            <CommandItem value="Sign out log out" onSelect={run(onSignOut)}>
              <LogOut aria-hidden />
              Sign out
            </CommandItem>
          </CommandGroup>

          {organizations.length > 0 && (
            <>
              <CommandSeparator />
              <CommandGroup heading="Organizations">
                {organizations.map((o) => (
                  // The query is in the value, so the server's matches (by id too) are never filtered out again here.
                  <CommandItem key={o.id} value={`organization ${o.name} ${o.id} ${query}`} onSelect={run(() => router.push(`/platform/organizations/${encodeURIComponent(o.id)}`))}>
                    <Building2 aria-hidden />
                    <span className="truncate">{o.name}</span>
                    {o.suspended && <Badge variant="destructive">Suspended</Badge>}
                    <CommandShortcut className="tracking-normal">{o.plan}</CommandShortcut>
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          )}
        </CommandList>
      </CommandDialog>
    </>
  );
}

"use client";

import { FileText, Hash, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";
import type { SearchEntry } from "@/lib/docs-site";

/** "Search documentation" with Ctrl/Cmd+K: pages, sections, endpoints and webhook events. */
export function DocsSearch({ entries, hotkey = true }: { entries: SearchEntry[]; hotkey?: boolean }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  useEffect(() => {
    if (!hotkey) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hotkey]);
  const groups = [...new Set(entries.map((e) => e.group))];
  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  return (
    <>
      <Button variant="outline" className="w-full justify-start gap-2 text-muted-foreground" onClick={() => setOpen(true)}>
        <Search aria-hidden />
        <span className="flex-1 text-left">Search docs...</span>
        {hotkey && <Kbd>Ctrl K</Kbd>}
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen} title="Search the docs" description="Pages, sections, endpoints and webhook events">
        <CommandInput placeholder="Search pages, endpoints, events..." />
        <CommandList data-lenis-prevent>
          <CommandEmpty>Nothing found.</CommandEmpty>
          {groups.map((group) => (
            <CommandGroup key={group} heading={group}>
              {entries
                .filter((e) => e.group === group)
                .map((e) => (
                  <CommandItem key={e.href} value={`${e.title} ${e.group} ${e.href}`} keywords={[e.text]} onSelect={() => go(e.href)}>
                    {e.href.includes("#") ? <Hash aria-hidden /> : <FileText aria-hidden />}
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{e.title}</span>
                      {e.text && <span className="truncate text-xs text-muted-foreground">{e.text}</span>}
                    </span>
                  </CommandItem>
                ))}
            </CommandGroup>
          ))}
        </CommandList>
      </CommandDialog>
    </>
  );
}

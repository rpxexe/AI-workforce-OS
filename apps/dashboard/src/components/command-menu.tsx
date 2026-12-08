"use client";

import type { EmployeeSummary } from "@workforce/shared";
import { ArrowUp, Bot, Check, Moon, Plus, Search, Settings, Sparkles, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { PAGE_TABS, switchTabInPlace, type TabbedPage } from "@/lib/tabs";
import { useTheme } from "next-themes";
import { chooseTheme } from "@/lib/auto-theme";
import { useEffect, useState } from "react";
import { AvoAnswer, useAvoChat } from "@/components/assistant";
import { useRotatingExample } from "@/lib/rotating-example";
import { Button } from "@/components/ui/button";
import { CommandDialog, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut } from "@/components/ui/command";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { useApiQuery } from "@/lib/api";
import { useIsAdmin, useWorkspaces } from "@/lib/workspace";

export type CommandPage = { href: string; label: string; icon: LucideIcon; group: string; key?: string };

/** Settings sections and account tabs, reachable from the menu. */
const SETTINGS_PLACES = [
  { href: "/settings?tab=workspaces", label: "Workspaces" },
  { href: "/settings?tab=organization", label: "Organization" },
  { href: "/settings?tab=profile", label: "Profile" },
  { href: "/settings?section=ai-providers", label: "AI providers" },
  { href: "/settings?section=voice", label: "Voice & telephony" },
  { href: "/settings?section=messaging", label: "Messaging" },
  { href: "/settings?section=email", label: "Email" },
  { href: "/settings?section=storage", label: "Storage" },
  { href: "/settings?section=tools", label: "Employee tools" },
  { href: "/settings?section=api-keys", label: "API keys" },
  { href: "/settings?section=webhooks", label: "Webhooks" },
  { href: "/settings?section=audit", label: "Credentials & audit" },
  { href: "/settings?section=developer", label: "Developer" },
];

/** What the empty palette types out, one after another. The first shows in full at once. */
const PLACEHOLDERS = [
  "Ask Avo anything, or search pages…",
  "How do I add a WhatsApp number?",
  "Go to Billing",
  "Why is my quality score low?",
  "Find an employee by name",
  "How do I connect my own OpenAI key?",
];

/** Typing in a field must never trigger a page shortcut. */
const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

/**
 * The header's search box: ⌘K / Ctrl+K opens a palette to jump to any page or employee, switch workspace,
 * start common actions and change the theme, or ask Avo, who answers in the palette. Its contents unmount when it
 * closes, so the search text and Avo's chat start fresh each time; employees load only while it is open.
 */
export function CommandMenu({ pages }: { pages: CommandPage[] }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();

  useEffect(() => {
    let gAt = 0; // when G was pressed, for "G then a letter"
    const onKey = (e: KeyboardEvent) => {
      // Browser autofill fires keydown events without a key.
      if (typeof e.key !== "string") return;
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

  return (
    <>
      <Button
        variant="outline"
        onClick={() => setOpen(true)}
        className="h-9 w-full max-w-sm justify-start gap-2 bg-muted/40 px-3 font-normal text-muted-foreground shadow-none"
        aria-label="Search and jump to (Ctrl+K)"
      >
        <Search aria-hidden />
        <span className="hidden truncate sm:inline">Search pages, employees, actions…</span>
        <KbdGroup className="ml-auto hidden sm:flex">
          <Kbd>Ctrl</Kbd>
          <Kbd>K</Kbd>
        </KbdGroup>
      </Button>

      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title="Search and jump to"
        description="Find a page, an employee or an action, or ask Avo."
        // Escape closes it; the corner is the send-to-Avo arrow.
        showCloseButton={false}
        // Wider and taller than a plain palette, for Avo's answers.
        className="sm:max-w-2xl **:data-[slot=command-input-wrapper]:h-14 [&_[cmdk-input]]:h-14 [&_[cmdk-input]]:text-base [&_[cmdk-list]]:max-h-[min(28rem,60svh)]"
      >
        <Palette pages={pages} close={() => setOpen(false)} />
      </CommandDialog>
    </>
  );
}

/** The palette's contents: the input, then either the search results or Avo's answer. Mounted only while open. */
function Palette({ pages, close }: { pages: CommandPage[]; close: () => void }) {
  const router = useRouter();
  const isAdmin = useIsAdmin();
  const { resolvedTheme, setTheme } = useTheme();
  const { workspace, workspaces = [], select } = useWorkspaces();
  const employees = useApiQuery<EmployeeSummary[]>(workspace ? `/workspaces/${workspace.id}/employees` : null);
  const [search, setSearch] = useState("");
  // When Avo opens a page, the palette closes.
  const avo = useAvoChat({ onNavigate: close });
  // An empty box types out what it can do; with an answer showing it invites a follow-up.
  const { shown } = useRotatingExample(PLACEHOLDERS, search === "" && !avo.active);

  /** Opens a page, or only switches the tab when that page is already open. */
  const go = (href: string) => {
    if (!switchTabInPlace(href)) router.push(href);
  };
  /** Closes the palette, then runs the choice. */
  const run = (action: () => void) => () => {
    close();
    action();
  };
  const groups = [...new Set(pages.map((p) => p.group))];
  const question = search.trim();
  /** Asks Avo what is typed; the answer replaces the results. A failed question goes back into the box. */
  const askAvo = () => {
    if (!question || avo.pending !== null) return;
    setSearch("");
    void avo.ask(question).then((ok) => {
      if (!ok) setSearch(question);
    });
  };

  return (
    <>
      <div className="relative">
        <CommandInput
          placeholder={avo.active ? "Ask a follow-up…" : shown}
          value={search}
          onValueChange={setSearch}
          onKeyDown={(e) => {
            // With an answer showing there is no list to pick from: Enter asks the follow-up.
            if (avo.active && e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              askAvo();
            }
          }}
          className="pr-10"
        />
        <Button size="icon-sm" className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full" disabled={!question || avo.pending !== null} aria-label="Ask Avo" onClick={askAvo}>
          <ArrowUp aria-hidden />
        </Button>
      </div>
      {avo.active ? (
        <AvoAnswer
          question={avo.pending ?? avo.answer?.question ?? ""}
          text={avo.pending !== null ? null : (avo.answer?.text ?? null)}
          onBack={avo.reset}
          onNavigate={close}
        />
      ) : (
        <CommandList>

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
          <CommandGroup heading="Tabs">
            {(Object.keys(PAGE_TABS) as TabbedPage[]).flatMap((page) => {
              const owner = pages.find((p) => p.href === page);
              return PAGE_TABS[page].map((t, i) => (
                <CommandItem key={`${page}:${t.value}`} value={`${owner?.label ?? page} ${t.label} tab`} onSelect={run(() => go(`${page}?tab=${t.value}`))}>
                  {owner && <owner.icon aria-hidden />}
                  {owner?.label} › {t.label}
                  <CommandShortcut>{i + 1}</CommandShortcut>
                </CommandItem>
              ));
            })}
            {SETTINGS_PLACES.map((s) => (
              <CommandItem key={s.href} value={`Settings ${s.label}`} onSelect={run(() => router.push(s.href))}>
                <Settings aria-hidden />
                Settings › {s.label}
              </CommandItem>
            ))}
          </CommandGroup>

          <CommandSeparator />
          <CommandGroup heading="Actions">
            {isAdmin && (
              <CommandItem value="New employee create" onSelect={run(() => router.push("/employees/new"))}>
                <Plus aria-hidden />
                New employee
              </CommandItem>
            )}
            <CommandItem value="Manage workspaces settings" onSelect={run(() => router.push("/settings?tab=workspaces"))}>
              <Settings aria-hidden />
              Manage workspaces
            </CommandItem>
            <CommandItem value="Toggle theme dark light mode" onSelect={run(() => chooseTheme(setTheme, resolvedTheme === "dark" ? "light" : "dark"))}>
              <Moon aria-hidden />
              Switch to {resolvedTheme === "dark" ? "light" : "dark"} mode
            </CommandItem>
          </CommandGroup>

          {workspaces.length > 1 && (
            <>
              <CommandSeparator />
              <CommandGroup heading="Switch workspace">
                {workspaces.map((w) => (
                  <CommandItem key={w.id} value={`workspace ${w.name}`} onSelect={run(() => select(w.id))}>
                    {w.id === workspace?.id ? <Check aria-hidden /> : <span className="size-4" aria-hidden />}
                    {w.name}
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          )}

          {(employees.data?.length ?? 0) > 0 && (
            <>
              <CommandSeparator />
              <CommandGroup heading="Employees">
                {employees.data!.slice(0, 50).map((e) => (
                  <CommandItem key={e.id} value={`employee ${e.name} ${e.role}`} onSelect={run(() => router.push(`/employees/${e.id}`))}>
                    <Bot aria-hidden />
                    <span className="truncate">{e.name}</span>
                    <CommandShortcut className="truncate tracking-normal">{e.role}</CommandShortcut>
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          )}

          {/* Last, and shown whatever is typed: Enter picks it when nothing above matches. */}
          {question && (
            <CommandGroup heading="Avo" forceMount>
              <CommandItem value={`ask-avo ${question}`} forceMount onSelect={askAvo}>
                <Sparkles aria-hidden />
                <span className="truncate">Ask Avo “{question}”</span>
              </CommandItem>
            </CommandGroup>
          )}
        </CommandList>
      )}
    </>
  );
}

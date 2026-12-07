"use client";

import type { GenerateEffort, KnowledgeSourcePage, PhoneNumberInfo, ProviderSettings, ToolInfo } from "@workforce/shared";
import {
  ArrowUp,
  AtSign,
  BookOpen,
  Bookmark,
  BookmarkPlus,
  Eraser,
  ListChecks,
  Plus,
  ShieldCheck,
  SignalHigh,
  SignalLow,
  SignalMedium,
  Slash,
  Trash2,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { Fragment, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { Command, CommandEmpty, CommandGroup, CommandItem, CommandList } from "@/components/ui/command";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupText, InputGroupTextarea } from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useApiQuery } from "@/lib/api";
import { useDescribeSettings, useSavedPrompts, type DescribeSettings } from "@/lib/describe-settings";
import { tokenAt } from "@/lib/describe-token";
import { useRotatingExample } from "@/lib/rotating-example";
import { cn } from "@/lib/utils";
import { describeExamples, isIndianZone } from "./describe-examples.ts";

/** Shortest description the generator accepts. */
export const MIN_DESCRIPTION = 10;

/** Examples that fit what the workspace already has: its knowledge, phone numbers, WhatsApp, region. */
export function useWorkspaceExamples(workspaceId: string) {
  const sources = useApiQuery<KnowledgeSourcePage>(`/workspaces/${workspaceId}/knowledge/sources?limit=2`);
  const numbers = useApiQuery<PhoneNumberInfo[]>(`/workspaces/${workspaceId}/phone-numbers`);
  const providers = useApiQuery<ProviderSettings>("/providers/settings");
  const names = (sources.data?.data ?? []).map((s) => s.name).join("\n");
  const phone = (numbers.data?.length ?? 0) > 0;
  const whatsapp =
    (providers.data?.platform.messaging.length ?? 0) > 0 || (providers.data?.connections ?? []).some((c) => c.providerType === "messaging" && c.status === "active");
  return useMemo(
    () => describeExamples({ sources: names ? names.split("\n") : [], phone, whatsapp, india: isIndianZone(Intl.DateTimeFormat().resolvedOptions().timeZone) }),
    [names, phone, whatsapp],
  );
}

export const EFFORTS: { value: GenerateEffort; label: string; hint: string; icon: LucideIcon }[] = [
  { value: "lite", label: "Low", hint: "Short draft, no questions. Fastest.", icon: SignalLow },
  { value: "standard", label: "Medium", hint: "A full draft and a few questions.", icon: SignalMedium },
  { value: "thorough", label: "High", hint: "Detailed briefing with example replies; asks more.", icon: SignalHigh },
];
const RECOMMENDED: GenerateEffort = "standard";

/** Approval, and a popover with the mode (plan first or build straight away) and the effort: the describe box's bottom row. */
export function DescribeModes({ disabled }: { disabled?: boolean }) {
  const [settings, set] = useDescribeSettings();
  const at = EFFORTS.findIndex((e) => e.value === settings.effort);
  const effort = EFFORTS[at]!;
  const auto = settings.approval === "auto";
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <InputGroupButton
            size="sm"
            disabled={disabled}
            aria-pressed={auto}
            onClick={() => set({ approval: auto ? "required" : "auto" })}
            className={cn(auto && "text-success hover:text-success")}
          >
            {auto ? <Zap aria-hidden /> : <ShieldCheck aria-hidden />}
            {auto ? "Auto-approve" : "Approval required"}
          </InputGroupButton>
        </TooltipTrigger>
        <TooltipContent>
          {auto ? "The employee is created as soon as the draft is written (still a draft, not live)." : "You check the draft in the form and click Create yourself."}
        </TooltipContent>
      </Tooltip>
      <Popover>
        <PopoverTrigger asChild>
          <InputGroupButton size="sm" disabled={disabled} aria-label={`Mode: ${settings.plan ? "Plan" : "Build"}, effort: ${effort.label}`} className="text-muted-foreground">
            {settings.plan ? <ListChecks aria-hidden /> : <effort.icon aria-hidden />}
            {settings.plan ? `Plan · ${effort.label}` : effort.label}
          </InputGroupButton>
        </PopoverTrigger>
        <PopoverContent align="start" className="flex w-72 flex-col gap-5 rounded-2xl p-4">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-muted-foreground">Mode</span>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={settings.plan ? "plan" : "build"}
              onValueChange={(v) => v && set({ plan: v === "plan" })}
              aria-label="Mode"
            >
              <ToggleGroupItem value="plan" className="px-3">Plan</ToggleGroupItem>
              <ToggleGroupItem value="build" className="px-3">Build</ToggleGroupItem>
            </ToggleGroup>
          </div>
          <div className="flex flex-col gap-3">
            <span className="text-sm text-muted-foreground">Effort</span>
            <div className="flex items-baseline gap-1.5 text-sm">
              <span className="font-medium">{effort.label}</span>
              {effort.value === RECOMMENDED && <span className="text-muted-foreground">(Recommended)</span>}
            </div>
            <Slider
              min={0}
              max={EFFORTS.length - 1}
              step={1}
              value={[at]}
              onValueChange={([i]) => set({ effort: EFFORTS[i ?? 1]!.value })}
              aria-label="Effort"
              aria-valuetext={effort.label}
            />
            <div className="flex justify-between text-xs text-muted-foreground" aria-hidden>
              {EFFORTS.map((e) => (
                <span key={e.value}>{e.label}</span>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{effort.hint}</p>
          </div>
          <p className="text-xs text-muted-foreground">
            {settings.plan ? "Plan: see what will be built and approve it before the form fills in." : "Build: the draft goes straight into the form."}
          </p>
        </PopoverContent>
      </Popover>
    </>
  );
}

type Suggestion = { key: string; group: string; label: string; hint?: string; icon: LucideIcon; pick: () => void };
/**
 * The describe box: a description with a typed-out example (Tab takes it), a + menu (reference a resource, commands,
 * saved prompts), "@" to reference knowledge and tools, "/" for commands, and the approval, plan and effort buttons.
 * Enter sends, Shift+Enter adds a line.
 */
export function DescribeComposer({
  workspaceId,
  value,
  onChange,
  onSubmit,
  busy = false,
  id,
  className,
}: {
  workspaceId: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  busy?: boolean;
  id?: string;
  className?: string;
}) {
  const autoId = useId();
  const textId = id ?? autoId;
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  // The token start the admin closed with Escape, so the list stays shut until they type another trigger.
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [settings, setSettings] = useDescribeSettings();
  const saved = useSavedPrompts(workspaceId);
  const examples = useWorkspaceExamples(workspaceId);
  const { example, shown } = useRotatingExample(examples, value === "" && !busy);
  const sources = useApiQuery<KnowledgeSourcePage>(`/workspaces/${workspaceId}/knowledge/sources?limit=50`);
  const tools = useApiQuery<ToolInfo[]>(`/workspaces/${workspaceId}/tools`);
  const ready = value.trim().length >= MIN_DESCRIPTION && !busy;

  /** Replaces `from`..caret with `insert` and puts the caret after it. */
  const replace = (from: number, insert: string) => {
    const next = value.slice(0, from) + insert + value.slice(caret);
    onChange(next);
    const at = from + insert.length;
    setCaret(at);
    requestAnimationFrame(() => {
      const box = document.getElementById(textId) as HTMLTextAreaElement | null;
      box?.focus();
      box?.setSelectionRange(at, at);
    });
  };

  const token = busy ? null : tokenAt(value, caret);
  const open = token !== null && token.start !== dismissed;
  const q = token?.query.toLowerCase() ?? "";
  const matches = (s: string) => s.toLowerCase().includes(q);
  const mode = (patch: Partial<DescribeSettings>, message: string) => () => {
    if (token) replace(token.start, "");
    setSettings(patch);
    toast.success(message);
  };
  /** /save: the description without the "/save" being typed. */
  function saveWithoutToken() {
    const text = (value.slice(0, token?.start ?? 0) + value.slice(caret)).trim();
    if (token) replace(token.start, "");
    if (text.length < MIN_DESCRIPTION) return void toast.error("Write a description first, then save it.");
    saved.save(text);
    toast.success("Prompt saved");
  }
  const commands: Suggestion[] = [
    { key: "plan", group: "Mode", label: "/plan", hint: "Toggle plan mode", icon: ListChecks, pick: mode({ plan: !settings.plan }, settings.plan ? "Plan mode off" : "Plan mode on") },
    { key: "auto", group: "Mode", label: "/auto", hint: "Auto-approve: create once written", icon: Zap, pick: mode({ approval: "auto" }, "Auto-approve on") },
    { key: "approve", group: "Mode", label: "/approve", hint: "Approval required: you click Create", icon: ShieldCheck, pick: mode({ approval: "required" }, "Approval required") },
    ...EFFORTS.map((e) => ({ key: e.value, group: "Effort", label: `/${e.value}`, hint: e.hint, icon: e.icon, pick: mode({ effort: e.value }, `Effort: ${e.label}`) })),
    { key: "save", group: "Prompt", label: "/save", hint: "Save this description", icon: BookmarkPlus, pick: saveWithoutToken },
    { key: "clear", group: "Prompt", label: "/clear", hint: "Empty the box", icon: Eraser, pick: () => onChange("") },
  ];
  const resources: Suggestion[] = [
    ...(sources.data?.data ?? []).map((s) => ({ key: `k-${s.id}`, group: "Knowledge", label: s.name, icon: BookOpen, pick: () => token && replace(token.start, `@${s.name} `) })),
    ...(tools.data ?? []).map((t) => ({ key: `t-${t.name}`, group: "Tools", label: t.title, icon: Wrench, pick: () => token && replace(token.start, `@${t.title} `) })),
  ];
  const items = !open ? [] : (token.kind === "/" ? commands.filter((c) => c.key.startsWith(q) || matches(c.hint ?? "")) : resources.filter((r) => matches(r.label))).slice(0, 12);
  const current = items[Math.min(active, items.length - 1)];
  const groups = [...new Set(items.map((i) => i.group))];

  /** Puts a trigger at the caret (with a space before it when needed) so its list opens. */
  const startToken = (kind: "@" | "/") => {
    const before = value.slice(0, caret);
    replace(caret, `${before === "" || /\s$/.test(before) ? "" : " "}${kind}`);
    setDismissed(null);
  };

  return (
    <Popover open={open} onOpenChange={(o) => !o && token && setDismissed(token.start)}>
      <PopoverAnchor asChild>
        <InputGroup
          className={cn(
            "rounded-3xl bg-card shadow-sm transition-[box-shadow,border-color] duration-300 hover:shadow-md has-[textarea:focus-visible]:shadow-lg",
            className,
          )}
        >
          {/* The typed example, drawn over the empty box so each letter can fade in; the real placeholder stays for screen readers. */}
          {value === "" && shown && !busy && (
            <p aria-hidden className="pointer-events-none absolute inset-x-0 top-0 px-6 pt-6 text-base leading-relaxed text-muted-foreground">
              <span key={example}>
                {/* Letters sit in unbreakable words, so lines still wrap between words. */}
                {shown.split(" ").map((word, w) => (
                  <Fragment key={w}>
                    {w > 0 && " "}
                    <span className="whitespace-nowrap">
                      {Array.from(word, (ch, i) => (
                        <span key={i} className="inline-block animate-letter motion-reduce:animate-none">
                          {ch}
                        </span>
                      ))}
                    </span>
                  </Fragment>
                ))}
              </span>
              <span className="ml-0.5 inline-block h-[1.15em] w-0.5 translate-y-[0.2em] animate-caret rounded-full bg-primary motion-reduce:hidden" />
            </p>
          )}
          <InputGroupTextarea
            id={textId}
            aria-label="Describe the AI employee you want"
            rows={3}
            maxLength={4000}
            value={value}
            disabled={busy}
            placeholder={shown}
            onChange={(e) => {
              onChange(e.target.value);
              setCaret(e.target.selectionStart);
              setActive(0);
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            onKeyDown={(e) => {
              if (open && items.length > 0) {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  setActive((i) => (i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length);
                  return;
                }
                if (e.key === "Enter" || e.key === "Tab") {
                  e.preventDefault();
                  current?.pick();
                  setActive(0);
                  return;
                }
              }
              if (open && e.key === "Escape") {
                e.preventDefault();
                setDismissed(token.start);
              } else if (e.key === "Tab" && !e.shiftKey && value === "" && example) {
                e.preventDefault();
                onChange(example);
              } else if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (ready) onSubmit();
              }
            }}
            className="min-h-32 px-6 pt-6 pb-3 text-base leading-relaxed placeholder:text-transparent md:text-base"
          />
          <InputGroupAddon align="block-end" className="flex-wrap gap-1 px-4 pb-4">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <InputGroupButton variant="outline" size="icon-sm" className="rounded-full" disabled={busy} aria-label="Add">
                  <Plus aria-hidden />
                </InputGroupButton>
              </DropdownMenuTrigger>
              {/* The textarea gets the focus back from the item, not the + button. */}
              <DropdownMenuContent align="start" className="w-60" onCloseAutoFocus={(e) => e.preventDefault()}>
                <DropdownMenuItem onSelect={() => startToken("@")}>
                  <AtSign aria-hidden />
                  Reference a resource
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => startToken("/")}>
                  <Slash aria-hidden />
                  Commands
                </DropdownMenuItem>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <Bookmark aria-hidden />
                    Use a saved prompt
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-72">
                    {saved.prompts.length === 0 && <DropdownMenuLabel className="font-normal text-muted-foreground">No saved prompts yet</DropdownMenuLabel>}
                    {saved.prompts.map((p) => (
                      <DropdownMenuItem key={p.text} onSelect={() => replace(0, p.text)}>
                        <span className="truncate">{p.title}</span>
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      disabled={value.trim().length < MIN_DESCRIPTION}
                      onSelect={() => {
                        saved.save(value);
                        toast.success("Prompt saved");
                      }}
                    >
                      <BookmarkPlus aria-hidden />
                      Save this prompt
                    </DropdownMenuItem>
                    {saved.prompts.length > 0 && (
                      <DropdownMenuSub>
                        <DropdownMenuSubTrigger>
                          <Trash2 aria-hidden />
                          Remove a prompt
                        </DropdownMenuSubTrigger>
                        <DropdownMenuSubContent className="w-72">
                          {saved.prompts.map((p) => (
                            <DropdownMenuItem key={p.text} variant="destructive" onSelect={() => saved.remove(p.text)}>
                              <span className="truncate">{p.title}</span>
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>
                    )}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              </DropdownMenuContent>
            </DropdownMenu>
            <DescribeModes disabled={busy} />
            {value === "" && example && !busy && (
              <InputGroupText className="ml-2 hidden gap-1.5 text-xs md:flex">
                <Kbd>Tab</Kbd> use this example
              </InputGroupText>
            )}
            <InputGroupButton type="button" variant="default" size="icon-sm" className="ml-auto rounded-full" disabled={!ready} onClick={onSubmit} aria-label="Draft this employee">
              {busy ? <Spinner /> : <ArrowUp aria-hidden />}
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        className="w-80 p-0"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <Command shouldFilter={false} value={current?.key ?? ""} onValueChange={(k) => setActive(Math.max(0, items.findIndex((i) => i.key === k)))}>
          <CommandList>
            <CommandEmpty>{token?.kind === "@" ? "No knowledge or tools match." : "No command matches."}</CommandEmpty>
            {groups.map((g) => (
              <CommandGroup key={g} heading={g}>
                {items
                  .filter((i) => i.group === g)
                  .map((i) => (
                    <CommandItem key={i.key} value={i.key} onSelect={() => i.pick()}>
                      <i.icon aria-hidden />
                      <span className="truncate">{i.label}</span>
                      {i.hint && <span className="ml-auto truncate text-xs text-muted-foreground">{i.hint}</span>}
                    </CommandItem>
                  ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

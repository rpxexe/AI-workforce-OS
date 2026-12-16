"use client";

import type { AssistantReply, AssistantRequest, AvoProposal } from "@workforce/shared";
import { ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, Sparkles, SquarePen, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ConfigDiff } from "@/components/improvements/config-diff";
import { Markdown } from "@/components/markdown";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { Badge } from "@/components/ui/badge";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useApi } from "@/lib/api";
import { avoChips } from "@/lib/avo-chips";
import { proposalDiff, proposalToShow, type StoredProposal } from "@/lib/avo-proposal";
import { createPendingOpen, currentAvoEditor, currentAvoEmployee, useAvoDraftVersion, useAvoEditor, useAvoOpen, type AvoEditor } from "@/lib/avo-editor";
import { useWorkspaces } from "@/lib/workspace";
import { cn } from "@/lib/utils";

type Turn = AssistantRequest["messages"][number];

/** Parts fade up one after another: the answer's headline, details and page rows; the window's greeting and suggestions. */
const ENTER = "animate-in fade-in slide-in-from-bottom-1 fill-mode-both duration-500 ease-out motion-reduce:animate-none";
const delay = (ms: number): CSSProperties => ({ animationDelay: `${ms}ms` });

const SUGGESTIONS = ["Take me to billing", "How do I create a new AI employee?", "What needs my attention today?", "Why is my quality score low?"];

/**
 * Numbered steps get a number in a circle instead of "1.". Wins over Streamdown's list classes by specificity (its items
 * have py-1, removed here). The step's line is 24px and the circle 20px at 2px from the top, so the number sits on the
 * first line's middle.
 */
const STEPS_CLASS = cn(
  "[&_ol]:my-3 [&_ol]:ml-0 [&_ol]:list-none [&_ol]:space-y-2.5 [&_ol]:[counter-reset:step]",
  "[&_ol>li]:relative [&_ol>li]:py-0 [&_ol>li]:pl-8 [&_ol>li]:leading-6 [&_ol>li]:[counter-increment:step] [&_ol>li_*]:leading-6",
  "[&_ol>li]:before:absolute [&_ol>li]:before:top-0.5 [&_ol>li]:before:left-0 [&_ol>li]:before:grid [&_ol>li]:before:size-5 [&_ol>li]:before:place-items-center [&_ol>li]:before:rounded-full [&_ol>li]:before:bg-muted [&_ol>li]:before:text-xs [&_ol>li]:before:leading-none [&_ol>li]:before:font-medium [&_ol>li]:before:text-foreground [&_ol>li]:before:content-[counter(step)]",
  "[&_ol>li>p]:my-0 [&_ul]:my-2 [&_p]:my-2",
);

/** The app's own pages an answer links to, once each, in order. */
const pagesIn = (text: string) => {
  const seen = new Map<string, string>();
  for (const [, label, href] of text.matchAll(/\[([^\]]+)\]\((\/[^)\s]*)\)/g)) if (!seen.has(href!)) seen.set(href!, label!.replace(/[*_`]/g, ""));
  return [...seen].map(([href, label]) => ({ href, label }));
};

/**
 * Avo's chat: the turns so far (sent with each question, so follow-ups have context) and the question being answered.
 * When Avo opens a page (its open_page tool) the dashboard goes there and `onNavigate` runs. Lives only while the
 * component using it is mounted, in this tab.
 */
export function useAvoChat({ onNavigate }: { onNavigate?: () => void } = {}) {
  const { workspace } = useWorkspaces();
  const api = useApi();
  const router = useRouter();
  const pathname = usePathname();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, setPending] = useState<string | null>(null);
  /** Changes Avo proposed for the open editor's draft, by the index of the answer that proposed them. */
  const [proposals, setProposals] = useState<Record<number, StoredProposal>>({});

  /** Sends a question; resolves false when it failed (the error toast says why). */
  const ask = async (text: string) => {
    const question = text.trim();
    if (!question || pending !== null || !workspace) return true;
    const next: Turn[] = [...turns, { role: "user", content: question }];
    setPending(question);
    try {
      const editor = currentAvoEditor();
      const employee = currentAvoEmployee();
      const body: AssistantRequest = {
        messages: next.slice(-30),
        page: pathname,
        ...(employee && { employee }),
      };
      const { reply, navigate, proposal } = await api<AssistantReply>(`/workspaces/${workspace.id}/assistant`, { method: "POST", body });
      setTurns([...next, { role: "assistant", content: reply }]);
      if (proposal && editor) setProposals((p) => ({ ...p, [next.length]: { ...proposal, employeeId: editor.id } }));
      if (navigate) {
        router.push(navigate);
        onNavigate?.();
      }
      return true;
    } catch {
      return false;
    } finally {
      setPending(null);
    }
  };

  const reset = () => {
    setTurns([]);
    setProposals({});
  };
  const dismiss = (index: number) =>
    setProposals((p) => {
      const rest = { ...p };
      delete rest[index];
      return rest;
    });

  const last = turns.at(-1);
  const answer = last?.role === "assistant" ? { question: turns.at(-2)?.content ?? "", text: last.content } : null;
  return { ask, reset, turns, pending, answer, proposals, dismiss, active: pending !== null || answer !== null };
}

/**
 * One answer: the first paragraph as a headline, the rest muted with numbered steps and page links, then a row per page
 * it named. `size` sets the headline: large in the command menu, smaller in the chat window. Following a link runs
 * `onNavigate`.
 */
function AnswerBody({ text, size, onNavigate }: { text: string; size: "lg" | "md"; onNavigate?: () => void }) {
  // Links to the app's own pages navigate in place; anything else opens in a new tab.
  // Streamdown's `components` type accepts any props here; `node` is the one prop every element gets.
  const link = (props: { node?: unknown; href?: unknown; children?: unknown }) => {
    const href = typeof props.href === "string" ? props.href : "";
    const children = props.children as ReactNode;
    return href.startsWith("/") ? (
      <Link href={href} onClick={onNavigate} className="inline-flex items-center gap-0.5 font-medium text-foreground no-underline hover:underline">
        {children}
        <ArrowUpRight aria-hidden className="size-3 text-muted-foreground" />
      </Link>
    ) : (
      <a href={href} target="_blank" rel="noopener noreferrer" className="font-medium text-foreground underline underline-offset-4">
        {children}
      </a>
    );
  };
  const [lead = "", ...rest] = text.trim().split(/\n\s*\n/);
  const pages = pagesIn(text);

  return (
    // Keyed by the answer, so each new one plays its entrance.
    <div key={text}>
      <Markdown className={cn("font-semibold text-foreground", size === "lg" ? "text-lg leading-snug" : "text-[0.9375rem] leading-snug", ENTER)} components={{ a: link }}>
        {lead}
      </Markdown>
      {rest.length > 0 && (
        <div className={ENTER} style={delay(150)}>
          <Markdown className={cn("mt-2 text-sm leading-relaxed text-muted-foreground", STEPS_CLASS)} components={{ a: link }}>
            {rest.join("\n\n")}
          </Markdown>
        </div>
      )}
      {pages.length > 0 && (
        <div className={ENTER} style={delay(300)}>
          <Separator className="my-3" />
          <div className="-mx-2 flex flex-col">
            {pages.map((p) => (
              <Item key={p.href} size="sm" asChild className="px-2 py-2">
                <Link href={p.href} onClick={onNavigate} className="group/page">
                  <ItemContent>
                    <ItemTitle>{p.label}</ItemTitle>
                    <ItemDescription>{p.href}</ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <ArrowRight aria-hidden className="size-4 text-muted-foreground transition-transform group-hover/page:translate-x-0.5" />
                  </ItemActions>
                </Link>
              </Item>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Avo reading the workspace: a breathing spark next to shimmering text. */
function Thinking() {
  return (
    <div className="flex items-center gap-2 py-2 text-sm animate-in fade-in duration-300" role="status">
      <Sparkles aria-hidden className="size-4 animate-pulse text-primary" />
      <Shimmer>Avo is looking…</Shimmer>
    </div>
  );
}

/** Avo's answer in the command menu: the question, then the answer. `onNavigate` closes the menu. */
export function AvoAnswer({ question, text, onBack, onNavigate }: { question: string; text: string | null; onBack: () => void; onNavigate: () => void }) {
  return (
    <div className="max-h-[min(34rem,65svh)] overflow-y-auto px-6 py-5" aria-live="polite" aria-busy={text === null}>
      <div className="mb-3 flex items-center gap-2">
        <Badge variant="secondary" className="shrink-0">
          <Sparkles aria-hidden />
          Avo
        </Badge>
        <span className="min-w-0 truncate text-xs text-muted-foreground">{question}</span>
        <Button variant="ghost" size="xs" className="ml-auto shrink-0 text-muted-foreground" onClick={onBack}>
          <ArrowLeft aria-hidden />
          Search
        </Button>
      </div>
      {text === null ? <Thinking /> : <AnswerBody text={text} size="lg" onNavigate={onNavigate} />}
    </div>
  );
}

/** Avo's mark: the spark on a primary tile. */
function AvoMark({ className }: { className?: string }) {
  return (
    <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground", className)}>
      <Sparkles aria-hidden className="size-1/2" />
    </span>
  );
}

/**
 * The header's Ask Avo button and the chat window that pops out under it. The window stays open while the person uses
 * the page behind it (Avo opens pages for them and walks them through), and closes with its X or Escape. Closing keeps
 * the chat; a reload clears it.
 */
export function AvoWindow() {
  const { workspace } = useWorkspaces();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const avo = useAvoChat();
  const editor = useAvoEditor();
  const request = useAvoOpen();
  const [handled, setHandled] = useState(0);
  if (request && request.seq !== handled) {
    setHandled(request.seq);
    setOpen(true);
  }

  const asked = useRef(0);
  const held = useRef(createPendingOpen());
  const ask = (question: string) =>
    void avo.ask(question).then((ok) => {
      if (!ok) setDraft(question);
    });
  const send = (text: string) => {
    const question = text.trim();
    if (!question || avo.pending !== null) return;
    setDraft("");
    ask(question);
  };
  // "Ask Avo to improve" / "Ask Avo to fix" elsewhere on the page: opened above, and asked here when there is a question.
  useEffect(() => {
    if (!request?.question || request.seq === asked.current) return;
    asked.current = request.seq;
    if (avo.pending !== null) held.current.hold(request); // sent when the current answer finishes
    else ask(request.question);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per request
  }, [request]);
  useEffect(() => {
    const next = avo.pending === null ? held.current.take() : null;
    if (next?.question) ask(next.question);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when an answer finishes
  }, [avo.pending]);
  if (!workspace) return null;
  const empty = avo.turns.length === 0 && avo.pending === null;
  const suggestions = editor ? avoChips({ hasFailures: editor.hasFailures, language: editor.draft().language }) : SUGGESTIONS;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="group data-[state=open]:bg-accent">
          <Sparkles aria-hidden className="transition-transform duration-300 group-hover:scale-110 group-hover:rotate-12 group-data-[state=open]:rotate-12" />
          <span className="max-sm:sr-only">Ask Avo</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={10}
        // Stays open while the person uses the page behind it; the X or Escape closes it.
        onInteractOutside={(e) => e.preventDefault()}
        aria-label="Avo"
        className="flex h-[min(42rem,calc(100svh-5rem))] w-[min(28rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl p-0 shadow-xl"
      >
        <header className="flex items-center gap-3 border-b px-4 py-3">
          <AvoMark />
          <div className="min-w-0 flex-1">
            <p className="text-sm leading-tight font-medium">Avo</p>
            <p className="truncate text-xs text-muted-foreground">Your guide to avoXbot · {workspace.name}</p>
          </div>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="New chat" disabled={avo.pending !== null || avo.turns.length === 0} onClick={avo.reset}>
                <SquarePen aria-hidden />
              </Button>
            </TooltipTrigger>
            <TooltipContent>New chat</TooltipContent>
          </Tooltip>
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={() => setOpen(false)}>
            <X aria-hidden />
          </Button>
        </header>

        {empty ? (
          <div className="flex min-h-0 flex-1 flex-col justify-end gap-4 overflow-y-auto p-4">
            <div className={ENTER} style={delay(80)}>
              <p className="text-lg font-medium">Hi, I’m Avo.</p>
              <p className="text-sm text-muted-foreground">
                {editor ? "I can change this employee’s draft. Try:" : "I can take you to any page, walk you through a task, or read your workspace’s numbers."}
              </p>
            </div>
            <div className="flex flex-col gap-2">
              {suggestions.map((s, i) => (
                <Button
                  key={s}
                  variant="outline"
                  className={cn("group/suggestion h-auto justify-between py-2.5 text-left font-normal whitespace-normal", ENTER)}
                  style={delay(160 + i * 60)}
                  onClick={() => send(s)}
                >
                  {s}
                  <ArrowRight aria-hidden className="text-muted-foreground transition-transform group-hover/suggestion:translate-x-0.5" />
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <MessageScrollerProvider autoScroll>
            <MessageScroller className="min-h-0 flex-1">
              <MessageScrollerViewport>
                <MessageScrollerContent role="log" aria-label="Chat with Avo" aria-busy={avo.pending !== null} className="gap-5 px-4 py-5">
                  {avo.turns.map((t, i) => (
                    <MessageScrollerItem key={i} messageId={String(i)} scrollAnchor={t.role === "user"}>
                      {t.role === "user" ? (
                        <Bubble align="end" variant="muted" className="ml-auto max-w-[85%] animate-in fade-in slide-in-from-bottom-1 duration-200">
                          <BubbleContent className="whitespace-pre-wrap">{t.content}</BubbleContent>
                        </Bubble>
                      ) : (
                        <>
                          <AnswerBody text={t.content} size="md" />
                          {(() => {
                            const shown = proposalToShow(avo.proposals[i], editor?.id);
                            return shown && editor && <Proposal proposal={shown} editor={editor} onDone={() => avo.dismiss(i)} />;
                          })()}
                        </>
                      )}
                    </MessageScrollerItem>
                  ))}
                  {avo.pending !== null && (
                    <>
                      <MessageScrollerItem messageId="pending-question" scrollAnchor>
                        <Bubble align="end" variant="muted" className="ml-auto max-w-[85%] animate-in fade-in slide-in-from-bottom-1 duration-200">
                          <BubbleContent className="whitespace-pre-wrap">{avo.pending}</BubbleContent>
                        </Bubble>
                      </MessageScrollerItem>
                      <MessageScrollerItem messageId="pending-answer">
                        <Thinking />
                      </MessageScrollerItem>
                    </>
                  )}
                </MessageScrollerContent>
              </MessageScrollerViewport>
              <MessageScrollerButton />
            </MessageScroller>
          </MessageScrollerProvider>
        )}

        <form
          className="border-t p-3"
          onSubmit={(e) => {
            e.preventDefault();
            send(draft);
          }}
        >
          <InputGroup>
            <InputGroupTextarea
              aria-label="Ask Avo"
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                // Enter sends; Shift+Enter adds a line. Not while an IME is composing.
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder="Ask, or say “take me to billing”…"
              maxLength={4000}
              rows={1}
              className="max-h-32 min-h-10 px-3 py-2.5"
            />
            <InputGroupAddon align="inline-end" className="self-end">
              <InputGroupButton type="submit" size="icon-sm" variant="default" className="ml-auto rounded-full" disabled={avo.pending !== null || draft.trim() === ""} aria-label="Send">
                {avo.pending !== null ? <Spinner /> : <ArrowUp aria-hidden />}
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
          <p className="mt-2 text-center text-xs text-muted-foreground">Avo only answers questions about avoXbot and your workspace.</p>
        </form>
      </PopoverContent>
    </Popover>
  );
}

/** Avo's proposed changes as a diff of the draft; Apply writes them into the form (not saved), Dismiss drops them. */
function Proposal({ proposal, editor, onDone }: { proposal: AvoProposal; editor: AvoEditor; onDone: () => void }) {
  useAvoDraftVersion(); // re-render when the admin edits the form
  const { before, after } = proposalDiff(proposal, editor.draft());
  return (
    <div className="mt-3 flex flex-col gap-3 rounded-lg border p-3">
      <p className="text-sm">{proposal.reason}</p>
      <ConfigDiff before={before} after={after} />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={onDone}>
          Dismiss
        </Button>
        <Button
          size="sm"
          onClick={() => {
            editor.apply(proposal.changes);
            onDone();
          }}
        >
          Apply to the form
        </Button>
      </div>
    </div>
  );
}

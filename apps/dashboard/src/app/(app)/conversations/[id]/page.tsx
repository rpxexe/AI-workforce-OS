"use client";

import {
  HANDOFF_TRIGGER_LABELS,
  type CallTransferRecord,
  type ConversationAction,
  type ConversationMessage,
  type CopilotSuggestion,
  type AgentMedia,
  type InboxConversation,
  type MessagePage,
} from "@workforce/shared";
import { ArrowLeft, ArrowUp, Bot, Paperclip, Phone, PhoneForwarded, type LucideIcon, CornerDownLeft, Hand, RotateCcw, Sparkles, UserRoundCheck, CircleCheck, X } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { useAuth } from "@/lib/auth-client";
import { Checkpoint, MessageSources, MessageTools, Suggestions, useToolExecutions } from "@/components/chat/message-parts";
import { ConversationInsightCard } from "@/components/inbox/conversation-insight";
import { LoadOnView } from "@/components/load-on-view";
import { channelIcon, CHANNEL_LABELS, ConversationStatusBadge, formatDuration, initials, timeAgo } from "@/components/inbox/meta";
import { ErrorState } from "@/components/states";
import { Skeleton as Skullet } from "skullet/react";
import { LogoMark } from "@/components/logo";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConversationQuality } from "@/components/quality/conversation-quality";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Item, ItemContent, ItemDescription } from "@/components/ui/item";
import { Markdown } from "@/components/markdown";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Message, MessageContent, MessageHeader } from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useApi, useApiQuery } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useMembers } from "@/lib/members";
import { catchUp, mergeMessages } from "@/lib/messages";
import { useLiveConnected, useLiveEvents } from "@/lib/live";
import { withWorkspace } from "@/lib/workspace";
import { toast } from "sonner";

/** How often an open conversation looks for new messages while the live stream is down, and while it is up (a backup). */
const REFRESH_MS = 4000;
const BACKUP_POLL_MS = 60_000;
const UNASSIGNED = "__queue";
/** At most one typing ping every few seconds; the API counts a ping as typing for 6 s. */
const TYPING_PING_MS = 3000;
const NO_MESSAGES: ConversationMessage[] = [];
/** Markdown on the AI's primary-colour bubble: links and inline code in its own colour; code blocks and tables on a normal surface. */
const ON_PRIMARY = cn(
  "[&_[data-streamdown=link]]:text-primary-foreground",
  "[&_[data-streamdown=inline-code]]:bg-primary-foreground/15 [&_[data-streamdown=inline-code]]:text-primary-foreground",
  "[&_[data-streamdown=blockquote]]:border-primary-foreground/40 [&_[data-streamdown=blockquote]]:text-primary-foreground/80",
  "[&_[data-streamdown=code-block]]:bg-background [&_[data-streamdown=code-block]]:text-foreground",
  "[&_[data-streamdown=table]]:bg-background [&_[data-streamdown=table]]:text-foreground",
);

/** The success toast for each conversation action. */
const ACTION_DONE: Record<ConversationAction["action"], string> = {
  take_over: "You took over",
  assign: "Conversation assigned",
  return_to_ai: "Handed back to the AI",
  resolve: "Conversation resolved",
  reopen: "Conversation reopened",
};

const TRANSFER_RESULTS: Record<CallTransferRecord["status"], (t: CallTransferRecord) => string> = {
  INITIATED: () => "",
  COMPLETED: (t) => `Call transfer answered; talked ${formatDuration(t.talkSec === null ? null : t.talkSec * 1000)}`,
  NO_ANSWER: (t) => `No one answered ${t.to}: call the customer back`,
  BUSY: (t) => `${t.to} was busy: call the customer back`,
  CANCELED: () => "The caller hung up before the transfer was answered: call them back",
  FAILED: (t) => `The call could not be transferred (${t.error ?? "unknown error"}): call the customer back`,
};

// One line each, like most chat turns: the skeleton draws each bubble as one block, so long texts make tall blocks.
const SAMPLE_TEXTS = [
  "Hi, my order has not arrived yet.",
  "Sorry about that. It shipped on Monday and arrives by Friday.",
  "Can I change the delivery address?",
  "Yes, send me the new address and I will update it.",
  "It is 12 MG Road, Bengaluru.",
  "Done. The courier has the new address.",
  "Thanks, that helps a lot.",
];

// Stands in for the real data so Skullet can draw a skeleton the shape of this page; never shown as data.
const SAMPLE: InboxConversation = {
  id: "sample",
  title: "Order delivery question",
  channel: "web",
  status: "AI_ACTIVE",
  assignedTo: null,
  employee: { id: "sample-employee", name: "Support assistant" },
  customer: { id: "sample-customer", externalId: "customer@example.com", name: "Sample customer" },
  updatedAt: "2026-01-01T00:00:00.000Z",
  messages: SAMPLE_TEXTS.map((content, i): ConversationMessage => ({
    id: `sample-${i}`,
    role: i % 2 === 0 ? "USER" : "ASSISTANT",
    content,
    createdAt: "2026-01-01T00:00:00.000Z",
    authorId: null,
    employeeVersion: null,
    model: null,
    inputTokens: null,
    outputTokens: null,
    sources: [],
    tools: [],
  })),
  olderCursor: null,
  newestCursor: "",
  caughtUp: true,
  handoffs: [],
  suggestions: [],
  transfers: [],
  canReply: true,
  browserCall: false,
  insight: {
    primaryLanguage: "en",
    languages: [{ language: "en", messages: 3 }],
    switches: 0,
    codeSwitchedMessages: 0,
    messages: [],
    sentiment: "neutral",
    sentimentIndicators: [],
    intent: "order_status",
    intents: ["order_status", "delivery"],
    entities: [],
    resolution: "open",
    resolutionSignals: [],
    escalation: { escalated: false, handoffs: 0, triggers: [], signals: [] },
  },
};

type Entry =
  | ({ kind: "message"; at: string } & Pick<ConversationMessage, "id" | "role" | "content" | "authorId" | "sources" | "tools">)
  | { kind: "event"; at: string; id: string; text: string; icon: LucideIcon };

/** Messages and handoff events, in time order. While earlier messages are still to load, events before the first loaded one wait with them. */
function timeline(c: InboxConversation, nameOf: (id: string | null) => string, complete: boolean): Entry[] {
  const entries: Entry[] = c.messages.map((m) => ({
    kind: "message",
    at: m.createdAt,
    id: m.id,
    role: m.role,
    content: m.content,
    authorId: m.authorId,
    sources: m.sources,
    tools: m.tools,
  }));
  for (const h of c.handoffs) {
    entries.push({ kind: "event", at: h.requestedAt, id: `${h.id}:start`, icon: Hand, text: `Handed to people: ${HANDOFF_TRIGGER_LABELS[h.trigger]}. ${h.reason}` });
    if (h.acceptedAt) entries.push({ kind: "event", at: h.acceptedAt, id: `${h.id}:accept`, icon: UserRoundCheck, text: `${nameOf(h.assignedTo)} took over` });
    if (h.endedAt)
      entries.push({
        kind: "event",
        at: h.endedAt,
        id: `${h.id}:end`,
        icon: h.outcome === "resolved" ? CircleCheck : Bot,
        text: h.outcome === "resolved" ? "Resolved" : "Handed back to the AI",
      });
  }
  for (const t of c.transfers) {
    entries.push({ kind: "event", at: t.createdAt, id: `${t.id}:start`, icon: PhoneForwarded, text: `Transferring the call to ${t.to}` });
    if (t.endedAt) entries.push({ kind: "event", at: t.endedAt, id: `${t.id}:end`, icon: Phone, text: TRANSFER_RESULTS[t.status](t) });
  }
  const from = complete ? "" : (c.messages[0]?.createdAt ?? "");
  return entries.filter((e) => e.at >= from).sort((a, b) => a.at.localeCompare(b.at));
}

function Copilot({ suggestions, busy, onSuggest, onUse }: {
  suggestions: CopilotSuggestion[];
  busy: boolean;
  onSuggest: () => void;
  onUse: (s: CopilotSuggestion) => void;
}) {
  const latest = suggestions[0];
  return (
    // Flat inside the side column, like the landing page's customer panel.
    <Card className="h-fit gap-4 border-0 bg-transparent py-0 shadow-none *:data-[slot^=card-]:px-0">
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          <Sparkles className="size-4" aria-hidden />
          Sidekick
        </CardTitle>
        <Button size="sm" variant="outline" onClick={onSuggest} disabled={busy}>
          {busy ? "Thinking…" : latest ? "Suggest again" : "Suggest"}
        </Button>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm" aria-live="polite">
        {!latest ? (
          <p className="text-muted-foreground">
            Get a summary of the customer, a suggested reply, what they told us before, the company knowledge that applies, and a next step. Suggestions are never sent on their own.
          </p>
        ) : (
          <>
            {latest.summary && (
              <section className="flex flex-col gap-1">
                <h3 className="font-medium">Customer summary</h3>
                <p className="text-muted-foreground">{latest.summary}</p>
              </section>
            )}
            <section className="flex flex-col gap-2">
              <h3 className="font-medium">Suggested response</h3>
              <p className="rounded-md bg-muted px-3 py-2 whitespace-pre-wrap">{latest.reply}</p>
              <Button size="sm" variant="secondary" className="w-fit" onClick={() => onUse(latest)} disabled={latest.usedInMessageId !== null}>
                <CornerDownLeft aria-hidden />
                {latest.usedInMessageId ? "Used" : "Use this reply"}
              </Button>
            </section>
            {latest.nextAction && (
              <section className="flex flex-col gap-1">
                <h3 className="font-medium">Recommended next action</h3>
                <p className="text-muted-foreground">{latest.nextAction}</p>
              </section>
            )}
            <section className="flex flex-col gap-1">
              <h3 className="font-medium">Relevant memory</h3>
              {latest.memory.length === 0 ? (
                <p className="text-muted-foreground">Nothing remembered about this customer yet.</p>
              ) : (
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                  {latest.memory.map((f) => (
                    <div key={f.key} className="contents">
                      <dt className="text-muted-foreground">{f.key.replaceAll("_", " ")}</dt>
                      <dd className="break-words">{f.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </section>
            <section className="flex flex-col gap-1">
              <h3 className="font-medium">Knowledge citations</h3>
              {latest.citations.length === 0 ? (
                <p className="text-muted-foreground">No company knowledge applied.</p>
              ) : (
                <ol className="flex flex-col gap-2">
                  {latest.citations.map((c, i) => (
                    <Item key={`${c.documentId}:${c.page}:${i}`} variant="outline" asChild>
                      <li>
                        <ItemContent className="gap-0">
                          <p className="font-medium">
                            {c.documentName}
                            {c.page !== null && <span className="font-normal text-muted-foreground">, page {c.page}</span>}
                          </p>
                          <ItemDescription className="line-clamp-3">{c.excerpt}</ItemDescription>
                        </ItemContent>
                      </li>
                    </Item>
                  ))}
                </ol>
              )}
            </section>
            <p className="text-xs text-muted-foreground">Suggested {timeAgo(latest.createdAt)}</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

type ComposerHandle = { fill: (text: string, suggestionId: string) => void };

/**
 * The reply box: one line until the text wraps, then text on top and buttons under it. It keeps the draft itself, so a
 * keystroke redraws only this box, not the thread. The Copilot drafts into it; a person reads and sends.
 */
function Composer({
  ref,
  path,
  channel,
  status,
  busy,
  latestSuggestion,
  onSend,
  onSuggest,
}: {
  ref: Ref<ComposerHandle>;
  path: string;
  channel: string;
  status: InboxConversation["status"];
  busy: string | undefined;
  latestSuggestion: CopilotSuggestion | undefined;
  onSend: (text: string, suggestionId: string | undefined, name: string, media?: AgentMedia) => Promise<boolean>;
  onSuggest: () => Promise<CopilotSuggestion | undefined>;
}) {
  const api = useApi();
  const [draft, setDraft] = useState("");
  /** WhatsApp only: a file WhatsApp fetches from its public link; the text becomes its caption. */
  const [file, setFile] = useState<AgentMedia>();
  const [fileForm, setFileForm] = useState<{ open: boolean; url: string; kind: AgentMedia["kind"] }>({ open: false, url: "", kind: "document" });
  const [suggestionId, setSuggestionId] = useState<string>();
  const [tall, setTall] = useState(false);
  /** One line until the text wraps or has a line break; back to one line when emptied. */
  const fit = (text: string) => {
    if (text === "") return setTall(false);
    const box = document.getElementById("agent-message");
    // One line is under 48px at any text size; the box grows with its text (field-sizing: content).
    if (!tall && (text.includes("\n") || (box !== null && box.scrollHeight > 48))) setTall(true);
  };

  // The customer sees your first name and "typing" in the web chat widget.
  const myName = useAuth().user?.name.split(" ")[0] ?? "";
  const lastTypingPing = useRef(0);
  const typing = () => {
    const now = Date.now();
    if (now - lastTypingPing.current < TYPING_PING_MS) return;
    lastTypingPing.current = now;
    api(`${path}/typing`, { method: "POST", body: { name: myName }, toast: false }).catch(() => {});
  };

  // Fills the box rather than sending: a person reads and edits a Copilot reply first.
  const fill = (text: string, id: string | undefined) => {
    setDraft(text);
    setSuggestionId(id);
    // Measured once the box holds the new text.
    requestAnimationFrame(() => fit(text));
    document.getElementById("agent-message")?.focus();
  };
  useImperativeHandle(ref, () => ({ fill }));

  const send = async () => {
    const text = draft.trim();
    if ((!text && !file) || busy) return;
    if (await onSend(text, suggestionId, myName, file)) {
      setDraft("");
      setSuggestionId(undefined);
      setFile(undefined);
      setTall(false);
    }
  };

  const fileButton = channel === "whatsapp" && (
    <Popover open={fileForm.open} onOpenChange={(open) => setFileForm({ ...fileForm, open })}>
      <PopoverTrigger asChild>
        <InputGroupButton type="button" size="icon-sm" variant="ghost" aria-label="Attach a file" disabled={busy !== undefined}>
          <Paperclip aria-hidden />
        </InputGroupButton>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-80 flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="file-url">Public link to the file</Label>
          <Input id="file-url" placeholder="https://example.com/price-list.pdf" value={fileForm.url} onChange={(e) => setFileForm({ ...fileForm, url: e.target.value })} />
          <p className="text-xs text-muted-foreground">WhatsApp fetches it from this https link. Your message becomes its caption.</p>
        </div>
        <Select value={fileForm.kind} onValueChange={(kind) => setFileForm({ ...fileForm, kind: kind as AgentMedia["kind"] })}>
          <SelectTrigger aria-label="Kind of file" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="document">Document (PDF and others)</SelectItem>
            <SelectItem value="image">Image</SelectItem>
            <SelectItem value="video">Video</SelectItem>
            <SelectItem value="audio">Audio</SelectItem>
          </SelectContent>
        </Select>
        <Button
          size="sm"
          disabled={!/^https:\/\/\S+$/.test(fileForm.url.trim())}
          onClick={() => {
            const url = fileForm.url.trim();
            setFile({ url, kind: fileForm.kind, filename: decodeURIComponent(url.split(/[?#]/)[0]!.split("/").pop() || "") || undefined });
            setFileForm({ open: false, url: "", kind: "document" });
          }}
        >
          Attach
        </Button>
      </PopoverContent>
    </Popover>
  );

  const copilotButton = (
    <InputGroupButton
      type="button"
      size="sm"
      variant="ghost"
      disabled={busy !== undefined}
      onClick={async () => {
        const s = await onSuggest();
        if (s) fill(s.reply, s.id);
      }}
    >
      {busy === "copilot" ? <Spinner /> : <Sparkles aria-hidden />}
      Sidekick
    </InputGroupButton>
  );
  const sendButton = (
    <InputGroupButton
      type="submit"
      size="icon-sm"
      variant="default"
      className="ml-auto rounded-full"
      disabled={busy !== undefined || (draft.trim() === "" && !file)}
      aria-label="Send"
    >
      {busy === "send" ? <Spinner /> : <ArrowUp aria-hidden />}
    </InputGroupButton>
  );

  return (
    <div className="flex flex-col gap-2">
      <Suggestions
        items={latestSuggestion && latestSuggestion.usedInMessageId === null && draft !== latestSuggestion.reply ? [latestSuggestion.reply] : []}
        disabled={busy !== undefined}
        onPick={(reply) => fill(reply, latestSuggestion?.id)}
      />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <InputGroup className="rounded-2xl">
          <InputGroupTextarea
            id="agent-message"
            aria-label="Your reply"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              // The box already holds the new text, so it can be measured now.
              fit(e.target.value);
              if (e.target.value.trim()) typing();
            }}
            onKeyDown={(e) => {
              // Enter sends; Shift+Enter adds a line. Not while an IME is composing.
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            placeholder={`Reply on ${CHANNEL_LABELS[channel] ?? channel}`}
            maxLength={4000}
            rows={1}
            className={cn("max-h-48 overflow-y-auto", tall ? "min-h-12 px-4 pt-3" : "min-h-0 px-2 py-2.5")}
          />
          {/* Short: one line, Copilot | text | send. Once it wraps: text on top, growing then scrolling, tools under it.
              The textarea stays the first child either way, so it keeps focus when the layout switches. */}
          {!tall ? (
            <>
              <InputGroupAddon align="inline-start">
                {copilotButton}
                {fileButton}
              </InputGroupAddon>
              <InputGroupAddon align="inline-end">{sendButton}</InputGroupAddon>
            </>
          ) : (
            <InputGroupAddon align="block-end">
              {copilotButton}
              {fileButton}
              {sendButton}
            </InputGroupAddon>
          )}
        </InputGroup>
      </form>
      {file && (
        <Badge variant="secondary" className="max-w-full gap-1">
          <Paperclip aria-hidden />
          <span className="truncate">{file.filename ?? file.url}</span>
          <Button variant="ghost" size="icon-sm" className="size-4" aria-label="Remove the file" onClick={() => setFile(undefined)}>
            <X aria-hidden />
          </Button>
        </Badge>
      )}
      <p className="text-xs text-muted-foreground">
        {status === "HUMAN_ACTIVE"
          ? "The AI is silent until someone returns the conversation to it."
          : "Sending takes the conversation over: the AI stops answering until it is returned to it."}
        {suggestionId && " Started from Sidekick's suggestion."}
      </p>
    </div>
  );
}

export default withWorkspace(function ConversationPage({ workspace }) {
  const { id } = useParams<{ id: string }>();
  const api = useApi();
  const path = `/workspaces/${workspace.id}/conversations/${id}`;
  const { data, error, reload, setData } = useApiQuery<InboxConversation>(path);
  const { me, list: members, nameOf } = useMembers();
  // The reply box keeps its own draft (so typing redraws only the box); the Copilot fills it through this handle.
  const composer = useRef<ComposerHandle>(null);
  const [busy, setBusy] = useState<string>();
  const [panel, setPanel] = useState("copilot");
  // The transcript as loaded: the first window, earlier pages (scrolling to the top), and what polls and replies
  // added. `older` opens the page before it (null: complete); `newest` is where the next poll continues.
  const [thread, setThread] = useState<{ id: string; messages: ConversationMessage[]; older: string | null; newest: string }>();
  const [shown, setShown] = useState(data);
  if (data !== shown) {
    setShown(data);
    if (data)
      setThread((t) =>
        t?.id === data.id
          ? { ...t, messages: mergeMessages(t.messages, data.messages) }
          : { id: data.id, messages: data.messages, older: data.olderCursor, newest: data.newestCursor },
      );
  }
  const [loadingOlder, setLoadingOlder] = useState(false);
  const loadOlder = async () => {
    if (!thread?.older || loadingOlder) return;
    const { id: conversationId, older } = thread;
    setLoadingOlder(true);
    try {
      const page = await api<MessagePage>(`${path}/messages?cursor=${encodeURIComponent(older)}`);
      setThread((t) => (t?.id === conversationId ? { ...t, messages: mergeMessages(page.data, t.messages), older: page.nextCursor } : t));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not load earlier messages.");
    } finally {
      setLoadingOlder(false);
    }
  };
  const messages = data && thread?.id === data.id ? thread.messages : (data?.messages ?? NO_MESSAGES);
  const executions = useToolExecutions(workspace.id, data?.id, messages);

  // Each poll asks only for what is new since the newest message it has (following …/messages/new when more than one
  // window came in), plus the conversation's state. The cached detail keeps its first window, so a later visit can
  // still page back from it.
  const latest = useRef({ thread, data });
  useEffect(() => {
    latest.current = { thread, data };
  });
  const polling = useRef(false);
  const poll = useCallback(async () => {
    const { thread: t } = latest.current;
    if (polling.current || !t || t.id !== latest.current.data?.id) return;
    polling.current = true;
    try {
      const d = await api<InboxConversation>(`${path}?after=${encodeURIComponent(t.newest)}`);
      const rest = d.caughtUp ? { messages: [], cursor: d.newestCursor } : await catchUp(api, path, d.newestCursor);
      setThread((x) => (x?.id === d.id ? { ...x, messages: mergeMessages(x.messages, [...d.messages, ...rest.messages]), newest: rest.cursor } : x));
      const shownNow = latest.current.data;
      if (shownNow?.id === d.id)
        setData({ ...d, messages: shownNow.messages, olderCursor: shownNow.olderCursor, newestCursor: shownNow.newestCursor, caughtUp: true });
    } catch {
      // The next event or backup poll tries again.
    } finally {
      polling.current = false;
    }
  }, [api, path, setData]);

  // Opening the conversation, and reading what arrives while it is open (in a visible tab), marks it read for you.
  const markRead = useCallback(() => {
    if (!document.hidden) api(`${path}/read`, { method: "POST", toast: false }).catch(() => {});
  }, [api, path]);
  useEffect(markRead, [markRead]);

  // Live: a change to this conversation (or the stream coming back) fetches what is new. The timer is only a backup.
  useLiveEvents((signal) => {
    if ((signal.type === "conversation_updated" && signal.conversationId === id) || signal.type === "reconnected") {
      void poll();
      markRead();
    }
  });
  const connected = useLiveConnected();
  useEffect(() => {
    const timer = setInterval(() => void poll(), connected ? BACKUP_POLL_MS : REFRESH_MS);
    return () => clearInterval(timer);
  }, [poll, connected]);

  if (error && !data) return <ErrorState message={error.message} onRetry={reload} />;
  const view = (data: InboxConversation) => {
    const run = async (label: string, work: () => Promise<InboxConversation>) => {
      setBusy(label);
      try {
        setData(await work());
        return true;
      } catch {
        // The toast in useApi shows why it failed.
        return false;
      } finally {
        setBusy(undefined);
      }
    };
    const act = (action: ConversationAction) => {
      const toast = action.action === "assign" && action.userId === null ? "Returned to the queue" : ACTION_DONE[action.action];
      return run(action.action, () => api<InboxConversation>(path, { method: "PATCH", body: action, toast }));
    };

    // No success toast: the reply appears in the thread. A failure still toasts, and the box keeps the draft.
    const send = (text: string, suggestionId: string | undefined, name: string, media?: AgentMedia) =>
      run("send", () => api<InboxConversation>(`${path}/messages`, { method: "POST", body: { text, suggestionId, name, media } }));

    /** Asks the Copilot; returns its suggestion, or nothing when it failed. */
    const suggest = async (): Promise<CopilotSuggestion | undefined> => {
      setBusy("copilot");
      try {
        // No loading or success toast: the Copilot buttons spin and the reply fills the box. A failure still toasts.
        const suggestion = await api<CopilotSuggestion>(`${path}/copilot`, { method: "POST" });
        setData({ ...data, suggestions: [suggestion, ...data.suggestions] });
        return suggestion;
      } catch {
        // The toast in useApi shows why it failed.
      } finally {
        setBusy(undefined);
      }
    };

    const withPeople = data.status === "WAITING_FOR_HUMAN" || data.status === "HUMAN_ACTIVE";
    // Every earlier message is loaded (or there were none).
    const complete = thread?.id !== data.id || thread.older === null;
    const mine = data.assignedTo !== null && data.assignedTo === me;
    // As in the list: the customer, or the AI employee when there is none (test chat, API, seeded data).
    const name = data.customer?.name ?? data.customer?.externalId ?? data.employee.name;
    const ChannelIcon = channelIcon(data.channel);
    const who = (e: Extract<Entry, { kind: "message" }>) =>
      e.role === "USER" ? (data.customer?.name ?? "Customer") : e.role === "AGENT" ? nameOf(e.authorId) : `${data.employee.name} (AI)`;

    return (
      // The inbox layout gives this pane its height on desktop; only the thread and the side column scroll.
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="flex shrink-0 flex-col gap-3 px-5 py-3 rounded-lg border bg-card shadow-sm">
          <Link href="/conversations" className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground lg:hidden">
            <ArrowLeft className="size-4" aria-hidden />
            Conversations
          </Link>
          {/* Wraps: on narrow panes the actions drop under the name instead of squeezing it. */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-56 flex-1 items-center gap-3">
              <Avatar>
                <AvatarFallback className="bg-muted-foreground/15 text-xs font-medium text-foreground">{initials(name)}</AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-sm font-semibold">{name}</h1>
                <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
                  <Badge variant="outline" className="gap-1 font-normal">
                    <ChannelIcon aria-hidden />
                    {CHANNEL_LABELS[data.channel] ?? data.channel}
                  </Badge>
                  {data.demoLink && <Badge variant="secondary" className="font-normal">Demo link: {data.demoLink.label}</Badge>}
                  <ConversationStatusBadge status={data.status} />
                  {/* With no customer the employee is the name above, so the subline shows the title instead. */}
                  <span className="max-w-full truncate">{data.customer ? data.employee.name : data.title}</span>
                  {data.customer?.name && <span>· {data.customer.externalId}</span>}
                  {withPeople && <span>· {nameOf(data.assignedTo)}</span>}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {data.status === "RESOLVED" ? (
                <Button size="sm" variant="outline" onClick={() => act({ action: "reopen" })} disabled={busy !== undefined}>
                  <RotateCcw aria-hidden />
                  Reopen
                </Button>
              ) : (
                <>
                  {!(data.status === "HUMAN_ACTIVE" && mine) && (
                    <Button size="sm" onClick={() => act({ action: "take_over" })} disabled={busy !== undefined}>
                      <Hand aria-hidden />
                      Take over
                    </Button>
                  )}
                  <Select
                    value={data.assignedTo ?? UNASSIGNED}
                    onValueChange={(v) => act({ action: "assign", userId: v === UNASSIGNED ? null : v })}
                    disabled={busy !== undefined}
                  >
                    <SelectTrigger size="sm" aria-label="Assigned agent" className="w-fit max-w-44">
                      <UserRoundCheck aria-hidden />
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={UNASSIGNED}>{withPeople ? "Unassigned (queue)" : "Assign to…"}</SelectItem>
                      {data.assignedTo && !members.some((m) => m.id === data.assignedTo) && (
                        <SelectItem value={data.assignedTo}>{nameOf(data.assignedTo)}</SelectItem>
                      )}
                      {members.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.id === me ? `${m.name} (you)` : m.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {withPeople && (
                    <Button size="sm" variant="outline" onClick={() => act({ action: "return_to_ai" })} disabled={busy !== undefined}>
                      <Bot aria-hidden />
                      Return to AI
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => act({ action: "resolve" })} disabled={busy !== undefined}>
                    <CircleCheck aria-hidden />
                    Resolve
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* xl: thread and side column side by side, each scrolling; narrower: the column follows the thread and the pane scrolls. */}
        <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto xl:grid-cols-[minmax(0,1fr)_18rem] 2xl:grid-cols-[minmax(0,1fr)_21rem] xl:grid-rows-[minmax(0,1fr)] xl:overflow-hidden xl:-m-3 xl:p-3">
          <div className="flex h-[70vh] min-h-96 flex-col overflow-hidden xl:h-auto xl:min-h-0 rounded-lg border bg-card shadow-sm">
            <MessageScrollerProvider autoScroll>
              <MessageScroller className="min-h-0 flex-1">
                {/* Earlier pages are prepended; the viewport keeps what you were reading in place. */}
                <MessageScrollerViewport preserveScrollOnPrepend>
                  <MessageScrollerContent role="log" aria-label="Conversation" aria-busy={loadingOlder} className="gap-4 p-4">
                    {complete ? null : <LoadOnView onView={loadOlder} loading={loadingOlder} label="Loading earlier messages" />}
                    {timeline({ ...data, messages: thread?.id === data.id ? thread.messages : data.messages }, nameOf, complete).map((e) => (
                      // The customer's turn is the scroll anchor, so a new question settles near the top.
                      <MessageScrollerItem key={e.id} messageId={e.id} scrollAnchor={e.kind === "message" && e.role === "USER"}>
                        {e.kind === "event" ? (
                          <Checkpoint icon={e.icon}>
                            {e.text} · {timeAgo(e.at)}
                          </Checkpoint>
                        ) : (
                          // Inbox view: the customer on the left, our side (the AI and the team) on the right.
                          <Message align={e.role === "USER" ? "start" : "end"}>
                            <MessageContent className="gap-1.5">
                              <MessageHeader className="px-1 text-xs font-normal text-muted-foreground">
                                {who(e)} · {timeAgo(e.at)}
                              </MessageHeader>
                              <MessageTools tools={e.tools} executions={executions} />
                              <Bubble
                                align={e.role === "USER" ? "start" : "end"}
                                // As on the landing page: the customer in grey, the AI employee in the primary colour, a person on the team tinted.
                                variant={e.role === "USER" ? "muted" : e.role === "AGENT" ? "tinted" : "default"}
                              >
                                {e.role === "ASSISTANT" ? (
                                  <BubbleContent className={cn("flex items-start gap-2 rounded-2xl rounded-br-sm px-3.5", ON_PRIMARY)}>
                                    <LogoMark className="mt-1 size-3.5 shrink-0" />
                                    <div className="min-w-0">
                                      <Markdown>{e.content}</Markdown>
                                    </div>
                                  </BubbleContent>
                                ) : (
                                  <BubbleContent className={cn("rounded-2xl px-3.5 whitespace-pre-wrap", e.role === "USER" ? "rounded-bl-sm" : "rounded-br-sm")}>
                                    {e.content}
                                  </BubbleContent>
                                )}
                              </Bubble>
                              <MessageSources sources={e.sources} />
                            </MessageContent>
                          </Message>
                        )}
                      </MessageScrollerItem>
                    ))}
                  </MessageScrollerContent>
                </MessageScrollerViewport>
                {/* Hidden until scrolled up, but the skeleton would still draw it as a stray pill. */}
                {data !== SAMPLE && <MessageScrollerButton />}
              </MessageScroller>
            </MessageScrollerProvider>

            <div className="shrink-0 px-3 pb-3">
              {!data.canReply ? (
                <p className="text-sm text-muted-foreground">
                  {data.channel === "voice" && data.browserCall
                    ? "This was a browser call: it cannot be continued by text, and there is no number to call back. Take over a live call from the Calls page."
                    : data.channel === "voice"
                    ? "This was a phone call: it cannot be continued by text. Call the customer back."
                    : "There is no customer to write to in this conversation."}
                </p>
              ) : (
                <Composer
                  ref={composer}
                  path={path}
                  channel={data.channel}
                  status={data.status}
                  busy={busy}
                  latestSuggestion={data.suggestions[0]}
                  onSend={send}
                  onSuggest={suggest}
                />
              )}
            </div>
          </div>

          <Tabs value={panel} onValueChange={setPanel} className="gap-4 p-5 xl:min-h-0 rounded-lg border bg-card shadow-sm">
            {/* The customer, as the landing page's side panel shows them. */}
            <div className="flex items-center gap-3">
              <Avatar size="lg">
                <AvatarFallback className="bg-muted-foreground/15 text-xs font-medium text-foreground">{initials(name)}</AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{data.customer?.name ?? data.customer?.externalId ?? "No customer"}</p>
                <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                  <ChannelIcon className="size-3 shrink-0" aria-hidden />
                  {data.customer?.name ? data.customer.externalId : (CHANNEL_LABELS[data.channel] ?? data.channel)}
                </p>
              </div>
            </div>
            <TabsList className="w-full">
              <TabsTrigger value="copilot">Sidekick</TabsTrigger>
              <TabsTrigger value="insights">Insights</TabsTrigger>
              <TabsTrigger value="quality">Quality</TabsTrigger>
            </TabsList>
            <TabsContent value="copilot" className="xl:min-h-0 xl:overflow-y-auto">
              <Copilot
                suggestions={data.suggestions}
                busy={busy === "copilot"}
                onSuggest={suggest}
                onUse={(s) => composer.current?.fill(s.reply, s.id)}
              />
            </TabsContent>
            <TabsContent value="insights" className="xl:min-h-0 xl:overflow-y-auto">
              <ConversationInsightCard insight={data.insight} />
            </TabsContent>
            <TabsContent value="quality" className="xl:min-h-0 xl:overflow-y-auto">
              {/* Fetches by conversation id: only for the real conversation, never the sample. */}
              {data !== SAMPLE && <ConversationQuality workspaceId={workspace.id} conversationId={data.id} title={data.title} />}
            </TabsContent>
          </Tabs>
        </div>
      </div>
    );
  };

  // Skullet only draws the skeleton while the first load runs. The loaded conversation is rendered outside it: its
  // wrappers and fading layers around a live, scrolling thread kept the messages from scrolling.
  if (data) return view(data);
  return (
    // Fills the inbox pane, so the skeleton has the shape of the thread, reply bar and side column.
    <Skullet data={data} sample={SAMPLE} id="conversation-pane" label="Loading conversation" className="skullet-fill flex min-h-0 flex-1 flex-col">
      {view}
    </Skullet>
  );
});

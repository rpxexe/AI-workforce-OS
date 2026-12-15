import { BarChart3, Bot, Brain, CalendarCheck, Check, Headset, LayoutDashboard, MessagesSquare, Sparkles, Users } from "lucide-react";
import { LogoMark } from "@/components/logo";
import { CHANNELS } from "@/components/marketing/channel-list";
import { InTurn } from "@/components/marketing/in-turn";
import { Waveform } from "@/components/marketing/waveform";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const [VOICE, WHATSAPP, WEBCHAT, EMAIL] = CHANNELS as [(typeof CHANNELS)[number], (typeof CHANNELS)[number], (typeof CHANNELS)[number], (typeof CHANNELS)[number]];

const RAIL = [LayoutDashboard, MessagesSquare, Bot, Users, BarChart3];

// Illustrative inbox: invented people, no real data.
const INBOX: { name: string; channel: (typeof CHANNELS)[number]; preview: string; time: string; active?: boolean; live?: boolean; arrives?: boolean }[] = [
  { name: "Ana Ruiz", channel: WEBCHAT, preview: "Hi, are you open on Sunday?", time: "now", arrives: true },
  { name: "Priya Shah", channel: WHATSAPP, preview: "Can I move Tuesday's appointment…", time: "1m", active: true },
  { name: "Daniel Okafor", channel: VOICE, preview: "Live call", time: "02:14", live: true },
  { name: "Mei Tanaka", channel: WEBCHAT, preview: "Do you take insurance?", time: "1h" },
  { name: "Lucas Moreau", channel: EMAIL, preview: "Re: invoice for November", time: "3h" },
];

const initials = (name: string) =>
  name
    .split(" ")
    .map((p) => p[0])
    .join("");

/** Customer and AI bubbles, as in the dashboard's own conversation view. */
function Bubble({ from, children, order }: { from: "customer" | "employee"; children: React.ReactNode; order: number }) {
  return (
    <div
      data-msg
      data-order={order}
      className={cn(
        "flex max-w-[85%] items-start gap-2 rounded-2xl px-3.5 py-2 text-left text-sm",
        from === "customer" ? "self-start rounded-bl-sm bg-muted" : "self-end rounded-br-sm bg-primary text-primary-foreground",
      )}
    >
      {from === "employee" && <LogoMark className="mt-0.5 size-3.5 shrink-0" />}
      {children}
    </div>
  );
}

/** "The employee is typing": hidden unless animating (InTurn opens and closes it). */
function Typing({ order }: { order: number }) {
  return (
    <div data-msg data-typing data-order={order} className="invisible h-0 self-end overflow-hidden">
      <span className="flex items-center gap-1 rounded-2xl rounded-br-sm bg-muted px-3.5 py-3">
        {[0, 150, 300].map((d) => (
          <span key={d} className="size-1.5 rounded-full bg-muted-foreground motion-safe:animate-bounce" style={{ animationDelay: `${d}ms` }} />
        ))}
      </span>
    </div>
  );
}

/** The hero's app window: a mock of the dashboard (rail, inbox, conversation, customer memory), playing out. Decorative. */
export function AppFrame() {
  return (
    <div className="relative" aria-hidden>
      {/* Soft light behind the window. */}
      <div className="absolute inset-x-10 -top-10 bottom-10 -z-10 rounded-full bg-foreground/5 blur-3xl" />
      <div className="overflow-hidden rounded-2xl border bg-card text-left shadow-2xl">
        <div className="flex items-center gap-3 border-b px-4 py-3">
          <span className="flex gap-1.5">
            {[0, 1, 2].map((i) => (
              <span key={i} className="size-2.5 rounded-full bg-muted-foreground/30" />
            ))}
          </span>
          <span className="mx-auto rounded-full bg-muted px-3 py-0.5 font-mono text-xs text-muted-foreground">app.avoxbot.com/conversations</span>
        </div>
        <InTurn className="grid h-[32rem] sm:grid-cols-[3.25rem_15rem_1fr] lg:grid-cols-[3.25rem_15rem_1fr_14rem]">
          {/* Icon rail */}
          <div className="hidden flex-col items-center gap-2 border-r py-3 sm:flex">
            <LogoMark className="mb-2 size-5" />
            {RAIL.map((Icon, i) => (
              <span key={i} className={cn("flex size-8 items-center justify-center rounded-lg text-muted-foreground", i === 1 && "bg-muted text-foreground")}>
                <Icon className="size-4" />
              </span>
            ))}
          </div>

          {/* Inbox */}
          <div className="hidden flex-col border-r sm:flex">
            <div className="flex items-center justify-between px-3 py-3 text-sm">
              <span className="font-medium">Conversations</span>
              <Badge variant="secondary" className="text-xs">
                5 open
              </Badge>
            </div>
            <ul className="flex flex-col px-2">
              {INBOX.map((c) => (
                // The arriving row opens from zero height last in the sequence: a new conversation coming in.
                <li key={c.name} {...(c.arrives && { "data-msg": true, "data-grow": true, "data-order": 10 })} className="overflow-hidden">
                  <span className={cn("mb-0.5 flex gap-3 rounded-lg p-2.5", c.active && "bg-muted", c.arrives && "border border-dashed")}>
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted-foreground/15 text-xs font-medium">{initials(c.name)}</span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex items-center gap-1.5 text-sm font-medium">
                      <span className="truncate">{c.name}</span>
                      <c.channel.icon className="size-3 shrink-0 text-muted-foreground" />
                      {c.arrives && <span className="size-1.5 shrink-0 rounded-full bg-info" />}
                      <span className="ml-auto text-xs font-normal text-muted-foreground tabular-nums" {...(c.live && { "data-clock": 134 })}>
                        {c.time}
                      </span>
                    </span>
                    {c.live ? (
                      <span className="flex h-3.5 items-center gap-2 text-xs text-muted-foreground">
                        {c.preview} <Waveform dense className="h-3 gap-[2px] [&>span]:w-[3px]" />
                      </span>
                    ) : (
                      <span className="truncate text-xs text-muted-foreground">{c.preview}</span>
                    )}
                  </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {/* Conversation */}
          <div className="flex min-w-0 flex-col">
            <div className="flex items-center gap-2 border-b px-4 py-3 text-sm">
              <span className="font-medium">Priya Shah</span>
              <Badge variant="outline" className="gap-1 text-xs">
                <WHATSAPP.icon className="size-3" /> WhatsApp
              </Badge>
              <Badge variant="outline" className="ml-auto gap-1.5 text-xs">
                <span className="size-1.5 rounded-full bg-foreground" /> AI active
              </Badge>
            </div>
            <div className="flex flex-1 flex-col justify-end gap-2.5 overflow-hidden p-4">
              <Bubble from="customer" order={1}>
                Can I move Tuesday&apos;s appointment to Thursday?
              </Bubble>
              <Typing order={2} />
              {/* The tool call the employee made, as the dashboard's conversation view shows it. */}
              <div data-msg data-order={3} className="flex items-center gap-1.5 self-end rounded-full border px-2.5 py-1 text-xs text-muted-foreground">
                <CalendarCheck className="size-3.5" /> Calendar · reschedule
                <Check className="size-3.5 text-success" />
              </div>
              <Bubble from="employee" order={5}>
                Done. You&apos;re booked for Thursday at 9. I&apos;ve sent the confirmation by email too.
              </Bubble>
              <Bubble from="customer" order={6}>
                Also, I think I was charged twice last month.
              </Bubble>
              <div data-msg data-order={7} className="flex items-center justify-center gap-2 py-1 text-xs text-muted-foreground">
                <Headset className="size-3.5" /> Handed to Billing · Sidekick drafted a reply <Sparkles className="size-3.5" />
              </div>
            </div>
            <div className="m-3 mt-0 flex items-center gap-2 rounded-xl border px-3 py-2 text-sm text-muted-foreground">
              <Sparkles className="size-3.5 shrink-0" />
              <span data-msg data-write data-order={8} className="truncate">
                Sorry about that, Priya. I&apos;ve refunded the duplicate charge…
              </span>
              <span className="ml-auto shrink-0 rounded-md bg-primary px-2 py-0.5 text-xs text-primary-foreground">Send</span>
            </div>
          </div>

          {/* Customer memory */}
          <div className="hidden flex-col gap-4 border-l p-4 lg:flex">
            <div className="flex items-center gap-3">
              <span className="flex size-9 items-center justify-center rounded-full bg-muted-foreground/15 text-xs font-medium">PS</span>
              <span className="flex flex-col">
                <span className="text-sm font-medium">Priya Shah</span>
                <span className="text-xs text-muted-foreground">Customer since March</span>
              </span>
            </div>
            <div className="flex flex-col gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Brain className="size-3.5" /> Memory
              </span>
              <span className="rounded-lg bg-muted px-2.5 py-1.5 text-xs">Prefers morning appointments</span>
              <span className="rounded-lg bg-muted px-2.5 py-1.5 text-xs">Last visit: cleaning, October</span>
              <span data-msg data-order={4} className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs">
                <CalendarCheck className="size-3.5 shrink-0" /> Moved to Thursday 9:00
              </span>
            </div>
            <div className="mt-auto flex flex-col gap-1.5 text-xs text-muted-foreground">
              <span className="font-medium">Channels</span>
              <span className="flex gap-1.5">
                {[VOICE, WHATSAPP, EMAIL].map((c) => (
                  <span key={c.id} className="flex size-6 items-center justify-center rounded-md border">
                    <c.icon className="size-3" />
                  </span>
                ))}
              </span>
            </div>
          </div>
        </InTurn>
      </div>
    </div>
  );
}

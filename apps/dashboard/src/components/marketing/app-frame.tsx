import { Headset, Sparkles } from "lucide-react";
import { LogoMark } from "@/components/logo";
import { CHANNELS } from "@/components/marketing/channel-list";
import { InTurn } from "@/components/marketing/in-turn";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const WhatsAppIcon = CHANNELS[1]!.icon;

// Illustrative inbox: invented people, no real data.
const INBOX = [
  { name: "Priya Shah", channel: CHANNELS[1]!, preview: "Can I move Tuesday's appointment…", time: "2m", active: true },
  { name: "Daniel Okafor", channel: CHANNELS[0]!, preview: "Call · booked a cleaning for Tuesday", time: "14m" },
  { name: "Mei Tanaka", channel: CHANNELS[2]!, preview: "Do you take insurance?", time: "1h" },
  { name: "Lucas Moreau", channel: CHANNELS[3]!, preview: "Re: invoice for November", time: "3h" },
];

const THREAD: { from: "customer" | "employee" | "event"; text: string }[] = [
  { from: "customer", text: "Can I move Tuesday's appointment to Thursday?" },
  { from: "employee", text: "Done. You're booked for Thursday at 9. I've sent the confirmation by email too." },
  { from: "customer", text: "Also, I think I was charged twice last month." },
  { from: "event", text: "Handed to Billing · Copilot drafted a reply" },
];

/** The hero's app window: a mock conversations inbox. Decorative. */
export function AppFrame() {
  return (
    <div className="relative" aria-hidden>
      {/* Accent glow behind the window. */}
      <div className="absolute inset-x-10 -top-10 bottom-10 -z-10 rounded-full bg-foreground/5 blur-3xl" />
      <div className="overflow-hidden rounded-2xl border bg-card shadow-2xl">
        <div className="flex items-center gap-3 border-b px-4 py-3">
          <span className="flex gap-1.5">
            {[0, 1, 2].map((i) => (
              <span key={i} className="size-2.5 rounded-full bg-muted-foreground/30" />
            ))}
          </span>
          <span className="mx-auto rounded-full bg-muted px-3 py-0.5 font-mono text-xs text-muted-foreground">app.avoxbot.com/conversations</span>
        </div>
        <div className="grid min-h-80 sm:grid-cols-[17rem_1fr]">
          <ul className="hidden flex-col border-r p-2 sm:flex">
            {INBOX.map((c) => (
              <li key={c.name} className={cn("flex gap-3 rounded-lg p-2.5", c.active && "bg-muted")}>
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted-foreground/15 text-xs font-medium">
                  {c.name
                    .split(" ")
                    .map((p) => p[0])
                    .join("")}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
                  <span className="flex items-center gap-1.5 text-sm font-medium">
                    {c.name}
                    <c.channel.icon className="size-3 text-muted-foreground" />
                    <span className="ml-auto text-xs font-normal text-muted-foreground">{c.time}</span>
                  </span>
                  <span className="truncate text-xs text-muted-foreground">{c.preview}</span>
                </span>
              </li>
            ))}
          </ul>
          <div className="flex flex-col">
            <div className="flex items-center gap-2 border-b px-4 py-3 text-sm">
              <span className="font-medium">Priya Shah</span>
              <Badge variant="outline" className="gap-1 text-xs">
                <WhatsAppIcon className="size-3" /> WhatsApp
              </Badge>
              <Badge variant="outline" className="ml-auto gap-1.5 text-xs">
                <span className="size-1.5 rounded-full bg-foreground" /> AI active
              </Badge>
            </div>
            <InTurn className="flex flex-1 flex-col justify-end gap-2.5 p-4">
              {THREAD.map((m) =>
                m.from === "event" ? (
                  <div key={m.text} data-msg className="flex items-center justify-center gap-2 py-1 text-xs text-muted-foreground">
                    <Headset className="size-3.5" /> {m.text} <Sparkles className="size-3.5" />
                  </div>
                ) : (
                  <div
                    key={m.text}
                    data-msg
                    className={cn(
                      "flex max-w-[80%] items-start gap-2 rounded-2xl px-3.5 py-2 text-sm text-left",
                      m.from === "customer" ? "self-start rounded-bl-sm bg-muted" : "self-end rounded-br-sm bg-primary text-primary-foreground",
                    )}
                  >
                    {m.from === "employee" && <LogoMark className="mt-0.5 size-3.5 shrink-0" />}
                    {m.text}
                  </div>
                ),
              )}
            </InTurn>
          </div>
        </div>
      </div>
    </div>
  );
}

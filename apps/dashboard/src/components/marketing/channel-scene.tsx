import { Mail, MessageCircle, MessagesSquare, Phone } from "lucide-react";
import { Waveform } from "@/components/marketing/waveform";
import { cn } from "@/lib/utils";

// Entry for the pieces of a scene; remounting the scene (a new key) replays it. tw-animate-css, off under reduced motion.
const IN = "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-3 motion-safe:duration-700 fill-mode-both";
const delay = (i: number) => ({ animationDelay: `${120 + i * 90}ms` });
const BAR = "rounded-full bg-foreground/10";

/** A backdrop per channel, so each one looks like where it happens: a call, a chat app, a website, an inbox. Decorative. */
export function ChannelScene({ id, className }: { id: string; className?: string }) {
  return (
    <div aria-hidden className={cn("pointer-events-none overflow-hidden [mask-image:linear-gradient(to_bottom,black_45%,transparent)]", className)}>
      {id === "voice" && <VoiceScene />}
      {id === "whatsapp" && <ChatScene />}
      {id === "webchat" && <WebScene />}
      {id === "email" && <InboxScene />}
    </div>
  );
}

function VoiceScene() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 pb-[30%]">
      <span className={cn("flex size-16 items-center justify-center rounded-full border bg-background", IN)} style={delay(0)}>
        <Phone className="size-6" />
      </span>
      <span className={cn("text-sm text-muted-foreground tabular-nums", IN)} style={delay(1)}>
        Incoming call · +1 555 0142
      </span>
      <Waveform className="h-16 gap-[5px] opacity-60 [&>span]:w-[5px]" />
    </div>
  );
}

function ChatScene() {
  const rows = [
    ["self-start", "w-2/5"],
    ["self-end", "w-1/2"],
    ["self-start", "w-1/3"],
    ["self-end", "w-2/5"],
    ["self-start", "w-1/2"],
  ];
  return (
    <div className="flex h-full flex-col gap-3 p-6">
      <span className={cn("flex items-center gap-2 text-sm text-muted-foreground", IN)} style={delay(0)}>
        <MessageCircle className="size-4" /> WhatsApp · +1 555 0177
      </span>
      {rows.map(([side, width], i) => (
        <span key={i} className={cn("h-9 rounded-2xl", side, width, side === "self-end" ? "bg-foreground/15" : "bg-foreground/[0.07]", IN)} style={delay(i + 1)} />
      ))}
    </div>
  );
}

function WebScene() {
  return (
    <div className="h-full p-6">
      <div className={cn("relative flex h-full flex-col gap-4 rounded-2xl border bg-background/60 p-5", IN)} style={delay(0)}>
        <span className="flex gap-1.5">
          {[0, 1, 2].map((i) => (
            <span key={i} className="size-2 rounded-full bg-foreground/15" />
          ))}
        </span>
        <span className={cn("h-6 w-1/2", BAR)} />
        <span className={cn("h-3 w-3/4", BAR)} />
        <span className={cn("h-3 w-2/3", BAR)} />
        <span className="grid grid-cols-3 gap-3 pt-2">
          {[0, 1, 2].map((i) => (
            <span key={i} className="h-16 rounded-xl bg-foreground/[0.06]" />
          ))}
        </span>
        <span className={cn("absolute top-5 right-5 flex size-11 items-center justify-center rounded-full bg-primary text-primary-foreground", IN)} style={delay(3)}>
          <MessagesSquare className="size-5" />
        </span>
      </div>
    </div>
  );
}

function InboxScene() {
  return (
    <div className="flex h-full flex-col gap-2 p-6">
      <span className={cn("flex items-center gap-2 pb-1 text-sm text-muted-foreground", IN)} style={delay(0)}>
        <Mail className="size-4" /> support@ inbox
      </span>
      {[0.5, 0.66, 0.4, 0.58, 0.45].map((w, i) => (
        <span key={i} className={cn("flex items-center gap-3 rounded-xl border bg-background/60 px-4 py-3", IN)} style={delay(i + 1)}>
          <span className={cn("size-2 shrink-0 rounded-full", i === 0 ? "bg-info" : "bg-foreground/15")} />
          <span className={cn("h-2.5 w-20 shrink-0", BAR)} />
          <span className={cn("h-2.5", BAR)} style={{ width: `${w * 100}%` }} />
        </span>
      ))}
    </div>
  );
}

"use client";

import { Headphones } from "lucide-react";
import { useState } from "react";
import { CallPhone, PhoneControls } from "@/components/marketing/call-phone";
import { ALL, CASE_ICON, CHANNEL, GROUPS, type UseCase } from "@/components/marketing/use-case-data";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

/** The phone in a dialog, playing one case from the start. */
function ListenDialog({ useCase, onClose }: { useCase: UseCase | null; onClose: () => void }) {
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const Icon = useCase ? CASE_ICON[useCase.id]! : null;
  const ChannelIcon = useCase ? CHANNEL[useCase.channel].icon : null;
  return (
    <Dialog open={useCase !== null} onOpenChange={(open) => !open && onClose()}>
      {/* One compact column: the phone peeks up from a dotted stage, the details and controls sit under it. */}
      <DialogContent className="max-h-[calc(100svh-2rem)] max-w-[calc(100%-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-md">
        {useCase && Icon && ChannelIcon && (
          <>
            <div className="flex justify-center border-b bg-muted/40 bg-[radial-gradient(var(--border)_1px,transparent_1px)] [background-size:16px_16px] px-6 pt-8">
              <CallPhone
                key={useCase.id}
                useCase={useCase}
                playing={!paused}
                muted={muted}
                rate={rate}
                className="h-[20rem] max-w-[17rem] rounded-b-none border-b-0 pb-3 shadow-none"
              />
            </div>
            <div className="flex flex-col gap-4 p-6">
              <DialogHeader className="flex-row items-center gap-3 text-left">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Icon className="size-4" />
                </span>
                <DialogTitle className="text-lg">{useCase.title}</DialogTitle>
              </DialogHeader>
              <DialogDescription className="text-pretty">{useCase.text}</DialogDescription>
              <div className="flex flex-wrap gap-2">
                <Badge variant="outline" className="gap-1 rounded-full font-normal">
                  <ChannelIcon className="size-3" /> {useCase.channel === "voice" ? "Voice call" : CHANNEL[useCase.channel].status}
                </Badge>
                <Badge variant="secondary" className="rounded-full font-normal">
                  {useCase.industry}
                </Badge>
                <Badge variant="secondary" className="rounded-full font-normal">
                  {useCase.business}
                </Badge>
              </div>
              <div className="flex items-center justify-between gap-3 border-t pt-4">
                <span className="text-xs text-muted-foreground">{useCase.channel === "voice" ? "Turn the sound on to hear the call." : "Replaying the chat as it happened."}</span>
                <PhoneControls paused={paused} onPaused={setPaused} rate={rate} onRate={setRate} muted={muted} onMuted={setMuted} voice={useCase.channel === "voice"} />
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function UseCaseGrid() {
  const [filter, setFilter] = useState("all");
  const [listening, setListening] = useState<UseCase | null>(null);
  const cases = filter === "all" ? ALL : ALL.filter((c) => c.group === filter);

  return (
    <div className="flex flex-col gap-8">
      <ToggleGroup
        type="single"
        value={filter}
        onValueChange={(v) => v && setFilter(v)}
        variant="outline"
        className="flex-wrap justify-center *:rounded-full! *:border! gap-2"
        aria-label="Show use cases for"
      >
        {[{ id: "all", label: "All" }, ...GROUPS].map((g) => (
          <ToggleGroupItem key={g.id} value={g.id} className="px-4 data-[state=on]:bg-foreground data-[state=on]:text-background">
            {g.label}
            <span className="text-xs tabular-nums opacity-60">{g.id === "all" ? ALL.length : ALL.filter((c) => c.group === g.id).length}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      <ul key={filter} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cases.map((c, i) => {
          const Icon = CASE_ICON[c.id]!;
          const ChannelIcon = CHANNEL[c.channel].icon;
          return (
            <li
              key={c.id}
              id={c.id}
              className="group relative flex scroll-mt-28 flex-col rounded-lg border bg-card p-2 transition-[border-color,box-shadow] duration-300 hover:border-foreground/20 hover:shadow-md motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-3 motion-safe:duration-500 fill-mode-both"
              style={{ animationDelay: `${i * 40}ms` }}
            >
              {/* The preview: the case's icon, and on hover the opening of its conversation. */}
              <div aria-hidden className="relative flex h-48 items-center justify-center overflow-hidden rounded-md bg-muted/60 bg-[radial-gradient(var(--border)_1px,transparent_1px)] [background-size:14px_14px]">
                <span className="flex size-14 items-center justify-center rounded-xl border bg-card shadow-sm transition-transform duration-500 ease-out group-hover:-translate-y-14 group-hover:scale-75 motion-reduce:transition-none">
                  <Icon className="size-6" />
                </span>
                <span className="absolute inset-x-4 bottom-4 flex flex-col gap-1.5 opacity-0 transition-[opacity,translate] duration-500 ease-out translate-y-3 group-hover:translate-y-0 group-hover:opacity-100 motion-reduce:transition-none">
                  {c.lines.slice(0, 2).map((l) => (
                    <span
                      key={l.at}
                      className={cn(
                        "line-clamp-1 max-w-[85%] rounded-xl px-2.5 py-1 text-xs",
                        l.from === "employee" ? "self-start bg-card" : "self-end bg-primary text-primary-foreground",
                      )}
                    >
                      {l.text}
                    </span>
                  ))}
                </span>
                <Badge variant="outline" className="absolute top-3 left-3 gap-1 rounded-full bg-card font-normal">
                  <ChannelIcon className="size-3" /> {CHANNEL[c.channel].status === "Live call" ? "Voice" : CHANNEL[c.channel].status}
                </Badge>
                <Badge variant="secondary" className="absolute top-3 right-3 rounded-full font-normal">
                  {c.industry}
                </Badge>
              </div>
              <div className="flex flex-1 flex-col gap-1.5 px-3 pt-4 pb-3">
                <h2 className="font-semibold tracking-tight">{c.title}</h2>
                <p className="text-sm text-pretty text-muted-foreground">{c.text}</p>
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-auto -ml-2.5 self-start rounded-full after:absolute after:inset-0"
                  onClick={() => setListening(c)}
                >
                  <Headphones /> {c.channel === "voice" ? "Listen to the call" : "Watch the chat"}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      <ListenDialog useCase={listening} onClose={() => setListening(null)} />
    </div>
  );
}

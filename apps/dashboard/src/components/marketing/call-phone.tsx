"use client";

import { Pause, Play, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { clock, loadPeaks, seeded } from "@/components/marketing/audio-wave";
import { CHANNEL, type UseCase } from "@/components/marketing/use-case-data";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const audioSrc = (id: string) => `/audio/use-cases/${id}.mp3`;
export const RATES = [1, 1.5, 2];
const WAVE_BARS = 48;

/**
 * A phone that plays one conversation: each line shows as it is spoken (a voice case follows
 * public/audio/use-cases/<id>.mp3 when it exists; otherwise, and for chats, a clock keeps the same timing).
 * Remount it per case (key) so it starts at 0. `onProgress` gets 0..1 as the call goes.
 */
export function CallPhone({
  useCase,
  playing,
  muted,
  rate,
  onDone,
  onProgress,
  className,
}: {
  useCase: UseCase;
  playing: boolean;
  muted: boolean;
  rate: number;
  onDone?: () => void;
  onProgress?: (fraction: number) => void;
  className?: string;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const [hasAudio, setHasAudio] = useState(useCase.channel === "voice");
  const [duration, setDuration] = useState<number | null>(null);
  const [time, setTime] = useState(0);
  const [bars, setBars] = useState(() => seeded(useCase.id, WAVE_BARS));
  const length = duration ?? useCase.lines.at(-1)!.at + 4;
  const done = time >= length;
  const voice = useCase.channel === "voice";

  useEffect(() => {
    if (!voice) return;
    const abort = new AbortController();
    loadPeaks(audioSrc(useCase.id), abort.signal, WAVE_BARS)
      .then((p) => !abort.signal.aborted && setBars(p))
      .catch(() => {}); // no recording yet: keep the stand-in bars
    return () => abort.abort();
  }, [useCase.id, voice]);

  useEffect(() => {
    if (audio.current) audio.current.muted = muted;
  }, [muted]);

  // The clock: the recording's own position when there is one, otherwise a timer at the same rate.
  useEffect(() => {
    const a = audio.current;
    if (hasAudio && a) {
      a.playbackRate = rate;
      if (playing && !done) a.play().catch(() => setHasAudio(false));
      else a.pause();
    }
    if (!playing || done) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setTime((t) => (hasAudio && a ? a.currentTime : t + dt * rate));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, rate, hasAudio, done]);

  useEffect(() => {
    onProgress?.(Math.min(1, time / length));
    // Keep the newest line in view.
    feed.current?.scrollTo({ top: feed.current.scrollHeight, behavior: "smooth" });
  }, [time, length, onProgress]);

  useEffect(() => {
    if (!done || !playing || !onDone) return;
    const t = setTimeout(onDone, 1800);
    return () => clearTimeout(t);
  }, [done, playing, onDone]);

  const shown = useCase.lines.flatMap((l, i) => {
    if (l.at > time) return [];
    // The employee's words appear as they are spoken; the customer's line arrives whole.
    const end = useCase.lines[i + 1]?.at ?? length;
    const words = l.text.split(" ");
    const frac = l.from === "employee" ? Math.min(1, (time - l.at) / Math.max(0.5, (end - l.at) * 0.85)) : 1;
    return [{ ...l, i, text: words.slice(0, Math.max(1, Math.ceil(frac * words.length))).join(" ") }];
  });
  const upcoming = useCase.lines.find((l) => l.at > time);
  // In a chat the employee "types" for a moment before its reply lands.
  const typing = !voice && upcoming?.from === "employee" && upcoming.at - time < 1.4;
  const Icon = CHANNEL[useCase.channel].icon;

  return (
    <div className={cn("flex h-[34rem] w-full max-w-[20rem] flex-col gap-3 rounded-[2.5rem] border-[6px] border-foreground/10 bg-card p-4 shadow-2xl", className)}>
      {voice && hasAudio && (
        <audio
          ref={audio}
          src={audioSrc(useCase.id)}
          preload="auto"
          muted
          onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && setDuration(e.currentTarget.duration)}
          onError={() => setHasAudio(false)}
        />
      )}
      <span aria-hidden className="mx-auto h-5 w-20 shrink-0 rounded-full bg-muted" />
      <div className="flex items-center gap-3 border-b px-1 pb-3">
        <Avatar className="size-9">
          <AvatarFallback className="bg-primary/10 font-medium text-primary">{useCase.business[0]}</AvatarFallback>
        </Avatar>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-semibold">{useCase.business}</span>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className={cn("size-1.5 rounded-full", done ? "bg-muted-foreground/40" : "bg-success", playing && !done && "motion-safe:animate-pulse")} />
            {done ? (voice ? "Call ended" : "Resolved") : CHANNEL[useCase.channel].status}
            {voice && <span className="tabular-nums">{clock(Math.min(time, length))}</span>}
          </span>
        </span>
        <Icon className="size-4 text-muted-foreground" />
      </div>

      <div ref={feed} aria-live="polite" className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain [mask-image:linear-gradient(to_bottom,transparent,black_1rem)] pt-1 [scrollbar-width:none]">
        <span className="self-center rounded-full bg-muted px-2.5 py-0.5 text-[11px] text-muted-foreground">{voice ? "Call started" : "Today"}</span>
        {shown.map((l) => (
          <p
            key={l.i}
            className={cn(
              "max-w-[85%] shrink-0 rounded-2xl px-3.5 py-2 text-sm text-pretty motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-300",
              l.from === "employee" ? "self-start rounded-bl-md bg-muted" : "self-end rounded-br-md bg-primary text-primary-foreground",
            )}
          >
            {l.text}
          </p>
        ))}
        {typing && (
          <span aria-hidden className="flex shrink-0 gap-1 self-start rounded-2xl rounded-bl-md bg-muted px-3.5 py-3">
            {[0, 150, 300].map((d) => (
              <span key={d} className="size-1.5 rounded-full bg-muted-foreground/60 motion-safe:animate-bounce" style={{ animationDelay: `${d}ms` }} />
            ))}
          </span>
        )}
      </div>

      {voice ? (
        <div aria-hidden className="flex h-10 shrink-0 items-center gap-[2px] rounded-full bg-muted px-4">
          {bars.map((h, i) => (
            <span
              key={i}
              className={cn("flex-1 rounded-full transition-colors duration-200", i / bars.length < time / length ? "bg-primary" : "bg-muted-foreground/30")}
              style={{ height: `${h * 60}%` }}
            />
          ))}
        </div>
      ) : (
        <div aria-hidden className="flex h-10 shrink-0 items-center rounded-full bg-muted px-4 text-sm text-muted-foreground">
          Message
        </div>
      )}
    </div>
  );
}

/** Play/pause, speed and sound, in a row under the phone. */
export function PhoneControls({
  paused,
  onPaused,
  rate,
  onRate,
  muted,
  onMuted,
  voice,
}: {
  paused: boolean;
  onPaused: (paused: boolean) => void;
  rate: number;
  onRate: (rate: number) => void;
  muted: boolean;
  onMuted: (muted: boolean) => void;
  voice: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      <Button variant="outline" size="icon" className="rounded-full bg-card" aria-label={paused ? "Play" : "Pause"} onClick={() => onPaused(!paused)}>
        {paused ? <Play className="fill-current" /> : <Pause className="fill-current" />}
      </Button>
      <Button
        variant="outline"
        size="icon"
        className="rounded-full bg-card text-xs tabular-nums"
        aria-label={`Speed ${rate}x`}
        onClick={() => onRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length]!)}
      >
        {rate}x
      </Button>
      <Button
        variant="outline"
        size="icon"
        className="rounded-full bg-card"
        aria-label={muted ? "Turn sound on" : "Turn sound off"}
        aria-pressed={!muted}
        disabled={!voice}
        onClick={() => onMuted(!muted)}
      >
        {muted ? <VolumeX /> : <Volume2 />}
      </Button>
    </div>
  );
}

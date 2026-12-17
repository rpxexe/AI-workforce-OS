"use client";

import { useAuth } from "@/lib/auth-client";
import { useEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { API_URL } from "@/lib/api";
import { cn } from "@/lib/utils";
import { peaksOf } from "./waveform";

const BARS = 160;

/** A moment marked on the waveform (barge-ins, tools, transfers). */
export type WaveMarker = { offsetMs: number; label: string };

/**
 * A call's recording, ready to play. The API needs the session token, which an audio element cannot send, so the file is
 * fetched with it and played from memory; the memory is released when the call is closed.
 */
export function Recording({
  path,
  channels,
  audioRef,
  markers = [],
  onTime,
}: {
  path: string;
  /** A two-channel bridge recording: [left, right] labels, to listen to one person. */
  channels?: [string, string];
  /** The audio element, for a parent that seeks (transcript lines, the timeline). */
  audioRef?: RefObject<HTMLAudioElement | null>;
  markers?: WaveMarker[];
  /** The playing position in ms, as it plays. */
  onTime?: (ms: number) => void;
}) {
  const { getToken } = useAuth();
  const [src, setSrc] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [progress, setProgress] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const own = useRef<HTMLAudioElement>(null);
  const audio = audioRef ?? own;
  const gains = useRef<GainNode[] | null>(null);
  const [side, setSide] = useState<"both" | "left" | "right">("both");
  /** Routes the element through Web Audio once: each channel to both ears, with its own volume. */
  const listen = (next: "both" | "left" | "right") => {
    setSide(next);
    if (!audio.current) return;
    if (!gains.current) {
      const context = new AudioContext();
      const source = context.createMediaElementSource(audio.current);
      const splitter = context.createChannelSplitter(2);
      const merger = context.createChannelMerger(2);
      source.connect(splitter);
      gains.current = [0, 1].map((c) => {
        const gain = context.createGain();
        splitter.connect(gain, c);
        gain.connect(merger, 0, 0);
        gain.connect(merger, 0, 1);
        return gain;
      });
      merger.connect(context.destination);
    }
    gains.current[0]!.gain.value = next === "right" ? 0 : 1;
    gains.current[1]!.gain.value = next === "left" ? 0 : 1;
  };
  useEffect(() => {
    let url: string | undefined;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`${API_URL}${path}`, { headers: { authorization: `Bearer ${await getToken()}` } });
        if (!res.ok) throw new Error(String(res.status));
        const blob = await res.blob();
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setSrc(url);
        // The waveform is a bonus: a browser that cannot decode the file still plays it.
        new OfflineAudioContext(1, 1, 8000)
          .decodeAudioData(await blob.arrayBuffer())
          .then((buffer) => !cancelled && setPeaks(peaksOf(Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)), BARS)))
          .catch(() => {});
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, getToken]);

  if (failed) return <p className="text-sm text-destructive">The recording could not be loaded. Close the call and open it again.</p>;
  if (!src)
    return (
      <span className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner /> Loading the recording…
      </span>
    );
  const seek = (e: MouseEvent<SVGSVGElement>) => {
    const el = audio.current;
    if (!el || !Number.isFinite(el.duration)) return;
    const box = e.currentTarget.getBoundingClientRect();
    el.currentTime = ((e.clientX - box.left) / box.width) * el.duration;
  };
  const onTimeUpdate = () => {
    const el = audio.current;
    if (!el) return;
    setProgress(Number.isFinite(el.duration) && el.duration > 0 ? el.currentTime / el.duration : 0);
    onTime?.(el.currentTime * 1000);
  };
  const player = <audio ref={audio} controls src={src} onTimeUpdate={onTimeUpdate}
      onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && setDurationMs(e.currentTarget.duration * 1000)}
      className="h-9 w-full" aria-label="Call recording" />;
  // Seeking with the keyboard is the audio element's own; the waveform is a mouse shortcut, hidden from screen readers.
  const wave = peaks && peaks.length > 0 && (
    <svg viewBox={`0 0 ${peaks.length} 40`} preserveAspectRatio="none" className="h-12 w-full cursor-pointer" onClick={seek} aria-hidden>
      {peaks.map((p, i) => (
        <rect key={i} x={i + 0.15} width={0.7} y={20 - Math.max(0.5, p * 19)} height={Math.max(1, p * 38)} className={cn(i / peaks.length < progress ? "fill-primary" : "fill-muted-foreground/40")} />
      ))}
      {durationMs > 0 &&
        markers.map((m, i) => (
          <rect key={`m${i}`} x={(m.offsetMs / durationMs) * peaks.length - 0.2} width={0.4} y={0} height={40} className="fill-warning">
            <title>{m.label}</title>
          </rect>
        ))}
    </svg>
  );
  if (!channels)
    return (
      <div className="flex w-full flex-col gap-1">
        {wave}
        {player}
      </div>
    );
  return (
    <div className="flex w-full flex-col gap-2">
      {wave}
      {player}
      <ToggleGroup type="single" variant="outline" size="sm" value={side} onValueChange={(v) => v && listen(v as typeof side)} aria-label="Listen to">
        <ToggleGroupItem value="both">Both</ToggleGroupItem>
        <ToggleGroupItem value="left">{channels[0]}</ToggleGroupItem>
        <ToggleGroupItem value="right">{channels[1]}</ToggleGroupItem>
      </ToggleGroup>
    </div>
  );
}

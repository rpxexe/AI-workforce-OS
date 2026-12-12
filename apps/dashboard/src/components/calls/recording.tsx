"use client";

import { useAuth } from "@clerk/nextjs";
import { useEffect, useRef, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { API_URL } from "@/lib/api";

/**
 * A call's recording, ready to play. The API needs the session token, which an audio element cannot send, so the file is
 * fetched with it and played from memory; the memory is released when the call is closed.
 */
export function Recording({ path, channels }: { path: string; /** A two-channel bridge recording: [left, right] labels, to listen to one person. */ channels?: [string, string] }) {
  const { getToken } = useAuth();
  const [src, setSrc] = useState<string>();
  const [failed, setFailed] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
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
  const player = <audio ref={audio} controls src={src} className="h-9 w-full max-w-md" aria-label="Call recording" />;
  if (!channels) return player;
  return (
    <div className="flex w-full flex-col gap-2">
      {player}
      <ToggleGroup type="single" variant="outline" size="sm" value={side} onValueChange={(v) => v && listen(v as typeof side)} aria-label="Listen to">
        <ToggleGroupItem value="both">Both</ToggleGroupItem>
        <ToggleGroupItem value="left">{channels[0]}</ToggleGroupItem>
        <ToggleGroupItem value="right">{channels[1]}</ToggleGroupItem>
      </ToggleGroup>
    </div>
  );
}

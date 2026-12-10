"use client";

import { MicOff, Phone, PhoneOff } from "lucide-react";
import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { API_URL, useApi } from "@/lib/api";

type Line = { speaker: "CUSTOMER" | "EMPLOYEE"; text: string };
type VoiceCall = { hangUp: () => void; mute: (on: boolean) => void };
type CallState = "idle" | "connecting" | "live";
declare global {
  interface Window {
    /** voice-client.js, served by the API. */
    WorkforceVoice?: {
      microphone: () => Promise<MediaStream>;
      start: (o: {
        stream: MediaStream;
        streamUrl: string;
        callId: string;
        token: string;
        onState: (state: "connecting" | "live" | "ended") => void;
        onLine: (line: Line) => void;
      }) => Promise<VoiceCall>;
      /** Listens to a live call and takes it over (calls/live-monitor.tsx). */
      monitor: (o: {
        url: string;
        onLine: (line: { speaker: "CUSTOMER" | "EMPLOYEE" | "AGENT"; text: string }) => void;
        onState: (state: "connecting" | "live" | "ai" | "supervisor" | "taken" | "transfer_unavailable" | "ended", info: { mine: boolean; mode?: "browser" | "phone" }) => void;
        onLevel?: (level: number) => void;
      }) => Promise<{ takeOver: (mode: "browser" | "phone", to?: string) => Promise<void>; handBack: () => void; stop: () => void }>;
    };
  }
}

/** Talk to the employee from this browser: the draft (latest saved version) or the published one. */
export function TestCall({ workspaceId, employeeId, disabled }: { workspaceId: string; employeeId: string; disabled?: boolean }) {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [version, setVersion] = useState<"draft" | "published">("draft");
  const [state, setState] = useState<CallState>("idle");
  const [muted, setMuted] = useState(false);
  const [denied, setDenied] = useState(false);
  const [ready, setReady] = useState(typeof window !== "undefined" && !!window.WorkforceVoice);
  const [lines, setLines] = useState<Line[]>([]);
  const call = useRef<VoiceCall | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [lines]);
  // Closing the page or the dialog ends the call.
  useEffect(() => () => call.current?.hangUp(), []);

  const start = async () => {
    const voice = window.WorkforceVoice;
    if (!voice) return;
    setDenied(false);
    setLines([]);
    setMuted(false);
    setState("connecting");
    let stream: MediaStream | undefined;
    try {
      // The microphone first: a refused one must not leave a call ringing on the server.
      stream = await voice.microphone();
      const { callId, streamUrl, token } = await api<{ callId: string; streamUrl: string; token: string }>(
        `/workspaces/${workspaceId}/employees/${employeeId}/test-call`,
        { method: "POST", body: { version } },
      );
      call.current = await voice.start({
        stream,
        streamUrl,
        callId,
        token,
        onState: (s) => {
          if (s === "ended") {
            call.current = null;
            setState("idle");
          } else setState(s);
        },
        onLine: (line) => setLines((all) => [...all, line]),
      });
    } catch (err) {
      stream?.getTracks().forEach((t) => t.stop());
      setState("idle");
      if (err instanceof Error && err.name === "NotAllowedError") setDenied(true);
      // Other failures: the toast in useApi shows why.
    }
  };
  const hangUp = () => call.current?.hangUp();
  const toggleMute = () => {
    call.current?.mute(!muted);
    setMuted(!muted);
  };

  return (
    <>
      <Script src={`${API_URL}/voice-client.js`} strategy="afterInteractive" onReady={() => setReady(true)} onError={() => setReady(false)} />
      <Button variant="outline" disabled={disabled} onClick={() => setOpen(true)}>
        <Phone aria-hidden />
        Test call
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) hangUp();
          setOpen(next);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Test call</DialogTitle>
            <DialogDescription>Talk to this employee from your browser. It counts toward your voice minutes.</DialogDescription>
          </DialogHeader>
          <ToggleGroup
            type="single"
            variant="outline"
            value={version}
            disabled={state !== "idle"}
            onValueChange={(v) => v && setVersion(v as "draft" | "published")}
            aria-label="Version to call"
          >
            <ToggleGroupItem value="draft">Draft</ToggleGroupItem>
            <ToggleGroupItem value="published">Published</ToggleGroupItem>
          </ToggleGroup>
          {denied && (
            <Alert variant="destructive">
              <MicOff aria-hidden />
              <AlertDescription>Allow microphone access to test a call</AlertDescription>
            </Alert>
          )}
          <div className="flex h-48 flex-col gap-2 overflow-y-auto rounded-md border p-3 text-sm" role="log" aria-live="polite">
            {lines.length === 0 && <p className="text-muted-foreground">{state === "idle" ? "The conversation shows here." : "Connecting..."}</p>}
            {lines.map((line, i) => (
              <p key={i} className={line.speaker === "CUSTOMER" ? "self-end rounded-lg bg-muted px-3 py-1.5" : "self-start"}>
                {line.text}
              </p>
            ))}
            <div ref={end} />
          </div>
          <DialogFooter>
            {state === "live" && (
              <Button variant="outline" onClick={toggleMute} aria-pressed={muted}>
                <MicOff aria-hidden />
                {muted ? "Unmute" : "Mute"}
              </Button>
            )}
            {state === "idle" ? (
              <Button onClick={() => void start()} disabled={!ready}>
                <Phone aria-hidden />
                Start call
              </Button>
            ) : (
              <Button variant="destructive" onClick={hangUp} disabled={state === "connecting"}>
                <PhoneOff aria-hidden />
                Hang up
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

"use client";

import { ChevronDown, Headphones, MicOff, PhoneForwarded, PhoneOff, UserRound } from "lucide-react";
import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { API_URL, useApi } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useIsAdmin } from "@/lib/workspace";

type Line = { speaker: "CUSTOMER" | "EMPLOYEE" | "AGENT"; text: string };
type Monitor = Awaited<ReturnType<NonNullable<Window["WorkforceVoice"]>["monitor"]>>;
type Status = "idle" | "connecting" | "listening";
/** The last number "Ring my phone" used, offered again next time. */
const PHONE_KEY = "takeover-phone";
const E164 = /^\+[1-9]\d{6,14}$/;

/** A call in progress: listen to both sides, read the transcript as it happens, take the call over, hand it back. */
export function LiveMonitor({ workspaceId, callId, onEnded }: { workspaceId: string; callId: string; onEnded?: () => void }) {
  const api = useApi();
  // Ringing a phone transfers the call at the organization's cost: admins only (the API refuses members too).
  const isAdmin = useIsAdmin();
  const [ready, setReady] = useState(typeof window !== "undefined" && !!window.WorkforceVoice);
  const [status, setStatus] = useState<Status>("idle");
  const [control, setControl] = useState<"browser" | "phone" | "other" | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [level, setLevel] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const monitor = useRef<Monitor | null>(null);
  const end = useRef<HTMLLIElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [lines]);
  const mounted = useRef(true);
  // Leaving the call view stops listening (and hands a taken call back).
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      monitor.current?.stop();
    };
  }, []);

  const listen = async () => {
    const voice = window.WorkforceVoice;
    if (!voice) return;
    setNotice(null);
    setLines([]);
    setStatus("connecting");
    try {
      const { url } = await api<{ url: string }>(`/workspaces/${workspaceId}/calls/${callId}/monitor`, { method: "POST" });
      const m = await voice.monitor({
        url,
        onLine: (line) => setLines((all) => [...all, line]),
        onLevel: setLevel,
        onState: (s, { mine, mode }) => {
          if (s === "live") setStatus("listening");
          else if (s === "ai") setControl(null);
          // Every watcher hears that a person took over; only the one it is about holds the call.
          else if (s === "supervisor") setControl(mine && mode ? mode : "other");
          else if (s === "taken") {
            setControl("other");
            setNotice("Someone else already has this call.");
          } else if (s === "transfer_unavailable") {
            setControl(null);
            setNotice("This call cannot be transferred to a phone. Take it over in the browser instead.");
          } else if (s === "ended") {
            monitor.current = null;
            setStatus("idle");
            setControl(null);
            onEnded?.();
          }
        },
      });
      // The view closed while connecting: nobody is listening any more.
      if (mounted.current) monitor.current = m;
      else m.stop();
    } catch {
      // The toast in useApi shows why.
      setStatus("idle");
    }
  };
  const stop = () => monitor.current?.stop();

  const takeOverHere = async () => {
    setNotice(null);
    try {
      await monitor.current?.takeOver("browser");
    } catch (err) {
      setNotice(err instanceof Error && err.name === "NotAllowedError" ? "Allow microphone access to take over the call." : "The microphone could not start.");
    }
  };
  const openPhone = () => {
    setPhone(localStorage.getItem(PHONE_KEY) ?? "");
    setPhoneOpen(true);
  };
  const ringPhone = () => {
    const to = phone.trim();
    localStorage.setItem(PHONE_KEY, to);
    setNotice(null);
    setPhoneOpen(false);
    void monitor.current?.takeOver("phone", to);
  };
  const handBack = () => {
    monitor.current?.handBack();
    setControl(null);
  };

  const badge =
    status !== "listening"
      ? { label: status === "connecting" ? "Connecting" : "Not listening", variant: "outline" as const }
      : control === "browser"
        ? { label: "You have the call", variant: "default" as const }
        : control === "phone"
          ? { label: "Ringing your phone", variant: "secondary" as const }
          : control === "other"
            ? { label: "A person has the call", variant: "secondary" as const }
            : { label: "AI is talking", variant: "secondary" as const };

  return (
    <Card size="sm" role="region" aria-label="Live call">
      <CardContent className="flex flex-col gap-3">
        <Script src={`${API_URL}/voice-client.js`} strategy="afterInteractive" onReady={() => setReady(true)} onError={() => setReady(false)} />
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={badge.variant}>{badge.label}</Badge>
          <div className="ml-auto flex flex-wrap gap-2">
            {status === "idle" ? (
              <Button size="sm" onClick={() => void listen()} disabled={!ready}>
                <Headphones aria-hidden /> Listen
              </Button>
            ) : (
              <>
                {control === "browser" ? (
                  <Button size="sm" onClick={handBack}>
                    <UserRound aria-hidden /> Hand back to AI
                  </Button>
                ) : (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="sm" disabled={status !== "listening" || control !== null}>
                        Take over <ChevronDown aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => void takeOverHere()}>
                        <Headphones aria-hidden /> In browser
                      </DropdownMenuItem>
                      {isAdmin && (
                        <DropdownMenuItem onSelect={openPhone}>
                          <PhoneForwarded aria-hidden /> Ring my phone
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                <Button size="sm" variant="outline" onClick={stop}>
                  <PhoneOff aria-hidden /> Stop listening
                </Button>
              </>
            )}
          </div>
        </div>

        {control === "browser" && <Progress value={Math.round(level * 100)} aria-label="Microphone level" />}

        {notice && (
          <Alert variant="destructive">
            <MicOff aria-hidden />
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        )}

        {status !== "idle" && (
          <ScrollArea className="h-48 rounded-md border">
            <ol className="flex flex-col gap-2 p-3 text-sm" role="log" aria-live="polite">
              {lines.length === 0 && <li className="text-muted-foreground">The conversation shows here as it happens.</li>}
              {lines.map((line, i) => {
                const caller = line.speaker === "CUSTOMER";
                return (
                  <li key={i} className={cn("max-w-[85%] rounded-lg px-3 py-1.5", caller ? "self-start bg-muted" : "self-end bg-primary/10")}>
                    {line.speaker === "AGENT" && <span className="mr-1 text-xs text-muted-foreground">Agent:</span>}
                    {line.text}
                  </li>
                );
              })}
              <li ref={end} aria-hidden />
            </ol>
          </ScrollArea>
        )}

        <Dialog open={phoneOpen} onOpenChange={setPhoneOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Ring my phone</DialogTitle>
              <DialogDescription>The call is transferred to this number. The AI leaves the call.</DialogDescription>
            </DialogHeader>
            <Field>
              <FieldLabel htmlFor="takeover-phone">Your phone number</FieldLabel>
              <Input id="takeover-phone" type="tel" placeholder="+15551234567" value={phone} onChange={(e) => setPhone(e.target.value)} />
              <FieldDescription>In international format, starting with +.</FieldDescription>
            </Field>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPhoneOpen(false)}>
                Cancel
              </Button>
              <Button onClick={ringPhone} disabled={!E164.test(phone.trim())}>
                <PhoneForwarded aria-hidden /> Ring
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}

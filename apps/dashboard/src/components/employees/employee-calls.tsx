"use client";

import { PROVIDER_CATALOG, VOICEMAIL_ACTIONS, type CallSettings } from "@workforce/shared";
import { X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";

// "keyterms_live": honoured on calls only, not when transcribing recorded voice notes.
const KEYTERM_PROVIDERS = PROVIDER_CATALOG.filter((p) => p.type === "stt")
  .flatMap((p) => (p.capabilities.includes("keyterms") ? [p.name] : p.capabilities.includes("keyterms_live") ? [`${p.name} (calls only)`] : []))
  .join(", ");

const VOICEMAIL_LABELS: Record<CallSettings["voicemail"]["action"], string> = {
  continue: "Keep talking (no detection)",
  hang_up: "Hang up",
  leave_message: "Leave a message",
};
// "custom" needs an uploaded loop (arrives with the upload control), so it is not offered yet.
const AMBIENT_LABELS: Record<Exclude<CallSettings["ambient"], "custom">, string> = { none: "None", room: "Room", office: "Office" };

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? <p className="text-sm text-destructive">{error}</p> : hint && <p className="text-sm text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** "Call behaviour": silence timers, call length, voicemail, custom words and background sound. */
export function EmployeeCalls({ value, onChange, issues = {} }: { value: CallSettings; onChange: (next: CallSettings) => void; issues?: Record<string, string> }) {
  const [term, setTerm] = useState("");
  const set = (patch: Partial<CallSettings>) => onChange({ ...value, ...patch });
  const num = (key: "silencePromptSec" | "silenceHangUpSec" | "maxCallMinutes") => (e: { target: { value: string } }) => set({ [key]: Number(e.target.value) || 0 });
  const addTerm = () => {
    const t = term.trim();
    if (t && !value.keyterms.includes(t)) set({ keyterms: [...value.keyterms, t] });
    setTerm("");
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Call behaviour</CardTitle>
        <CardDescription>How this employee handles silence, voicemail and sound on phone calls.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field id="silencePromptSec" label="Ask if still there after (seconds)" error={issues["calls.silencePromptSec"]}>
            <Input id="silencePromptSec" type="number" min={5} max={120} value={value.silencePromptSec} onChange={num("silencePromptSec")} />
          </Field>
          <Field id="silenceHangUpSec" label="Hang up after that (seconds)" hint="Counted from the prompt." error={issues["calls.silenceHangUpSec"]}>
            <Input id="silenceHangUpSec" type="number" min={5} max={300} value={value.silenceHangUpSec} onChange={num("silenceHangUpSec")} />
          </Field>
          <Field id="maxCallMinutes" label="Max call length (minutes)" error={issues["calls.maxCallMinutes"]}>
            <Input id="maxCallMinutes" type="number" min={1} max={120} value={value.maxCallMinutes} onChange={num("maxCallMinutes")} />
          </Field>
        </div>

        <Field
          id="voicemailAction"
          label="When voicemail answers"
          hint="Detection is charged per call by the phone provider. Not available on Exotel, OmniDimension or browser calls."
        >
          <Select value={value.voicemail.action} onValueChange={(action) => set({ voicemail: { ...value.voicemail, action: action as CallSettings["voicemail"]["action"] } })}>
            <SelectTrigger id="voicemailAction" className="w-full sm:w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {VOICEMAIL_ACTIONS.map((a) => (
                <SelectItem key={a} value={a}>
                  {VOICEMAIL_LABELS[a]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {value.voicemail.action === "leave_message" && (
          <Field id="voicemailMessage" label="Message to leave" hint="{name} is replaced with the employee's name." error={issues["calls.voicemail.message"]}>
            <Textarea
              id="voicemailMessage"
              rows={3}
              maxLength={500}
              value={value.voicemail.message}
              onChange={(e) => set({ voicemail: { ...value.voicemail, message: e.target.value } })}
              aria-invalid={issues["calls.voicemail.message"] ? true : undefined}
            />
          </Field>
        )}

        <Field id="keyterm" label="Custom words" hint={`Names and terms speech recognition should listen for (up to 50). Used by: ${KEYTERM_PROVIDERS}.`}>
          <div className="flex gap-2">
            <Input
              id="keyterm"
              value={term}
              maxLength={50}
              onChange={(e) => setTerm(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addTerm();
                }
              }}
            />
            <Button type="button" variant="outline" onClick={addTerm} disabled={!term.trim() || value.keyterms.length >= 50}>
              Add
            </Button>
          </div>
          {value.keyterms.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {value.keyterms.map((t) => (
                <Badge key={t} variant="secondary" className="gap-1">
                  {t}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-4"
                    aria-label={`Remove ${t}`}
                    onClick={() => set({ keyterms: value.keyterms.filter((k) => k !== t) })}
                  >
                    <X aria-hidden />
                  </Button>
                </Badge>
              ))}
            </div>
          )}
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="ambient" label="Background sound">
            <Select value={value.ambient} onValueChange={(ambient) => set({ ambient: ambient as CallSettings["ambient"] })}>
              <SelectTrigger id="ambient" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(AMBIENT_LABELS) as (keyof typeof AMBIENT_LABELS)[]).map((a) => (
                  <SelectItem key={a} value={a}>
                    {AMBIENT_LABELS[a]}
                  </SelectItem>
                ))}
                {value.ambient === "custom" && <SelectItem value="custom">Custom</SelectItem>}
              </SelectContent>
            </Select>
          </Field>
          <Field id="ambientVolume" label={`Volume (${value.ambientVolume}%)`}>
            <Slider id="ambientVolume" min={0} max={100} step={1} value={[value.ambientVolume]} disabled={value.ambient === "none"} onValueChange={([v]) => set({ ambientVolume: v ?? 0 })} />
          </Field>
        </div>
      </CardContent>
    </Card>
  );
}

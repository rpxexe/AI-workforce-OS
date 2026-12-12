"use client";

import { DEFAULT_MAX_CALL_MIN, PROVIDER_CATALOG, VOICEMAIL_ACTIONS, type AmbientAudio, type CallSettings } from "@workforce/shared";
import { Trash2, Upload, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import { useApi, useApiQuery } from "@/lib/api";

// "keyterms_live": honoured on calls only, not when transcribing recorded voice notes.
const KEYTERM_PROVIDERS = PROVIDER_CATALOG.filter((p) => p.type === "stt")
  .flatMap((p) => (p.capabilities.includes("keyterms") ? [p.name] : p.capabilities.includes("keyterms_live") ? [`${p.name} (calls only)`] : []))
  .join(", ");

const VOICEMAIL_LABELS: Record<CallSettings["voicemail"]["action"], string> = {
  continue: "Keep talking (no detection)",
  hang_up: "Hang up",
  leave_message: "Leave a message",
};
const AMBIENT_LABELS: Record<CallSettings["ambient"], string> = { none: "None", room: "Room", office: "Office", custom: "Your own sound" };

export function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? <p className="text-sm text-destructive">{error}</p> : hint && <p className="text-sm text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** The employee's own background loop (admins only): one WAV file, not versioned, used from the next call. */
function CustomAmbient({ path }: { path: string }) {
  const api = useApi();
  const current = useApiQuery<AmbientAudio>(path);
  const [file, setFile] = useState<File | null>(null);
  // Changing the key empties the file input after an upload.
  const [picker, setPicker] = useState(0);
  const [busy, setBusy] = useState(false);
  const seconds = current.data?.seconds ?? null;

  const run = async (action: () => Promise<AmbientAudio>) => {
    setBusy(true);
    try {
      current.setData(await action());
      setFile(null);
      setPicker((n) => n + 1);
    } catch {
      // The toast in useApi shows why it failed.
    } finally {
      setBusy(false);
    }
  };
  const upload = (picked: File) => {
    const form = new FormData();
    form.append("file", picked);
    return run(() => api<AmbientAudio>(path, { method: "PUT", form, toast: { loading: "Uploading the sound…", success: "Background sound uploaded" } }));
  };
  const remove = () =>
    run(async () => {
      await api(path, { method: "DELETE", toast: "Background sound removed" });
      return { seconds: null };
    });

  return (
    <Field
      id="ambientFile"
      label="Your sound"
      hint={`${seconds === null ? "Nothing uploaded yet: calls play no background sound until you upload one." : `A ${seconds}-second loop is uploaded.`} A 16-bit PCM WAV file, up to 2 MB and 60 seconds. Used from the next call; saving a version is not needed.`}
    >
      <div className="flex flex-wrap gap-2">
        <Input key={picker} id="ambientFile" type="file" accept=".wav,audio/wav" className="max-w-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <Button type="button" variant="outline" disabled={!file || busy} onClick={() => file && void upload(file)}>
          <Upload aria-hidden />
          Upload
        </Button>
        {seconds !== null && (
          <Button type="button" variant="ghost" disabled={busy} onClick={() => void remove()}>
            <Trash2 aria-hidden />
            Remove
          </Button>
        )}
      </div>
    </Field>
  );
}

/**
 * "Call behaviour": silence timers, call length, voicemail, custom words and background sound.
 * `ambientPath`: the employee's ambient upload route; without it (a new employee) "Your own sound" is not offered.
 */
export function EmployeeCalls({
  value,
  onChange,
  issues = {},
  ambientPath,
}: {
  value: CallSettings;
  onChange: (next: CallSettings) => void;
  issues?: Record<string, string>;
  ambientPath?: string;
}) {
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
          <Field id="maxCallMinutes" label="Max call length (minutes)" hint={`Calls end at ${DEFAULT_MAX_CALL_MIN} minutes at most.`} error={issues["calls.maxCallMinutes"]}>
            <Input id="maxCallMinutes" type="number" min={1} max={DEFAULT_MAX_CALL_MIN} value={value.maxCallMinutes} onChange={num("maxCallMinutes")} />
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
                {(Object.keys(AMBIENT_LABELS) as (keyof typeof AMBIENT_LABELS)[])
                  .filter((a) => a !== "custom" || ambientPath || value.ambient === "custom")
                  .map((a) => (
                    <SelectItem key={a} value={a}>
                      {AMBIENT_LABELS[a]}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="ambientVolume" label={`Volume (${value.ambientVolume}%)`}>
            <Slider id="ambientVolume" min={0} max={100} step={1} value={[value.ambientVolume]} disabled={value.ambient === "none"} onValueChange={([v]) => set({ ambientVolume: v ?? 0 })} />
          </Field>
        </div>
        {value.ambient === "custom" && ambientPath && <CustomAmbient path={ambientPath} />}
      </CardContent>
    </Card>
  );
}

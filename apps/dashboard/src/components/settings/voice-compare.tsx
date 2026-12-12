"use client";

import { LANGUAGES, type ProviderSettings, type VoiceCompareResult } from "@workforce/shared";
import { Plus, Trash2, Volume2 } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useApi, useApiQuery } from "@/lib/api";

const MAX_VOICES = 3;
type Pick = { connectionId: string; voice: string };

/** The same line from up to 3 voices, side by side, with how long each took to start speaking. */
export function VoiceCompare({ workspaceId }: { workspaceId: string }) {
  const api = useApi();
  const settings = useApiQuery<ProviderSettings>("/providers/settings");
  const [text, setText] = useState("Namaste! Main aapki kaise madad kar sakti hoon?");
  const [language, setLanguage] = useState("hi-en");
  const [speed, setSpeed] = useState(1);
  const [picks, setPicks] = useState<Pick[]>([{ connectionId: "", voice: "" }]);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<VoiceCompareResult[]>([]);

  const options = [
    ...(settings.data?.connections ?? []).filter((c) => c.providerType === "tts" && c.status === "active").map((c) => ({ id: c.id, label: c.displayName })),
    ...((settings.data?.platform.tts.length ?? 0) > 0 ? [{ id: "platform", label: "Platform default" }] : []),
  ];
  const update = (i: number, patch: Partial<Pick>) => setPicks((p) => p.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const ready = text.trim() !== "" && picks.every((p) => p.connectionId);

  const run = async () => {
    setBusy(true);
    try {
      const voices = picks.map((p) => ({ connectionId: p.connectionId, ...(p.voice.trim() && { voice: p.voice.trim() }) }));
      setResults(await api<VoiceCompareResult[]>(`/workspaces/${workspaceId}/voice-compare`, { method: "POST", body: { text, language, speed, voices }, toast: { loading: "Making the audio…", success: "Ready to listen" } }));
    } catch {
      // The toast says why.
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Compare voices</CardTitle>
          <CardDescription>Hear one line from up to 3 voices, as a caller would on the phone, and see how fast each starts speaking.</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="compareText">Line to hear</FieldLabel>
              <Textarea id="compareText" rows={2} maxLength={300} value={text} onChange={(e) => setText(e.target.value)} />
            </Field>
            {picks.map((p, i) => (
              <div key={i} className="flex flex-wrap items-end gap-2">
                <Field className="w-full sm:w-64">
                  <FieldLabel htmlFor={`voiceConn${i}`}>Voice {i + 1}</FieldLabel>
                  <Select value={p.connectionId} onValueChange={(connectionId) => update(i, { connectionId })}>
                    <SelectTrigger id={`voiceConn${i}`} className="w-full">
                      <SelectValue placeholder={options.length === 0 ? "No voice connections yet" : "Choose a connection"} />
                    </SelectTrigger>
                    <SelectContent>
                      {options.map((o) => (
                        <SelectItem key={o.id} value={o.id}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field className="w-full sm:w-64">
                  <FieldLabel htmlFor={`voiceId${i}`}>Voice id (optional)</FieldLabel>
                  <Input id={`voiceId${i}`} maxLength={200} placeholder="The connection's own voice" value={p.voice} onChange={(e) => update(i, { voice: e.target.value })} />
                </Field>
                {picks.length > 1 && (
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove voice ${i + 1}`} onClick={() => setPicks((all) => all.filter((_, k) => k !== i))}>
                    <Trash2 aria-hidden />
                  </Button>
                )}
              </div>
            ))}
            {picks.length < MAX_VOICES && (
              <div>
                <Button type="button" variant="outline" size="sm" onClick={() => setPicks((all) => [...all, { connectionId: "", voice: "" }])}>
                  <Plus aria-hidden /> Add a voice
                </Button>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="compareLanguage">Language</FieldLabel>
                <Select value={language} onValueChange={setLanguage}>
                  <SelectTrigger id="compareLanguage" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(LANGUAGES).map(([code, name]) => (
                      <SelectItem key={code} value={code}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="compareSpeed">Speaking speed ({speed.toFixed(2)}×)</FieldLabel>
                <Slider id="compareSpeed" min={0.7} max={1.3} step={0.05} value={[speed]} onValueChange={([v]) => setSpeed(v ?? 1)} />
                <FieldDescription>ElevenLabs, OpenAI, Google, Azure and PlayHT voices.</FieldDescription>
              </Field>
            </div>
            <div>
              <Button onClick={run} disabled={!ready || busy}>
                {busy && <Spinner />} Compare
              </Button>
            </div>
          </FieldGroup>
        </CardContent>
      </Card>

      {results.length === 0 ? (
        <EmptyState icon={Volume2} title="Nothing to hear yet" description="Pick one or more voices and press Compare." />
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          {results.map((r, i) => (
            <Card key={i}>
              <CardHeader>
                <CardTitle className="text-base">{r.label}</CardTitle>
                <CardDescription>{r.voice ?? "Its own voice"}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {r.audioBase64 ? <audio controls className="w-full" src={`data:audio/wav;base64,${r.audioBase64}`} /> : <p className="text-sm text-destructive">{r.error}</p>}
                <p className="text-sm text-muted-foreground tabular-nums">
                  Starts after {r.firstAudioMs === null ? "–" : `${(r.firstAudioMs / 1000).toFixed(2)} s`} · done in {(r.totalMs / 1000).toFixed(1)} s
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

"use client";

import { LANGUAGES, PROVIDER_CATALOG, type CallPage, type ProviderSettings, type SpeechTestResult } from "@workforce/shared";
import { AudioLines, ChevronsUpDown } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useApi, useApiQuery } from "@/lib/api";

const MAX_BYTES = 4 * 1024 * 1024;

const toBase64 = async (file: File) => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

const accuracy = (wer: number) => Math.max(0, Math.round((1 - wer) * 100));

export function SpeechTest({ workspaceId }: { workspaceId: string }) {
  const api = useApi();
  const base = `/workspaces/${workspaceId}`;
  const calls = useApiQuery<CallPage>(`${base}/calls?limit=50`);
  const settings = useApiQuery<ProviderSettings>("/providers/settings");
  const [source, setSource] = useState("call");
  const [callId, setCallId] = useState<string>();
  const [file, setFile] = useState<File | null>(null);
  const [reference, setReference] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [language, setLanguage] = useState("hi-en");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<SpeechTestResult[]>([]);

  const recorded = (calls.data?.data ?? []).filter((c) => c.recorded);
  const options = [
    ...(settings.data?.connections ?? [])
      .filter((c) => c.providerType === "stt" && c.status === "active" && PROVIDER_CATALOG.find((p) => p.type === "stt" && p.id === c.providerId)?.capabilities.includes("transcribe"))
      .map((c) => ({ id: c.id, label: c.displayName })),
    ...((settings.data?.platform.stt.length ?? 0) > 0 ? [{ id: "platform", label: "Platform default" }] : []),
  ];
  const toggle = (id: string, on: boolean) => setChosen((c) => (on ? [...c, id].slice(0, 6) : c.filter((x) => x !== id)));
  const ready = chosen.length > 0 && (source === "call" ? !!callId : !!file && file.size <= MAX_BYTES);

  const run = async () => {
    setBusy(true);
    try {
      const audio = source === "call" ? { callId } : { audioBase64: await toBase64(file!), mimeType: file!.type || "audio/wav" };
      setResults(await api<SpeechTestResult[]>(`${base}/speech-test`, { method: "POST", body: { ...audio, reference: reference.trim() || undefined, providers: chosen, language }, toast: { loading: "Transcribing…", success: "Done" } }));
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
          <CardTitle>Recording</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Tabs value={source} onValueChange={setSource}>
              <TabsList>
                <TabsTrigger value="call">A call recording</TabsTrigger>
                <TabsTrigger value="file">Upload a file</TabsTrigger>
              </TabsList>
              <TabsContent value="call" className="pt-3">
                <Select value={callId ?? ""} onValueChange={setCallId}>
                  <SelectTrigger className="w-full max-w-md">
                    <SelectValue placeholder={recorded.length === 0 ? "No recorded calls yet" : "Choose a call"} />
                  </SelectTrigger>
                  <SelectContent>
                    {recorded.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {new Date(c.createdAt).toLocaleString()} · {c.employeeName} · {c.direction === "INBOUND" ? c.from : c.to}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </TabsContent>
              <TabsContent value="file" className="pt-3">
                <Input type="file" accept="audio/*" className="max-w-md" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                <p className="mt-2 text-sm text-muted-foreground">Up to 4 MB and 2 minutes.</p>
              </TabsContent>
            </Tabs>
            <Field>
              <FieldLabel htmlFor="reference">Correct transcript (optional)</FieldLabel>
              <Textarea id="reference" rows={4} maxLength={10000} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Type what was really said to score accuracy" />
            </Field>
            <Field>
              <FieldLabel>Providers</FieldLabel>
              {options.length === 0 ? (
                <p className="text-sm text-muted-foreground">No speech-to-text connections yet. Add one under AI Providers.</p>
              ) : (
                options.map((o) => (
                  <Field key={o.id} orientation="horizontal">
                    <Checkbox id={`p-${o.id}`} checked={chosen.includes(o.id)} onCheckedChange={(v) => toggle(o.id, v === true)} />
                    <FieldLabel htmlFor={`p-${o.id}`}>{o.label}</FieldLabel>
                  </Field>
                ))
              )}
            </Field>
            <Field>
              <FieldLabel>Language</FieldLabel>
              <Select value={language} onValueChange={setLanguage}>
                <SelectTrigger className="w-full max-w-xs">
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
            <div>
              <Button onClick={run} disabled={!ready || busy}>
                {busy && <Spinner />} Run comparison
              </Button>
            </div>
          </FieldGroup>
        </CardContent>
      </Card>

      {results.length === 0 ? (
        <EmptyState icon={AudioLines} title="No results yet" description="Pick a recording and at least one provider, then run the comparison." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Provider</TableHead>
              <TableHead>Accuracy</TableHead>
              <TableHead>Time</TableHead>
              <TableHead>Cost</TableHead>
              <TableHead>Transcript</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {results.map((r) => (
              <TableRow key={r.provider}>
                <TableCell className="font-medium">{r.label}</TableCell>
                <TableCell className="min-w-32">
                  {r.wer === null ? (
                    "—"
                  ) : (
                    <div className="flex items-center gap-2">
                      <Progress value={accuracy(r.wer)} className="w-20" />
                      <span className="tabular-nums">{accuracy(r.wer)}%</span>
                    </div>
                  )}
                </TableCell>
                <TableCell className="tabular-nums">{(r.latencyMs / 1000).toFixed(1)} s</TableCell>
                <TableCell className="tabular-nums">{r.costUsd === null ? "—" : `$${r.costUsd.toFixed(4)}`}</TableCell>
                <TableCell className="max-w-md whitespace-normal">
                  {r.error ? (
                    <span className="text-destructive">{r.error}</span>
                  ) : (
                    <Collapsible>
                      <CollapsibleTrigger asChild>
                        <Button variant="ghost" size="sm">
                          Show <ChevronsUpDown />
                        </Button>
                      </CollapsibleTrigger>
                      <CollapsibleContent className="pt-2 text-sm">{r.transcript || "No audible words"}</CollapsibleContent>
                    </Collapsible>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

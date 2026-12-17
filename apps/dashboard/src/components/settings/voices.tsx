"use client";

import { CONSENT_TEXT, VOICE_CLONE_MAX_BYTES, VOICE_CLONE_MAX_FILES, type BillingOverview, type VoiceCloneInfo } from "@workforce/shared";
import { Mic, Play, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { ConfirmDialog, type Confirmation } from "@/components/confirm-dialog";
import { EmptyState, ErrorState } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useApi, useApiQuery } from "@/lib/api";

// Stands in for the real data so Skullet can draw a skeleton the shape of it; never shown as data.
const SAMPLE: VoiceCloneInfo[] = Array.from({ length: 2 }, (_, i) => ({ id: `sample-${i}`, name: "Sample voice", provider: "elevenlabs", connectionId: null, providerVoiceId: "", createdAt: "2026-01-01T00:00:00.000Z" }));

export function Voices({ workspaceId }: { workspaceId: string }) {
  const api = useApi();
  const base = `/workspaces/${workspaceId}/voices`;
  const voices = useApiQuery<VoiceCloneInfo[]>(base);
  const billing = useApiQuery<BillingOverview>("/billing");
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState<string>();
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);

  if (voices.error) return <ErrorState message={voices.error.message} onRetry={voices.reload} />;

  const limit = billing.data?.limits.find((l) => l.key === "voiceClones");
  const size = files.reduce((sum, f) => sum + f.size, 0);
  const ready = name.trim().length > 0 && files.length >= 1 && files.length <= VOICE_CLONE_MAX_FILES && size <= VOICE_CLONE_MAX_BYTES && consent;

  const create = async () => {
    setBusy(true);
    try {
      const form = new FormData();
      form.set("name", name.trim());
      form.set("consent", "yes");
      for (const f of files) form.append("files", f);
      await api(base, { method: "POST", form, toast: { loading: "Cloning the voice…", success: "Voice cloned" } });
      setOpen(false);
      setName("");
      setFiles([]);
      setConsent(false);
      voices.reload();
      billing.reload();
    } catch {
      // The toast says why.
    } finally {
      setBusy(false);
    }
  };

  const preview = async (v: VoiceCloneInfo) => {
    setPlaying(v.id);
    try {
      const wav = await api<Blob>(`${base}/${v.id}/preview`, { method: "POST", blob: true, toast: false });
      audio.current?.pause();
      audio.current = new Audio(URL.createObjectURL(wav));
      await audio.current.play();
    } catch {
      // Nothing to play.
    } finally {
      setPlaying(undefined);
    }
  };

  const remove = (v: VoiceCloneInfo) =>
    setConfirm({
      title: `Delete ${v.name}?`,
      description: "The voice is removed from ElevenLabs. Employees using it go back to their connection's own voice.",
      confirmLabel: "Delete voice",
      onConfirm: async () => {
        try {
          await api(`${base}/${v.id}`, { method: "DELETE", toast: "Voice deleted" });
          voices.reload();
          billing.reload();
        } catch {
          // The toast says why.
        }
      },
    });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{limit ? `${limit.used} of ${limit.limit} voice clones on your plan` : "Voice clones"}</p>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button size="sm">
              <Mic /> Clone a voice
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Clone a voice</DialogTitle>
              <DialogDescription>Upload up to {VOICE_CLONE_MAX_FILES} clean recordings of one speaker, 10 MB in total.</DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="voice-name">Name</FieldLabel>
                <Input id="voice-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field>
                <FieldLabel htmlFor="voice-files">Recordings</FieldLabel>
                <Input id="voice-files" type="file" accept="audio/*" multiple onChange={(e) => setFiles([...(e.target.files ?? [])])} />
                {size > VOICE_CLONE_MAX_BYTES && <p className="text-xs text-destructive">These files are over 10 MB in total.</p>}
              </Field>
              <Field orientation="horizontal">
                <Checkbox id="voice-consent" checked={consent} onCheckedChange={(v) => setConsent(v === true)} />
                <FieldLabel htmlFor="voice-consent" className="font-normal">
                  {CONSENT_TEXT}
                </FieldLabel>
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button onClick={create} disabled={!ready || busy}>
                {busy && <Spinner />} Clone voice
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
      {voices.data?.length === 0 ? (
        <EmptyState icon={Mic} title="No cloned voices" description="Clone a voice, then pick it on an employee's Providers tab." />
      ) : (
        <Skullet data={voices.data} sample={SAMPLE} id="voice-clones" label="Loading voices">
          {(list) => (
            <div className="flex flex-col gap-4">
              {list.map((v) => (
                <Card key={v.id}>
                  <CardHeader>
                    <CardTitle>{v.name}</CardTitle>
                  </CardHeader>
                  <CardContent className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-xs text-muted-foreground">
                      {v.connectionId ? "On your ElevenLabs connection" : "On the platform account"} · added {new Date(v.createdAt).toLocaleDateString()}
                    </p>
                    <div className="flex gap-2">
                      <Button variant="outline" size="sm" onClick={() => preview(v)} disabled={playing === v.id}>
                        {playing === v.id ? <Spinner /> : <Play />} Preview
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => remove(v)}>
                        <Trash2 /> Delete
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </Skullet>
      )}
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

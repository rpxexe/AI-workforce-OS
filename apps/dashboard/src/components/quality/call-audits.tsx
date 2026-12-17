"use client";

// Phase D: grade a call recorded somewhere else. The audio is transcribed, split into caller and agent, and graded by
// the workspace's evaluators like any other conversation (apps/api/src/call-audits.ts).
import { CALL_AUDIT_MAX_BYTES, type CallAudit, type EmployeeSummary } from "@workforce/shared";
import { FileAudio, Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Skeleton as Skullet } from "skullet/react";
import { timeAgo } from "@/components/inbox/meta";
import { formatScore, ResultBadge } from "@/components/quality/meta";
import { EmptyState, ErrorState } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useApi, useApiQuery } from "@/lib/api";
import { useIsAdmin } from "@/lib/workspace";

const STATUS_LABEL: Record<CallAudit["status"], string> = {
  pending: "Waiting",
  transcribing: "Transcribing",
  grading: "Grading",
  done: "Done",
  failed: "Failed",
};

/** The file as base64, without the "data:...;base64," prefix. */
const base64Of = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

function NewAudit({ workspaceId, onCreated }: { workspaceId: string; onCreated: () => void }) {
  const api = useApi();
  const employees = useApiQuery<EmployeeSummary[]>(`/workspaces/${workspaceId}/employees`);
  const [source, setSource] = useState<"upload" | "url">("upload");
  const [name, setName] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);

  const tooBig = file !== null && file.size > CALL_AUDIT_MAX_BYTES;
  const ready = name.trim() !== "" && employeeId !== "" && (source === "upload" ? file !== null && !tooBig : url.trim() !== "");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const audio = source === "upload" && file ? { audioBase64: await base64Of(file), mimeType: file.type || undefined } : { url: url.trim() };
      await api(`/workspaces/${workspaceId}/call-audits`, { method: "POST", body: { name, employeeId, ...audio }, toast: "Audit started" });
      setName("");
      setFile(null);
      setUrl("");
      onCreated();
    } catch {
      // The toast in useApi shows why it failed.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Audit a call</CardTitle>
        <CardDescription>
          Grade a call recorded outside the platform. It is transcribed, split into caller and agent, and checked by your evaluators against the employee you
          pick.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="audit-name">Name</Label>
              <Input id="audit-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Agent call 12 May" maxLength={120} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="audit-employee">Grade against</Label>
              <Select value={employeeId} onValueChange={setEmployeeId}>
                <SelectTrigger id="audit-employee">
                  <SelectValue placeholder="Pick an employee" />
                </SelectTrigger>
                <SelectContent>
                  {(employees.data ?? []).map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <ToggleGroup type="single" variant="outline" value={source} onValueChange={(v) => v && setSource(v as "upload" | "url")} className="w-fit">
            <ToggleGroupItem value="upload">Upload a file</ToggleGroupItem>
            <ToggleGroupItem value="url">Link to a file</ToggleGroupItem>
          </ToggleGroup>
          {source === "upload" ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="audit-file">Recording</Label>
              <Input id="audit-file" type="file" accept="audio/*" className="max-w-md" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <p className={tooBig ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                Up to {CALL_AUDIT_MAX_BYTES / 1024 / 1024} MB. WAV or MP3 work best.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="audit-url">Recording link</Label>
              <Input id="audit-url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" className="max-w-md" />
              <p className="text-xs text-muted-foreground">An https link the platform can download without signing in.</p>
            </div>
          )}
          <Button type="submit" disabled={busy || !ready} className="w-fit">
            {busy ? <Spinner /> : <Upload aria-hidden />}
            Start audit
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

// Stands in for the real data so Skullet can draw a skeleton the shape of it; never shown as data.
const SAMPLE: CallAudit[] = Array.from({ length: 4 }, (_, i) => ({
  id: `sample-${i}`,
  name: "Sample recording",
  employeeId: "sample",
  employeeName: "Sample employee",
  source: "upload",
  status: "done",
  error: null,
  conversationId: null,
  score: 84,
  passed: true,
  createdAt: "2026-01-01T00:00:00.000Z",
}));

export function CallAudits({ workspaceId }: { workspaceId: string }) {
  const isAdmin = useIsAdmin();
  const { data, error, reload } = useApiQuery<CallAudit[]>(`/workspaces/${workspaceId}/call-audits`);
  // Transcribing and grading take a minute or two: refresh until every audit has its score. Stops after 30 minutes,
  // so an audit whose grading failed does not keep the page polling.
  useEffect(() => {
    const working = data?.some((a) => a.status !== "failed" && (a.status !== "done" || a.score === null) && Date.now() - Date.parse(a.createdAt) < 30 * 60_000);
    if (!working) return;
    const timer = setInterval(reload, 5_000);
    return () => clearInterval(timer);
  }, [data, reload]);

  return (
    <div className="flex flex-col gap-4">
      {isAdmin && <NewAudit workspaceId={workspaceId} onCreated={reload} />}
      {error && !data ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : data?.length === 0 ? (
        <EmptyState icon={FileAudio} title="No audits yet" description="Upload a recording or paste a link to grade a call made outside the platform." />
      ) : (
        <Skullet data={data} sample={SAMPLE} id="call-audits" label="Loading audits">
          {(audits) => (
            <Card className="gap-0 py-0">
              <ul className="flex flex-col divide-y">
                {audits.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <span className="flex flex-col">
                      {a.conversationId ? (
                        <Link href={`/conversations/${a.conversationId}`} className="font-medium hover:underline">
                          {a.name}
                        </Link>
                      ) : (
                        <span className="font-medium">{a.name}</span>
                      )}
                      <span className="text-xs text-muted-foreground">
                        {a.employeeName} · {a.source === "upload" ? "uploaded" : "from a link"} · {timeAgo(a.createdAt)}
                      </span>
                      {a.error && <span className="text-xs text-destructive">{a.error}</span>}
                    </span>
                    <span className="flex items-center gap-2 text-sm text-muted-foreground">
                      {a.status === "done" && a.score !== null ? (
                        <>
                          score {formatScore(a.score)}
                          <ResultBadge passed={a.passed} />
                        </>
                      ) : (
                        <Badge variant={a.status === "failed" ? "destructive" : "outline"} className="gap-1 font-normal">
                          {a.status !== "failed" && <Spinner className="size-3" />}
                          {a.status === "done" ? "Grading" : STATUS_LABEL[a.status]}
                        </Badge>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </Skullet>
      )}
    </div>
  );
}

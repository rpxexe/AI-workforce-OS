"use client";

import {
  blankWorkflow,
  leadFollowUpWorkflow,
  type EmployeeSummary,
  type WorkflowDefinition,
  type WorkflowDetail,
  type WorkflowPage,
  type WorkflowSummary,
} from "@workforce/shared";
import { ArrowRight, History, Plus, Route, Sparkles, SquareDashed, X, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { formatDate } from "@/components/employees/meta";
import { Skeleton as Skullet } from "skullet/react";
import { ErrorState, PageHeader } from "@/components/states";
import { TablePager, useCursorPaged } from "@/components/table-pager";
import { DescribeWorkflow } from "@/components/workflows/describe-workflow";
import { SAMPLE_PAGE, WorkflowList } from "@/components/workflows/workflow-list";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Separator } from "@/components/ui/separator";
import { useApi, useApiQuery } from "@/lib/api";
import { useIsAdmin, withWorkspace } from "@/lib/workspace";

const SAMPLE_DELETED: WorkflowPage = { data: SAMPLE_PAGE.data.slice(0, 3), nextCursor: null, prevCursor: null };

type Start = "describe" | "example" | "blank";

const STARTS: { value: Start; icon: LucideIcon; title: string; description: string }[] = [
  { value: "describe", icon: Sparkles, title: "Describe it", description: "AI drafts the steps from your words and asks what it needs." },
  { value: "example", icon: Route, title: "Example journey", description: "New lead, AI call, book a meeting, send a confirmation." },
  { value: "blank", icon: SquareDashed, title: "Blank canvas", description: "A trigger straight to End; add every step yourself." },
];

/** How a new workflow starts: described to the AI (drafted live, with questions), the worked example, or blank. */
function NewWorkflow({ workspaceId, onCancel }: { workspaceId: string; onCancel: () => void }) {
  const api = useApi();
  const router = useRouter();
  const employees = useApiQuery<EmployeeSummary[]>(`/workspaces/${workspaceId}/employees`);
  const [start, setStart] = useState<Start>("describe");
  const [name, setName] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  /** Creates the workflow and opens it in the editor. */
  const create = async (title: string, body: { description?: string; definition: WorkflowDefinition }) => {
    const created = await api<WorkflowDetail>(`/workspaces/${workspaceId}/workflows`, { method: "POST", body: { name: title, ...body }, toast: `${title} created` });
    router.push(`/workflows/${created.id}`);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (start === "example" && !employeeId) return setError("Choose the employee who makes the call.");
    setSaving(true);
    setError(undefined);
    try {
      await create(name.trim(), { definition: start === "example" ? leadFollowUpWorkflow(employeeId) : blankWorkflow() });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="animate-in fade-in-0 slide-in-from-top-2">
      <CardHeader>
        <CardTitle>New workflow</CardTitle>
        <CardDescription>Pick how to start. You can change every step in the editor afterwards.</CardDescription>
        <CardAction>
          <Button type="button" variant="ghost" size="icon" onClick={onCancel} aria-label="Close">
            <X />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <RadioGroup value={start} onValueChange={(v) => setStart(v as Start)} className="grid gap-3 sm:grid-cols-3" aria-label="Start from">
          {STARTS.map((s) => (
            <FieldLabel key={s.value} htmlFor={`wf-start-${s.value}`}>
              <Field orientation="horizontal" className="items-start">
                <FieldContent>
                  <FieldTitle>
                    <s.icon className="size-4 text-primary" aria-hidden />
                    {s.title}
                  </FieldTitle>
                  <FieldDescription>{s.description}</FieldDescription>
                </FieldContent>
                <RadioGroupItem value={s.value} id={`wf-start-${s.value}`} />
              </Field>
            </FieldLabel>
          ))}
        </RadioGroup>
        <Separator />
        {start === "describe" ? (
          <DescribeWorkflow workspaceId={workspaceId} onCreate={(draft, title) => create(title, { description: draft.description, definition: draft.definition })} />
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-4 sm:max-w-lg">
            <Field>
              <FieldLabel htmlFor="wf-name">Name</FieldLabel>
              <Input id="wf-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="New lead follow-up" maxLength={80} required />
            </Field>
            {start === "example" && (
              <Field>
                <FieldLabel htmlFor="wf-employee">Employee who calls the lead</FieldLabel>
                <Select value={employeeId || undefined} onValueChange={setEmployeeId}>
                  <SelectTrigger id="wf-employee" className="w-full">
                    <SelectValue placeholder="Choose an employee" />
                  </SelectTrigger>
                  <SelectContent>
                    {(employees.data ?? []).map((e) => (
                      <SelectItem key={e.id} value={e.id}>
                        {e.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>It needs a phone number and the calendar tool, and must be published, before the workflow can run.</FieldDescription>
              </Field>
            )}
            {error && <p className="text-sm text-destructive">{error}</p>}
            <div>
              <Button type="submit" disabled={saving}>
                {saving ? <Spinner /> : <ArrowRight />}
                Create and open editor
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

/** Deleted workflows, newest first, a cursor page at a time, each with Restore. Admins only. */
function DeletedWorkflows({ workspaceId, onRestored }: { workspaceId: string; onRestored: () => void }) {
  const api = useApi();
  const paged = useCursorPaged("deleted");
  const { data, error, loading, reload } = useApiQuery<WorkflowPage>(`/workspaces/${workspaceId}/workflows?deleted=true&${paged.query}`, {
    keepPrevious: true,
  });
  // While a page loads, `data` is still the previous one: its cursor must not open yet another page.
  const pager = paged.pager({ nextCursor: loading ? null : (data?.nextCursor ?? null), prevCursor: loading ? null : (data?.prevCursor ?? null), rows: loading ? 1 : (data?.data.length ?? 1) });
  const [busy, setBusy] = useState<string>();
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  const restore = async (workflow: WorkflowSummary) => {
    setBusy(workflow.id);
    try {
      await api(`/workspaces/${workspaceId}/workflows/${workflow.id}/restore`, { method: "POST", toast: `${workflow.name} restored` });
      reload();
      onRestored();
    } catch {
      // The toast in useApi shows why it failed.
    } finally {
      setBusy(undefined);
    }
  };
  return (
    <Skullet data={data} sample={SAMPLE_DELETED} id="workflows-deleted" label="Loading deleted workflows">
      {(page) => page.data.length === 0 ? <p className="text-sm text-muted-foreground">No deleted workflows.</p> : (
    <div className="flex flex-col gap-2">
      <Card className="gap-0 py-0">
        <ul className="divide-y">
          {page.data.map((w) => (
            <li key={w.id} className="flex items-center justify-between gap-4 px-4 py-3">
              <span className="min-w-0">
                <span className="block truncate font-medium">{w.name}</span>
                <span className="text-sm text-muted-foreground">Deleted {w.deletedAt && formatDate(w.deletedAt)}</span>
              </span>
              <Button variant="outline" size="sm" onClick={() => restore(w)} disabled={busy !== undefined}>
                <History aria-hidden />
                Restore
              </Button>
            </li>
          ))}
        </ul>
        <TablePager {...pager} className="border-t px-4 py-3" />
      </Card>
      <p className="text-xs text-muted-foreground">A restored workflow comes back paused. Resume it to run it again.</p>
    </div>
      )}
    </Skullet>
  );
}

export default withWorkspace(function WorkflowsPage({ workspace }) {
  const isAdmin = useIsAdmin();
  const [creating, setCreating] = useState(false);
  // Bumped after a restore so the list and its tiles load again.
  const [refresh, setRefresh] = useState(0);
  const [showDeleted, setShowDeleted] = useState(false);

  const newButton = isAdmin && !creating && (
    <Button onClick={() => setCreating(true)}>
      <Plus aria-hidden />
      New workflow
    </Button>
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Workflows" description={`Journeys your AI employees run in the ${workspace.name} workspace.`}>
        {newButton}
      </PageHeader>
      {creating && <NewWorkflow workspaceId={workspace.id} onCancel={() => setCreating(false)} />}
      <WorkflowList workspaceId={workspace.id} isAdmin={isAdmin} newButton={newButton} refresh={refresh} />
      {isAdmin && (
        <div className="flex flex-col gap-3">
          <Button variant="ghost" size="sm" className="w-fit" onClick={() => setShowDeleted((v) => !v)} aria-expanded={showDeleted}>
            {showDeleted ? "Hide deleted workflows" : "Show deleted workflows"}
          </Button>
          {showDeleted && <DeletedWorkflows workspaceId={workspace.id} onRestored={() => setRefresh((n) => n + 1)} />}
        </div>
      )}
    </div>
  );
});

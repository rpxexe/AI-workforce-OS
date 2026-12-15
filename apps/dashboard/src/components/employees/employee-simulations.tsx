"use client";

import type { EvalCaseInfo, SimulationCase, SimulationList } from "@workforce/shared";
import { FlaskConical, Play, Plus, Sparkles, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ConfirmDialog, type Confirmation } from "@/components/confirm-dialog";
import { PublishCheck, type SimulationFailure } from "@/components/employees/publish-check";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useApi, useApiQuery } from "@/lib/api";

const BLANK: SimulationCase = { name: "", persona: "", goal: "", expectations: "", maxTurns: 8 };

/**
 * Test scenarios an AI caller plays against this employee before publishing. Results warn on Publish; they never block it.
 * `onAskAvo` (Ask Avo in the editor) offers a fix for a failed simulation.
 */
export function EmployeeSimulations({
  workspaceId,
  employeeId,
  version,
  canEdit,
  onAskAvo,
}: {
  workspaceId: string;
  employeeId: string;
  /** The latest version: runs and the result below use it. */
  version: number;
  canEdit: boolean;
  onAskAvo?: (failure: SimulationFailure) => void;
}) {
  const api = useApi();
  const path = `/workspaces/${workspaceId}/employees/${employeeId}/simulations`;
  const list = useApiQuery<SimulationList>(path);
  const [editing, setEditing] = useState<{ id?: string; value: SimulationCase } | null>(null);
  const [suggestions, setSuggestions] = useState<SimulationCase[] | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const [checkKey, setCheckKey] = useState(0);

  if (list.error) return <ErrorState message={list.error.message} onRetry={list.reload} />;
  if (!list.data) return <LoadingState rows={2} />;
  const cases = list.data.cases;

  const save = (value: SimulationCase, id?: string) =>
    api<EvalCaseInfo>(id ? `${path}/${id}` : path, { method: id ? "PUT" : "POST", body: value, toast: id ? "Simulation saved" : "Simulation added" }).then(list.reload);
  const remove = (c: EvalCaseInfo) =>
    setConfirm({
      title: `Delete "${c.name}"?`,
      description: "Its past results stay in Quality.",
      confirmLabel: "Delete simulation",
      onConfirm: () => void api(`${path}/${c.id}`, { method: "DELETE", toast: "Simulation deleted" }).then(list.reload, () => {}),
    });
  const suggest = async () => {
    setSuggesting(true);
    try {
      setSuggestions((await api<{ suggestions: SimulationCase[] }>(`${path}/suggest`, { method: "POST" })).suggestions);
    } catch {
      // The toast in useApi shows why.
    } finally {
      setSuggesting(false);
    }
  };
  const calls = cases.reduce((n, c) => n + c.maxTurns * 2, 0);
  const runAll = () =>
    setConfirm({
      title: `Run ${cases.length} simulation${cases.length === 1 ? "" : "s"} on version ${version}?`,
      description: `Up to about ${calls} model calls, plus grading. Tools are simulated: nothing is booked or sent.`,
      confirmLabel: "Run simulations",
      onConfirm: () =>
        void api(`${path}/runs`, { method: "POST", body: { version }, toast: "Simulations started" }).then(() => {
          list.reload();
          setCheckKey((k) => k + 1);
        }, () => {}),
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="text-sm text-muted-foreground">An AI plays each customer in a text chat; graders check the result.</p>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={suggest} disabled={suggesting}>
              {suggesting ? <Spinner /> : <Sparkles />}
              Suggest scenarios
            </Button>
            <Button variant="outline" size="sm" onClick={() => setEditing({ value: BLANK })}>
              <Plus />
              Add
            </Button>
            <Button size="sm" onClick={runAll} disabled={cases.length === 0}>
              <Play />
              Run simulations
            </Button>
          </div>
        )}
      </div>

      {cases.length > 0 && <PublishCheck key={checkKey} workspaceId={workspaceId} employeeId={employeeId} version={version} onAskAvo={onAskAvo} />}

      {suggestions && suggestions.length > 0 && (
        <ItemGroup className="gap-2">
          {suggestions.map((s, i) => (
            <Item key={i} variant="muted" size="sm">
              <ItemContent>
                <ItemTitle>{s.name}</ItemTitle>
                <ItemDescription>{s.persona} — {s.goal}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button size="sm" variant="outline" onClick={() => void save(s).then(() => setSuggestions((all) => all?.filter((_, j) => j !== i) ?? null), () => {})}>
                  Add
                </Button>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      )}

      {cases.length === 0 ? (
        <EmptyState icon={FlaskConical} title="No simulations yet" description="Add a scenario, or let AI suggest a few from this employee's settings." />
      ) : (
        <ItemGroup className="gap-2">
          {cases.map((c) => (
            <Item key={c.id} variant="outline" size="sm">
              <ItemContent>
                <ItemTitle>
                  {c.name}
                  <Badge variant="secondary">{c.maxTurns} turns</Badge>
                </ItemTitle>
                <ItemDescription>{c.persona} — {c.goal}</ItemDescription>
              </ItemContent>
              {canEdit && (
                <ItemActions>
                  <Button size="sm" variant="ghost" onClick={() => setEditing({ id: c.id, value: { name: c.name, persona: c.persona, goal: c.goal, expectations: c.expectations, maxTurns: c.maxTurns } })}>
                    Edit
                  </Button>
                  <Button size="icon" variant="ghost" aria-label={`Delete ${c.name}`} onClick={() => remove(c)}>
                    <Trash2 />
                  </Button>
                </ItemActions>
              )}
            </Item>
          ))}
        </ItemGroup>
      )}

      <CaseDialog editing={editing} onClose={() => setEditing(null)} onSave={save} />
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

function CaseDialog({
  editing,
  onClose,
  onSave,
}: {
  editing: { id?: string; value: SimulationCase } | null;
  onClose: () => void;
  onSave: (value: SimulationCase, id?: string) => Promise<unknown>;
}) {
  const [value, setValue] = useState<SimulationCase>(BLANK);
  const [openFor, setOpenFor] = useState<typeof editing>(null);
  if (editing !== openFor) {
    setOpenFor(editing);
    if (editing) setValue(editing.value);
  }
  const set = <K extends keyof SimulationCase>(key: K, v: SimulationCase[K]) => setValue((s) => ({ ...s, [key]: v }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void onSave(value, editing?.id).then(onClose, () => {});
  };
  return (
    <Dialog open={editing !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{editing?.id ? "Edit simulation" : "Add a simulation"}</DialogTitle>
            <DialogDescription>Who the AI caller plays, what they want, and what a good answer does.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="sim-name">Name</Label>
            <Input id="sim-name" value={value.name} onChange={(e) => set("name", e.target.value)} maxLength={100} required />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="sim-persona">Customer</Label>
            <Textarea id="sim-persona" value={value.persona} onChange={(e) => set("persona", e.target.value)} maxLength={1000} rows={2} placeholder="Rahul, a busy dentist who writes short messages" required />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="sim-goal">Wants</Label>
            <Input id="sim-goal" value={value.goal} onChange={(e) => set("goal", e.target.value)} maxLength={500} placeholder="Book a demo for Friday afternoon" required />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="sim-expectations">A good employee</Label>
            <Textarea id="sim-expectations" value={value.expectations} onChange={(e) => set("expectations", e.target.value)} maxLength={2000} rows={2} placeholder="Offers a Friday slot and confirms the time" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="sim-turns">Most customer messages</Label>
            <Input id="sim-turns" type="number" min={1} max={15} value={value.maxTurns} onChange={(e) => set("maxTurns", Number(e.target.value))} className="w-24" />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

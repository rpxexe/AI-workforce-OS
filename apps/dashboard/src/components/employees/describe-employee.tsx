"use client";

import {
  CHANNEL_CAPABILITIES,
  type EmployeeConfig,
  type GenerateEmployee,
  type GenerateEvent,
  type GeneratedEmployee,
  type ToolInfo,
} from "@workforce/shared";
import { Check, ListChecks, Pencil, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useApiQuery, useApiStream } from "@/lib/api";
import { cn } from "@/lib/utils";
import { allAnswers } from "./describe-answers.ts";
import { DescribeComposer } from "./describe-composer";
import { DescribeProgress, emptyProgress, type DraftProgress } from "./describe-progress";
import { STARTER_TEMPLATES } from "./starter-templates.ts";
import { useDescribeSettings } from "@/lib/describe-settings";

/**
 * Drafts an employee from a plain-language description; nothing is saved yet. The page owns the draft:
 * `onDraft` hands it a new one (which refills the form) or an update (`changed` set: only those fields change),
 * `onChange` a trimmed one (a suggestion removed). `currentConfig` is the form as the admin has it now.
 * `initialDescription` (typed on the home page) fills the box and starts a draft at once.
 */
export function DescribeEmployee({
  workspaceId,
  draft,
  currentConfig,
  onDraft,
  onChange,
  initialDescription,
}: {
  workspaceId: string;
  initialDescription?: string;
  draft: GeneratedEmployee | null;
  currentConfig: () => EmployeeConfig;
  onDraft: (draft: GeneratedEmployee) => void;
  onChange: (draft: GeneratedEmployee) => void;
}) {
  const stream = useApiStream();
  const catalog = useApiQuery<ToolInfo[]>(`/workspaces/${workspaceId}/tools`);
  const [description, setDescription] = useState(initialDescription ?? "");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  // Every earlier round's answers, sent again each time so addresses the owner gave keep counting.
  const [given, setGiven] = useState<GenerateEmployee["answers"]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<DraftProgress | null>(null);
  const [settings] = useDescribeSettings();
  // Plan mode: a new draft waits here, shown as a plan, until the admin approves it into the form.
  const [planned, setPlanned] = useState<GeneratedEmployee | null>(null);

  /** A new draft from the description, or (`update`) the current one changed only where the answers say. */
  const generate = async (update: boolean, final: Record<string, string> = answers) => {
    const updating = update && draft !== null;
    setBusy(true);
    setPlanned(null);
    setProgress(emptyProgress(updating));
    // The questions on screen count as asked either way: skipped ones go back as blanks, so they are not asked again.
    const sent = allAnswers(given, draft?.missing ?? [], update ? final : {});
    const base = updating ? { config: currentConfig(), tools: draft.tools, knowledgeSourceIds: draft.knowledgeSourceIds, channels: draft.channels } : undefined;
    let result = null as GeneratedEmployee | null;
    try {
      await stream<GenerateEvent>(
        `/workspaces/${workspaceId}/employees/generate/stream`,
        { description, answers: sent, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, effort: settings.effort, ...(base && { base }) },
        (event) => {
          if (event.type === "step") setProgress((p) => p && { ...p, steps: { ...p.steps, [event.step]: event.status === "done" ? "complete" : "active" } });
          else if (event.type === "thought") setProgress((p) => p && { ...p, thoughts: [...p.thoughts, event.text] });
          else if (event.type === "tool") setProgress((p) => p && { ...p, tools: [...p.tools, event.name] });
          else if (event.type === "done") result = event.draft;
          else setProgress((p) => p && { ...p, error: { message: event.error, ...(event.stack && { stack: event.stack }) } });
        },
      );
    } catch (err) {
      // Refused before the stream opened (limits, permissions, a bad description): no stack, just why.
      const message = err instanceof Error ? err.message : "The draft could not be made";
      setProgress((p) => p && { ...p, error: { message } });
    } finally {
      setBusy(false);
    }
    if (!result) return;
    setGiven(sent);
    setAnswers({});
    if (!result.changed && settings.plan) {
      setPlanned(result);
      toast.info("Plan ready. Approve it to fill in the form.");
      return;
    }
    onDraft(result);
    if (!result.changed) toast.success("Draft ready. Check it below before creating.");
    else if (result.changed.length > 0) toast.success("Draft updated", { description: "Only what your answers were about changed; your edits stayed." });
    else toast.info("Your answers did not change the draft");
  };

  // A ref, not state: StrictMode's second effect run must not start a second draft.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (autoStarted.current || (initialDescription ?? "").trim().length < 10) return;
    autoStarted.current = true;
    void generate(false);
    // Once, on arrival with a description from the home page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toolTitle = (name: string) => catalog.data?.find((t) => t.name === name)?.title ?? name;
  const questions = (planned ?? draft)?.missing ?? [];

  return (
    // data-ready: a draft is in and nothing is running; the guided tour waits for it.
    <Card
      className={cn("transition-shadow duration-500", busy && "shadow-lg ring-2 ring-primary/30")}
      data-tour="employee-describe"
      data-ready={draft !== null && !busy ? "true" : undefined}
    >
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Sparkles className={cn("size-4 text-primary", busy && "animate-pulse")} aria-hidden />
          Describe your employee
        </CardTitle>
        <CardDescription>Say what they should do in plain words. We draft the form below; you review it before anything is created.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-col gap-2" data-tour="employee-templates">
          <span className="text-sm text-muted-foreground">Start from a template</span>
          <div className="flex flex-wrap gap-2">
            {STARTER_TEMPLATES.map((t) => (
              <Button
                key={t.label}
                type="button"
                variant={description === t.text ? "secondary" : "outline"}
                size="sm"
                disabled={busy}
                onClick={() => {
                  setDescription(t.text);
                  document.getElementById("describe-employee")?.focus();
                }}
              >
                <t.icon aria-hidden />
                {t.label}
              </Button>
            ))}
          </div>
        </div>
        <DescribeComposer id="describe-employee" workspaceId={workspaceId} value={description} onChange={setDescription} onSubmit={() => void generate(false)} busy={busy} />

        {progress && (
          <DescribeProgress
            progress={progress}
            busy={busy}
            toolTitle={toolTitle}
            ask={{
              questions,
              answers,
              onAnswer: (question, answer) => setAnswers((a) => ({ ...a, [question]: answer })),
              onUpdate: (final) => void generate(true, final),
            }}
          />
        )}

        {planned && !busy && (
          <PlanCard
            plan={planned}
            toolTitle={toolTitle}
            onApprove={() => {
              onDraft(planned);
              setPlanned(null);
              toast.success("Plan approved. Check the form below before creating.");
            }}
            onRevise={() => {
              setPlanned(null);
              document.getElementById("describe-employee")?.focus();
            }}
          />
        )}

        {draft && !busy && (draft.tools.length > 0 || draft.knowledgeSourceIds.length > 0 || draft.channels.length > 0) && (
          <div className="flex flex-col gap-2 text-sm animate-in fade-in-0 slide-in-from-bottom-1">
            {draft.tools.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">Tools added on create:</span>
                {draft.tools.map((t, i) => (
                  <Badge key={t.name} variant="secondary" className="gap-0.5 pr-0.5 animate-in fade-in-0 zoom-in-95" style={{ animationDelay: `${i * 50}ms`, animationFillMode: "backwards" }}>
                    {toolTitle(t.name)}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="size-4"
                      aria-label={`Don't add ${toolTitle(t.name)}`}
                      onClick={() => onChange({ ...draft, tools: draft.tools.filter((x) => x.name !== t.name) })}
                    >
                      <X />
                    </Button>
                  </Badge>
                ))}
              </div>
            )}
            {draft.knowledgeSourceIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">
                  {draft.knowledgeSourceIds.length === 1 ? "1 knowledge source" : `${draft.knowledgeSourceIds.length} knowledge sources`} attached on create.
                </span>
                <Button type="button" variant="ghost" size="xs" onClick={() => onChange({ ...draft, knowledgeSourceIds: [] })}>
                  Don&apos;t attach
                </Button>
              </div>
            )}
            {draft.channels.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">Suggested channels:</span>
                {draft.channels.map((c) => (
                  <Badge key={c} variant="outline">
                    {CHANNEL_CAPABILITIES[c].label}
                  </Badge>
                ))}
                <span className="text-muted-foreground">Set them up on the employee&apos;s Channels card after creating it.</span>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Plan mode: what the draft will set up, approved before it fills the form. */
function PlanCard({ plan, toolTitle, onApprove, onRevise }: { plan: GeneratedEmployee; toolTitle: (name: string) => string; onApprove: () => void; onRevise: () => void }) {
  const { config } = plan;
  const rows: [string, string][] = [
    ["Employee", `${config.name}, ${config.role}`],
    ["Job", config.description],
    ["Goals", config.goals.join(" · ")],
    ["Tools", plan.tools.map((t) => toolTitle(t.name)).join(", ")],
    ["Knowledge", plan.knowledgeSourceIds.length ? `${plan.knowledgeSourceIds.length} ${plan.knowledgeSourceIds.length === 1 ? "source" : "sources"}` : ""],
    ["Channels", plan.channels.map((c) => CHANNEL_CAPABILITIES[c].label).join(", ")],
    ["Hand-off", config.escalation.enabled ? "To a person when it cannot help" : "Never"],
  ];
  return (
    <Card className="gap-4 border-primary/40 bg-primary/5 py-4 animate-in fade-in-0 slide-in-from-bottom-1">
      <CardHeader className="px-4">
        <CardTitle className="flex items-center gap-2 text-base">
          <ListChecks className="size-4 text-primary" aria-hidden />
          Plan
        </CardTitle>
        <CardDescription>This is what will be set up. Approve it to fill in the form, or change the description.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 px-4">
        <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 text-sm">
          {rows
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted-foreground">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
        </dl>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={onApprove}>
            <Check aria-hidden />
            Approve plan
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={onRevise}>
            <Pencil aria-hidden />
            Change description
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

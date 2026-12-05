"use client";

import {
  NODE_LABELS,
  validateWorkflow,
  WORKFLOW_GENERATE_STEPS,
  type GeneratedWorkflow,
  type GenerateWorkflow,
  type NodeType,
  type WorkflowGenerateEvent,
  type WorkflowGenerateStep,
} from "@workforce/shared";
import {
  ArrowRight,
  BookOpen,
  CalendarClock,
  CircleCheck,
  LifeBuoy,
  MessageCircleQuestion,
  PenLine,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
  UserPlus,
  Waypoints,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { ChainOfThought, ChainOfThoughtContent, ChainOfThoughtHeader, ChainOfThoughtStep } from "@/components/ai-elements/chain-of-thought";
import { Plan, PlanContent, PlanDescription, PlanFooter, PlanHeader, PlanTitle, PlanTrigger } from "@/components/ai-elements/plan";
import { Task, TaskContent, TaskItem, TaskTrigger } from "@/components/ai-elements/task";
import { allAnswers } from "@/components/employees/describe-answers.ts";
import { DescribeQuestions } from "@/components/employees/describe-questions";
import { StackTrace } from "@/components/stack-trace";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { NODE_ICONS } from "@/components/workflows/meta";
import { useApiStream } from "@/lib/api";

const TEMPLATES: { label: string; icon: LucideIcon; text: string }[] = [
  {
    label: "Lead follow-up",
    icon: UserPlus,
    text: "When a new lead fills in our web form, call them. If they are interested, book a demo and email them a confirmation; if not, note it in the CRM.",
  },
  {
    label: "Booking reminder",
    icon: CalendarClock,
    text: "When a booking is made, wait one day, then call the customer to confirm. If they want to reschedule, hand it to a person.",
  },
  {
    label: "Support escalation",
    icon: LifeBuoy,
    text: "When a support request comes in by webhook, have our support employee answer it. If the customer is still unhappy, hand the conversation to a person.",
  },
];

const STEPS: Record<WorkflowGenerateStep, { label: string; icon: LucideIcon }> = {
  read: { label: "Reading your description", icon: BookOpen },
  outline: { label: "Naming the workflow", icon: PenLine },
  steps: { label: "Drafting the steps", icon: Workflow },
  connections: { label: "Connecting the paths", icon: Waypoints },
  questions: { label: "Noting what to ask you", icon: MessageCircleQuestion },
  check: { label: "Checking against your workspace", icon: ShieldCheck },
};

type StepStatus = "pending" | "active" | "complete";
type Progress = {
  steps: Record<WorkflowGenerateStep, StepStatus>;
  thoughts: string[];
  nodes: NodeType[];
  error?: { message: string; stack?: string };
};
const emptyProgress = (): Progress => ({
  steps: Object.fromEntries(WORKFLOW_GENERATE_STEPS.map((s) => [s, "pending"])) as Progress["steps"],
  thoughts: [],
  nodes: [],
});

/**
 * Drafts a workflow from a plain-language description, live, with follow-up questions; nothing is saved until
 * `onCreate`, which creates it (named `name`, or the draft's own name) and opens the editor.
 */
export function DescribeWorkflow({ workspaceId, onCreate }: { workspaceId: string; onCreate: (draft: GeneratedWorkflow, name: string) => Promise<void> }) {
  const stream = useApiStream();
  const [description, setDescription] = useState("");
  const [draft, setDraft] = useState<GeneratedWorkflow | null>(null);
  const [given, setGiven] = useState<GenerateWorkflow["answers"]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState<Progress | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string>();

  /** A new draft from the description; `round` holds the answers to the questions on screen (skipped ones blank). */
  const generate = async (round: Record<string, string> = {}) => {
    setBusy(true);
    setProgress(emptyProgress());
    setCreateError(undefined);
    // The questions on screen count as asked either way, so they are never asked again.
    const sent = allAnswers(given, draft?.missing ?? [], round);
    let result = null as GeneratedWorkflow | null;
    try {
      await stream<WorkflowGenerateEvent>(`/workspaces/${workspaceId}/workflows/generate/stream`, { description, answers: sent }, (event) => {
        if (event.type === "step") setProgress((p) => p && { ...p, steps: { ...p.steps, [event.step]: event.status === "done" ? "complete" : "active" } });
        else if (event.type === "thought") setProgress((p) => p && { ...p, thoughts: [...p.thoughts, event.text] });
        else if (event.type === "node") setProgress((p) => p && { ...p, nodes: [...p.nodes, event.nodeType] });
        else if (event.type === "done") result = event.draft;
        else setProgress((p) => p && { ...p, error: { message: event.error, ...(event.stack && { stack: event.stack }) } });
      });
    } catch (err) {
      // Refused before the stream opened (limits, permissions, a bad description): no stack, just why.
      setProgress((p) => p && { ...p, error: { message: err instanceof Error ? err.message : "The draft could not be made" } });
    } finally {
      setBusy(false);
    }
    if (!result) return;
    setGiven(sent);
    setAnswers({});
    setDraft(result);
  };

  const create = async () => {
    if (!draft) return;
    setCreating(true);
    setCreateError(undefined);
    try {
      await onCreate(draft, name.trim() || draft.name);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setCreating(false);
    }
  };

  const issues = draft ? validateWorkflow(draft.definition) : [];
  const ready = draft !== null && !busy;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <span className="text-sm text-muted-foreground">Start from an idea</span>
        <div className="flex flex-wrap gap-2">
          {TEMPLATES.map((t) => (
            <Button
              key={t.label}
              type="button"
              size="sm"
              variant={description === t.text ? "secondary" : "outline"}
              disabled={busy}
              onClick={() => {
                setDescription(t.text);
                document.getElementById("describe-workflow")?.focus();
              }}
            >
              <t.icon aria-hidden />
              {t.label}
            </Button>
          ))}
        </div>
      </div>

      <Field>
        <FieldLabel htmlFor="describe-workflow">What should it do?</FieldLabel>
        <Textarea
          id="describe-workflow"
          rows={4}
          maxLength={4000}
          value={description}
          disabled={busy}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="When something happens, what should your AI employees do, and what if it goes one way or the other?"
        />
        <FieldDescription>Say what starts it, who acts, and what happens on each path. Nothing goes live until you publish it.</FieldDescription>
      </Field>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={() => void generate()} disabled={busy || creating || description.trim().length < 10}>
          {busy ? <Spinner /> : <Sparkles />}
          {busy ? "Drafting…" : draft ? "Draft again" : "Draft workflow"}
        </Button>
      </div>

      {progress && (
        <Plan isStreaming={busy} defaultOpen className="gap-4 animate-in fade-in-0 slide-in-from-top-2">
          <PlanHeader>
            <div className="flex flex-col gap-1.5">
              <PlanTitle>{busy ? "Drafting your workflow" : progress.error ? "Drafting failed" : "Draft ready"}</PlanTitle>
              <PlanDescription>
                {busy
                  ? `${STEPS[WORKFLOW_GENERATE_STEPS.find((s) => progress.steps[s] === "active") ?? "read"].label}…`
                  : progress.error
                    ? "Nothing was created."
                    : "Answer the questions or review the steps, then create it."}
              </PlanDescription>
            </div>
            <PlanTrigger />
          </PlanHeader>
          <PlanContent className="flex flex-col gap-4">
            {progress.error && <StackTrace error={progress.error.message} stack={progress.error.stack} />}
            <ChainOfThought defaultOpen>
              <ChainOfThoughtHeader>{busy ? "Working on it" : "What was decided"}</ChainOfThoughtHeader>
              <ChainOfThoughtContent>
                {WORKFLOW_GENERATE_STEPS.map((step) => {
                  // A run that stopped leaves its last step unfinished, not spinning.
                  const status = !busy && progress.steps[step] === "active" ? "pending" : progress.steps[step];
                  return (
                    <ChainOfThoughtStep
                      key={step}
                      icon={STEPS[step].icon}
                      status={status}
                      label={
                        <span className="flex items-center gap-2">
                          {STEPS[step].label}
                          {status === "active" && <Spinner className="size-3" />}
                          {status === "complete" && <CircleCheck className="size-3.5 text-success" aria-label="done" />}
                        </span>
                      }
                    >
                      {step === "outline" && progress.thoughts.length > 0 && (
                        <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
                          {progress.thoughts.map((t) => (
                            <li key={t} className="animate-in fade-in-0 slide-in-from-left-1">
                              {t}
                            </li>
                          ))}
                        </ul>
                      )}
                      {step === "steps" && progress.nodes.length > 0 && (
                        <Task defaultOpen>
                          <TaskTrigger title={progress.nodes.length === 1 ? "1 step" : `${progress.nodes.length} steps`} />
                          <TaskContent>
                            {progress.nodes.map((type, i) => {
                              const Icon = NODE_ICONS[type];
                              return (
                                <TaskItem key={i} className="flex items-center gap-2 animate-in fade-in-0 slide-in-from-left-1">
                                  <Icon className="size-3.5" aria-hidden />
                                  {NODE_LABELS[type]}
                                </TaskItem>
                              );
                            })}
                          </TaskContent>
                        </Task>
                      )}
                    </ChainOfThoughtStep>
                  );
                })}
              </ChainOfThoughtContent>
            </ChainOfThought>
          </PlanContent>
          {ready && draft.missing.length > 0 && (
            <PlanFooter className="flex-col items-stretch border-t animate-in fade-in-0">
              <DescribeQuestions
                key={draft.missing.join("\n")}
                questions={draft.missing}
                answers={answers}
                onAnswer={(question, answer) => setAnswers((a) => ({ ...a, [question]: answer }))}
                onDone={(final) => void generate(final)}
              />
            </PlanFooter>
          )}
        </Plan>
      )}

      {ready && (
        <div className="flex flex-col gap-4 animate-in fade-in-0 slide-in-from-bottom-1">
          <ItemGroup className="gap-2">
            {draft.definition.nodes.map((node, i) => {
              const Icon = NODE_ICONS[node.type];
              const unfinished = issues.some((issue) => issue.nodeId === node.id && issue.severity !== "warning");
              return (
                <Item key={node.id} variant="outline" size="sm" className="animate-in fade-in-0" style={{ animationDelay: `${i * 40}ms`, animationFillMode: "backwards" }}>
                  <ItemMedia variant="icon">
                    <Icon aria-hidden />
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle>{node.name}</ItemTitle>
                    <ItemDescription>{NODE_LABELS[node.type]}</ItemDescription>
                  </ItemContent>
                  {unfinished && <TriangleAlert className="size-4 shrink-0 text-warning" aria-label="Needs settings in the editor" />}
                </Item>
              );
            })}
          </ItemGroup>
          {issues.length > 0 && (
            <Alert>
              <TriangleAlert aria-hidden />
              <AlertTitle>{issues.length === 1 ? "1 thing to finish in the editor" : `${issues.length} things to finish in the editor`}</AlertTitle>
              <AlertDescription>It is created as a draft; the editor shows each step that still needs settings before it can be published.</AlertDescription>
            </Alert>
          )}
          <Field>
            <FieldLabel htmlFor="describe-workflow-name">Name</FieldLabel>
            <Input id="describe-workflow-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={draft.name} maxLength={80} />
          </Field>
          {createError && <p className="text-sm text-destructive">{createError}</p>}
          <div>
            <Button type="button" onClick={() => void create()} disabled={creating}>
              {creating ? <Spinner /> : <ArrowRight />}
              Create and open editor
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

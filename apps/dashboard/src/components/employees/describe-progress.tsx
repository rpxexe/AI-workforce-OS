"use client";

import { GENERATE_STEPS, UPDATE_STEPS, type GenerateStep, type ToolName } from "@workforce/shared";
import {
  BookOpen,
  CircleCheck,
  MessageCircleQuestion,
  MessagesSquare,
  PenLine,
  ShieldCheck,
  SquarePen,
  UserRound,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { ChainOfThought, ChainOfThoughtContent, ChainOfThoughtHeader, ChainOfThoughtStep } from "@/components/ai-elements/chain-of-thought";
import { Plan, PlanContent, PlanDescription, PlanFooter, PlanHeader, PlanTitle, PlanTrigger } from "@/components/ai-elements/plan";
import { Task, TaskContent, TaskItem, TaskTrigger } from "@/components/ai-elements/task";
import { Spinner } from "@/components/ui/spinner";
import { StackTrace } from "@/components/stack-trace";
import { DescribeQuestions } from "./describe-questions";

export type StepStatus = "pending" | "active" | "complete";

/** What the generator has reported so far (GenerateEvent), as the progress view shows it. */
export type DraftProgress = {
  /** An update (only what the answers change) rather than a new draft. */
  updating: boolean;
  steps: Partial<Record<GenerateStep, StepStatus>>;
  thoughts: string[];
  tools: ToolName[];
  /** Why the run failed; `stack` only from a development server. */
  error?: { message: string; stack?: string };
};

export const emptyProgress = (updating: boolean): DraftProgress => ({
  updating,
  steps: Object.fromEntries((updating ? UPDATE_STEPS : GENERATE_STEPS).map((s) => [s, "pending"])),
  thoughts: [],
  tools: [],
});

const STEPS: Record<GenerateStep, { label: string; icon: LucideIcon }> = {
  read: { label: "Reading your description", icon: BookOpen },
  identity: { label: "Choosing a name and role", icon: UserRound },
  instructions: { label: "Writing the instructions", icon: PenLine },
  tools: { label: "Picking tools", icon: Wrench },
  questions: { label: "Noting what to ask you", icon: MessageCircleQuestion },
  check: { label: "Checking against your workspace", icon: ShieldCheck },
  answers: { label: "Reading your answers", icon: MessagesSquare },
  changes: { label: "Changing only what they affect", icon: SquarePen },
};

/** The generator's optional follow-up questions, compact, under the progress. */
export type DraftQuestions = {
  questions: string[];
  answers: Record<string, string>;
  onAnswer: (question: string, answer: string) => void;
  /** Updates the draft with these answers (skipped ones blank). */
  onUpdate: (answers: Record<string, string>) => void;
};

/** The draft being written, step by step, from what the model's answer has really said so far, and its questions. */
export function DescribeProgress({
  progress,
  busy,
  toolTitle,
  ask,
}: {
  progress: DraftProgress;
  busy: boolean;
  toolTitle: (name: string) => string;
  ask: DraftQuestions;
}) {
  const order = progress.updating ? UPDATE_STEPS : GENERATE_STEPS;
  const active = order.find((s) => progress.steps[s] === "active");
  const done = order.every((s) => progress.steps[s] === "complete");
  const title = busy
    ? progress.updating
      ? "Updating your draft"
      : "Drafting your employee"
    : progress.error
      ? progress.updating
        ? "Update failed"
        : "Drafting failed"
      : done
        ? progress.updating
          ? "Draft updated"
          : "Draft ready"
        : "Stopped";
  const thoughtsUnder: GenerateStep = progress.updating ? "changes" : "identity";
  return (
    <Plan isStreaming={busy} defaultOpen className="gap-4 animate-in fade-in-0 slide-in-from-top-2">
      <PlanHeader>
        <div className="flex flex-col gap-1.5">
          <PlanTitle>{title}</PlanTitle>
          <PlanDescription>
            {busy ? `${active ? STEPS[active].label : "Starting"}…` : done && !progress.error ? "Review the form below before creating." : "Nothing was changed."}
          </PlanDescription>
        </div>
        <PlanTrigger />
      </PlanHeader>
      <PlanContent className="flex flex-col gap-4">
        {progress.error && <StackTrace error={progress.error.message} stack={progress.error.stack} />}
        <ChainOfThought defaultOpen>
          <ChainOfThoughtHeader>{busy ? "Working on it" : "What was decided"}</ChainOfThoughtHeader>
          <ChainOfThoughtContent>
            {order.map((step) => {
              const reported = progress.steps[step] ?? "pending";
              // A run that stopped leaves its last step unfinished, not spinning.
              const status = !busy && reported === "active" ? "pending" : reported;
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
                  {step === thoughtsUnder && progress.thoughts.length > 0 && (
                    <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
                      {progress.thoughts.map((t) => (
                        <li key={t} className="animate-in fade-in-0 slide-in-from-left-1">
                          {t}
                        </li>
                      ))}
                    </ul>
                  )}
                  {(step === "tools" || (progress.updating && step === "changes")) && progress.tools.length > 0 && (
                    <Task defaultOpen>
                      <TaskTrigger title={progress.tools.length === 1 ? "1 tool" : `${progress.tools.length} tools`} />
                      <TaskContent>
                        {progress.tools.map((t, i) => (
                          <TaskItem key={t} className="animate-in fade-in-0 slide-in-from-left-1" style={{ animationDelay: `${i * 60}ms`, animationFillMode: "backwards" }}>
                            {toolTitle(t)}
                          </TaskItem>
                        ))}
                      </TaskContent>
                    </Task>
                  )}
                </ChainOfThoughtStep>
              );
            })}
          </ChainOfThoughtContent>
        </ChainOfThought>
      </PlanContent>
      {!busy && ask.questions.length > 0 && (
        <PlanFooter className="flex-col items-stretch border-t animate-in fade-in-0">
          <DescribeQuestions key={ask.questions.join("\n")} questions={ask.questions} answers={ask.answers} onAnswer={ask.onAnswer} onDone={ask.onUpdate} />
        </PlanFooter>
      )}
    </Plan>
  );
}

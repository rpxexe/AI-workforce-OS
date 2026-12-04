"use client";

import { CircleCheck, CircleSlash, CornerDownLeft } from "lucide-react";
import { useState } from "react";
import {
  Confirmation,
  ConfirmationAccepted,
  ConfirmationAction,
  ConfirmationActions,
  ConfirmationRejected,
  ConfirmationRequest,
  ConfirmationTitle,
} from "@/components/ai-elements/confirmation";
import { Input } from "@/components/ui/input";

/**
 * The generator's follow-up questions, one at a time: answer or skip each, and the ones done fold into a line. When
 * the last one is done and anything was answered, `onDone` updates the draft; skipped ones are not asked again.
 */
export function DescribeQuestions({
  questions,
  answers,
  onAnswer,
  onDone,
}: {
  questions: string[];
  answers: Record<string, string>;
  onAnswer: (question: string, answer: string) => void;
  /** The answers as they ended (skipped ones blank). */
  onDone: (answers: Record<string, string>) => void;
}) {
  const [decided, setDecided] = useState<Record<string, boolean>>({});
  const current = questions.findIndex((q) => decided[q] === undefined);

  const decide = (question: string, answered: boolean) => {
    if (!answered) onAnswer(question, "");
    const next = { ...decided, [question]: answered };
    setDecided(next);
    if (questions.every((q) => next[q] !== undefined) && questions.some((q) => next[q]))
      onDone(Object.fromEntries(questions.map((q) => [q, next[q] ? (answers[q] ?? "").trim() : ""])));
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-sm font-medium">
          A few questions <span className="font-normal text-muted-foreground">(optional)</span>
        </p>
        {current >= 0 && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {current + 1} of {questions.length}
          </span>
        )}
      </div>
      {questions.map((question, i) => {
        if (i > current && current >= 0) return null;
        const answered = decided[question];
        const value = answers[question] ?? "";
        return (
          <Confirmation
            key={question}
            approval={{ id: question, approved: answered }}
            state={answered === undefined ? "approval-requested" : "approval-responded"}
            className={answered === undefined ? "animate-in fade-in-0 slide-in-from-bottom-1" : "py-2"}
          >
            <ConfirmationRequest>
              <ConfirmationTitle className="text-sm text-foreground">{question}</ConfirmationTitle>
              <Input
                autoFocus
                className="h-8"
                maxLength={1000}
                placeholder="Your answer"
                value={value}
                onChange={(e) => onAnswer(question, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && value.trim()) decide(question, true);
                }}
              />
            </ConfirmationRequest>
            <ConfirmationAccepted>
              <p className="flex min-w-0 items-center gap-2 text-sm">
                <CircleCheck className="size-4 shrink-0 text-success" aria-hidden />
                <span className="truncate text-muted-foreground">{question}</span>
                <span className="shrink-0 font-medium">{value}</span>
              </p>
            </ConfirmationAccepted>
            <ConfirmationRejected>
              <p className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
                <CircleSlash className="size-4 shrink-0" aria-hidden />
                <span className="truncate">Skipped: {question}</span>
              </p>
            </ConfirmationRejected>
            <ConfirmationActions>
              <ConfirmationAction variant="ghost" onClick={() => decide(question, false)}>
                Skip
              </ConfirmationAction>
              <ConfirmationAction onClick={() => decide(question, true)} disabled={!value.trim()}>
                Answer
                <CornerDownLeft aria-hidden />
              </ConfirmationAction>
            </ConfirmationActions>
          </Confirmation>
        );
      })}
    </div>
  );
}

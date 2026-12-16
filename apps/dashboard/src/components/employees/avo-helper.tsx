"use client";

import type { EmployeeConfig, EvaluationRecord } from "@workforce/shared";
import { Sparkles, TriangleAlert } from "lucide-react";
import { useEffect, useRef } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useApiQuery } from "@/lib/api";
import { openAvo, registerAvoEditor, touchAvoDraft } from "@/lib/avo-editor";

/** A failed simulation to fix, passed to the editor through its URL (`?fix=caseId:conversationId&case=name`). */
export type AvoFocus = { caseId: string; conversationId: string; name: string };

/**
 * Avo in the employee editor: lets Avo read the form and fill it (Apply), offers "Ask Avo to improve", and shows the
 * employee's recent failed checks with "Ask Avo to fix". Opening with `focus` asks Avo about that simulation at once.
 */
export function AvoHelper({
  workspaceId,
  employeeId,
  form,
  apply,
  focus,
}: {
  workspaceId: string;
  employeeId: string;
  form: EmployeeConfig;
  apply: (patch: Partial<EmployeeConfig>) => void;
  focus?: AvoFocus;
}) {
  const failures = useApiQuery<EvaluationRecord[]>(`/workspaces/${workspaceId}/evaluations?failed=true&employeeId=${employeeId}&days=30`);
  const latest = useRef(form);
  const applyRef = useRef(apply);
  // Before the touch below: it makes Avo read the draft again.
  useEffect(() => {
    latest.current = form;
    applyRef.current = apply;
  });
  useEffect(touchAvoDraft, [form]);
  const failed = failures.data ?? [];
  const hasFailures = failed.length > 0;

  useEffect(
    () =>
      registerAvoEditor({
        id: employeeId,
        draft: () => latest.current,
        apply: (changes) => applyRef.current(Object.fromEntries(changes.map((c) => [c.field, c.value])) as Partial<EmployeeConfig>),
        hasFailures,
      }),
    [employeeId, hasFailures],
  );
  const asked = useRef(false);
  useEffect(() => {
    if (!focus || asked.current) return;
    asked.current = true;
    openAvo({ question: `Fix this failed simulation: ${focus.name}`, focus: { caseId: focus.caseId, conversationId: focus.conversationId } });
  }, [focus]);

  const first = failed[0]?.results.find((r) => r.passed === false);
  const quote = first?.findings.find((f) => f.quote)?.quote;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <Button type="button" variant="outline" size="sm" onClick={() => openAvo()}>
          <Sparkles />
          Ask Avo to improve
        </Button>
      </div>
      {hasFailures && first && (
        <Alert className="border-warning/40 bg-warning/10 *:[svg]:text-warning">
          <TriangleAlert />
          <AlertTitle>
            {failed.length} failed {failed.length === 1 ? "check" : "checks"} in the last 30 days · {first.evaluatorName}
          </AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-2">
            {quote ? <span>“{quote}”</span> : <span>{first.reason}</span>}
            <Button type="button" size="sm" variant="outline" onClick={() => openAvo({ question: "Fix the latest failures" })}>
              Ask Avo to fix
            </Button>
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}

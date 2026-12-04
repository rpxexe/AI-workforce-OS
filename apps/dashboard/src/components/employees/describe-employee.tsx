"use client";

import { CHANNEL_CAPABILITIES, type GenerateEmployee, type GeneratedEmployee, type ToolInfo } from "@workforce/shared";
import { Sparkles, X } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useApi, useApiQuery } from "@/lib/api";
import { allAnswers } from "./describe-answers.ts";

/**
 * Drafts an employee from a plain-language description; nothing is saved yet. The page owns the draft:
 * `onDraft` hands it a new one (which refills the form), `onChange` a trimmed one (a suggestion removed).
 */
export function DescribeEmployee({
  workspaceId,
  draft,
  onDraft,
  onChange,
}: {
  workspaceId: string;
  draft: GeneratedEmployee | null;
  onDraft: (draft: GeneratedEmployee) => void;
  onChange: (draft: GeneratedEmployee) => void;
}) {
  const api = useApi();
  const catalog = useApiQuery<ToolInfo[]>(`/workspaces/${workspaceId}/tools`);
  const [description, setDescription] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  // Every earlier round's answers, sent again each time so addresses the owner gave keep counting.
  const [given, setGiven] = useState<GenerateEmployee["answers"]>([]);
  const [busy, setBusy] = useState(false);

  const generate = async (withAnswers: boolean) => {
    setBusy(true);
    const sent = withAnswers ? allAnswers(given, answers) : given;
    try {
      const result = await api<GeneratedEmployee>(`/workspaces/${workspaceId}/employees/generate`, {
        method: "POST",
        body: { description, answers: sent, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
        toast: "Draft ready. Check it below before creating.",
      });
      setGiven(sent);
      setAnswers({});
      onDraft(result);
    } catch {
      // The api helper already showed the error.
    } finally {
      setBusy(false);
    }
  };

  const toolTitle = (name: string) => catalog.data?.find((t) => t.name === name)?.title ?? name;
  const answered = draft?.missing.some((q) => (answers[q] ?? "").trim() !== "") ?? false;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Describe your employee</CardTitle>
        <CardDescription>Say what they should do in plain words. We draft the form below; you review it before anything is created.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Field>
          <FieldLabel htmlFor="describe-employee">Description</FieldLabel>
          <Textarea
            id="describe-employee"
            rows={4}
            maxLength={4000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="A friendly receptionist for my dental clinic in Pune who books appointments and answers in Hindi and English"
          />
        </Field>
        <div>
          <Button type="button" onClick={() => void generate(false)} disabled={busy || description.trim().length < 10}>
            {busy ? <Spinner /> : <Sparkles />}
            {draft ? "Generate again" : "Generate"}
          </Button>
        </div>

        {draft && draft.missing.length > 0 && (
          <Alert>
            <AlertTitle>A few questions</AlertTitle>
            <AlertDescription>
              <FieldGroup className="mt-2 gap-3">
                {draft.missing.map((question, i) => (
                  <Field key={question}>
                    <FieldLabel htmlFor={`describe-answer-${i}`}>{question}</FieldLabel>
                    <Textarea
                      id={`describe-answer-${i}`}
                      rows={2}
                      maxLength={1000}
                      value={answers[question] ?? ""}
                      onChange={(e) => setAnswers((a) => ({ ...a, [question]: e.target.value }))}
                    />
                  </Field>
                ))}
                <div>
                  <Button type="button" variant="outline" onClick={() => void generate(true)} disabled={busy || !answered}>
                    {busy && <Spinner />}
                    Regenerate with answers
                  </Button>
                </div>
              </FieldGroup>
            </AlertDescription>
          </Alert>
        )}

        {draft && (draft.tools.length > 0 || draft.knowledgeSourceIds.length > 0 || draft.channels.length > 0) && (
          <div className="flex flex-col gap-2 text-sm">
            {draft.tools.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">Tools added on create:</span>
                {draft.tools.map((t) => (
                  <Badge key={t.name} variant="secondary" className="gap-0.5 pr-0.5">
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

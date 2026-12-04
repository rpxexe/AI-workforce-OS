"use client";

import {
  CHANNEL_CAPABILITIES,
  type EmployeeConfig,
  type GenerateEmployee,
  type GenerateEvent,
  type GeneratedEmployee,
  type KnowledgeSourcePage,
  type PhoneNumberInfo,
  type ProviderSettings,
  type ToolInfo,
} from "@workforce/shared";
import { Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Kbd } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useApiQuery, useApiStream } from "@/lib/api";
import { cn } from "@/lib/utils";
import { allAnswers } from "./describe-answers.ts";
import { describeExamples, isIndianZone } from "./describe-examples.ts";
import { DescribeProgress, emptyProgress, type DraftProgress } from "./describe-progress";

/** Characters typed per tick, the tick, and how long a typed example stays before the next one. */
const TYPE_STEP = 2;
const TYPE_MS = 35;
const HOLD_MS = 3000;
const REDUCED_HOLD_MS = 5000;

/**
 * Cycles through `examples`, typing each one out (shown in full at once with reduced motion). `example` is the whole
 * current one, which Tab accepts; `shown` is what has been typed. Paused while `running` is false.
 */
function useRotatingExample(examples: string[], running: boolean) {
  // The first example starts in full, so the box never renders empty (and the server's render matches).
  const [state, setState] = useState({ index: 0, chars: Number.POSITIVE_INFINITY });
  const example = examples.length > 0 ? examples[state.index % examples.length]! : "";
  useEffect(() => {
    if (!running || examples.length < 2) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      const next = setTimeout(() => setState((s) => ({ index: s.index + 1, chars: Number.POSITIVE_INFINITY })), REDUCED_HOLD_MS);
      return () => clearTimeout(next);
    }
    const typing = setInterval(() => setState((s) => (s.chars >= example.length ? s : { ...s, chars: s.chars + TYPE_STEP })), TYPE_MS);
    const remaining = Math.max(0, example.length - Math.min(state.chars, example.length));
    const next = setTimeout(() => setState((s) => ({ index: s.index + 1, chars: 0 })), (remaining / TYPE_STEP) * TYPE_MS + HOLD_MS);
    return () => {
      clearInterval(typing);
      clearTimeout(next);
    };
    // Restarts per example; `state.chars` is read once to time the hold of a half-typed example after a pause.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, example, examples.length]);
  return { example, shown: example.slice(0, state.chars) };
}

/** Examples that fit what the workspace already has: its knowledge, phone numbers, WhatsApp, region. */
function useWorkspaceExamples(workspaceId: string) {
  const sources = useApiQuery<KnowledgeSourcePage>(`/workspaces/${workspaceId}/knowledge/sources?limit=2`);
  const numbers = useApiQuery<PhoneNumberInfo[]>(`/workspaces/${workspaceId}/phone-numbers`);
  const providers = useApiQuery<ProviderSettings>("/providers/settings");
  const names = (sources.data?.data ?? []).map((s) => s.name).join("\n");
  const phone = (numbers.data?.length ?? 0) > 0;
  const whatsapp =
    (providers.data?.platform.messaging.length ?? 0) > 0 || (providers.data?.connections ?? []).some((c) => c.providerType === "messaging" && c.status === "active");
  return useMemo(
    () => describeExamples({ sources: names ? names.split("\n") : [], phone, whatsapp, india: isIndianZone(Intl.DateTimeFormat().resolvedOptions().timeZone) }),
    [names, phone, whatsapp],
  );
}

/**
 * Drafts an employee from a plain-language description; nothing is saved yet. The page owns the draft:
 * `onDraft` hands it a new one (which refills the form) or an update (`changed` set: only those fields change),
 * `onChange` a trimmed one (a suggestion removed). `currentConfig` is the form as the admin has it now.
 */
export function DescribeEmployee({
  workspaceId,
  draft,
  currentConfig,
  onDraft,
  onChange,
}: {
  workspaceId: string;
  draft: GeneratedEmployee | null;
  currentConfig: () => EmployeeConfig;
  onDraft: (draft: GeneratedEmployee) => void;
  onChange: (draft: GeneratedEmployee) => void;
}) {
  const stream = useApiStream();
  const catalog = useApiQuery<ToolInfo[]>(`/workspaces/${workspaceId}/tools`);
  const [description, setDescription] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  // Every earlier round's answers, sent again each time so addresses the owner gave keep counting.
  const [given, setGiven] = useState<GenerateEmployee["answers"]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<DraftProgress | null>(null);
  const examples = useWorkspaceExamples(workspaceId);
  const { example, shown } = useRotatingExample(examples, description === "" && !busy);

  /** A new draft from the description, or (`update`) the current one changed only where the answers say. */
  const generate = async (update: boolean, final: Record<string, string> = answers) => {
    const updating = update && draft !== null;
    setBusy(true);
    setProgress(emptyProgress(updating));
    // The questions on screen count as asked either way: skipped ones go back as blanks, so they are not asked again.
    const sent = allAnswers(given, draft?.missing ?? [], update ? final : {});
    const base = updating ? { config: currentConfig(), tools: draft.tools, knowledgeSourceIds: draft.knowledgeSourceIds, channels: draft.channels } : undefined;
    let result = null as GeneratedEmployee | null;
    try {
      await stream<GenerateEvent>(
        `/workspaces/${workspaceId}/employees/generate/stream`,
        { description, answers: sent, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(base && { base }) },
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
    onDraft(result);
    if (!result.changed) toast.success("Draft ready. Check it below before creating.");
    else if (result.changed.length > 0) toast.success("Draft updated", { description: "Only what your answers were about changed; your edits stayed." });
    else toast.info("Your answers did not change the draft");
  };

  const toolTitle = (name: string) => catalog.data?.find((t) => t.name === name)?.title ?? name;
  const questions = draft?.missing ?? [];

  return (
    <Card className={cn("transition-shadow duration-500", busy && "shadow-lg ring-2 ring-primary/30")}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Sparkles className={cn("size-4 text-primary", busy && "animate-pulse")} aria-hidden />
          Describe your employee
        </CardTitle>
        <CardDescription>Say what they should do in plain words. We draft the form below; you review it before anything is created.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Field>
          <FieldLabel htmlFor="describe-employee">Description</FieldLabel>
          <div className="relative">
            <Textarea
              id="describe-employee"
              rows={4}
              maxLength={4000}
              value={description}
              disabled={busy}
              onChange={(e) => setDescription(e.target.value)}
              onKeyDown={(e) => {
                // Tab takes the example shown; once something is typed, Tab moves focus as usual.
                if (e.key === "Tab" && !e.shiftKey && description === "" && example) {
                  e.preventDefault();
                  setDescription(example);
                }
              }}
              placeholder={shown}
              aria-describedby="describe-employee-hint"
              className="pb-8"
            />
            {description === "" && example && (
              <span id="describe-employee-hint" className="pointer-events-none absolute right-2 bottom-2 flex items-center gap-1.5 text-xs text-muted-foreground animate-in fade-in-0">
                <Kbd>Tab</Kbd> to use this example
              </span>
            )}
          </div>
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" onClick={() => void generate(false)} disabled={busy || description.trim().length < 10}>
            {busy ? <Spinner /> : <Sparkles />}
            {busy ? "Drafting…" : draft ? "Generate again" : "Generate"}
          </Button>
        </div>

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

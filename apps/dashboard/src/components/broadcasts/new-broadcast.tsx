"use client";

import {
  MAX_DATA_KEYS,
  normalizePhone,
  TEMPLATE_CATEGORIES,
  type BroadcastCreated,
  type BroadcastEstimate,
  type BroadcastSkipReason,
  type EmployeeSummary,
  type TemplateCategory,
} from "@workforce/shared";
import { Rocket } from "lucide-react";
import { useState } from "react";
import { readSheet } from "@/components/calls/sheet-import";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { useApi, useApiQuery } from "@/lib/api";
import { fillPreview, type Mapping } from "./mapping";

const MAX_ROWS = 10_000;
const PREVIEWS = 3;
/** What the templates route returns for one template (the API's ProviderTemplate). */
type Template = { name: string; language: string; category: TemplateCategory | null; body: string; variables: number; contentSid?: string };
type Source = { kind: "column"; index: number } | { kind: "text"; text: string };
type Step = "setup" | "variables" | "review";
const SKIP_LABEL: Record<BroadcastSkipReason, string> = { invalid_number: "invalid numbers", opted_out: "opted out", duplicate: "duplicates" };
const keyOf = (index: number) => `c${index}`; // a column's key in the recipient data (unique, never a reserved name)

/** Pick the employee and template, upload the numbers, map the template variables, check three previews and the cost, launch. */
export function NewBroadcast({ workspaceId, open, onClose, onCreated }: { workspaceId: string; open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const api = useApi();
  const base = `/workspaces/${workspaceId}`;
  const employees = useApiQuery<EmployeeSummary[]>(open ? `${base}/employees` : null);
  const [step, setStep] = useState<Step>("setup");
  const [employeeId, setEmployeeId] = useState<string>();
  const [name, setName] = useState("");
  const [countryCode, setCountryCode] = useState("+91");
  const [rows, setRows] = useState<string[][]>([]);
  const [fileError, setFileError] = useState<string>();
  const [picked, setPicked] = useState<string>(); // "name|language" of a listed template
  const [manual, setManual] = useState({ name: "", language: "en", category: "utility" as TemplateCategory, variables: "0" });
  const [sources, setSources] = useState<Source[]>([]);
  const [phoneColumn, setPhoneColumn] = useState<number>();
  const [estimate, setEstimate] = useState<BroadcastEstimate | null>(null);
  const [busy, setBusy] = useState(false);
  const [estimateError, setEstimateError] = useState<string>();
  const [createError, setCreateError] = useState<string>();
  const [created, setCreated] = useState<BroadcastCreated>(); // the draft made by a launch that then failed; dropped when the user goes back to edit

  const templates = useApiQuery<Template[] | null>(open && employeeId ? `${base}/broadcasts/templates?employeeId=${employeeId}` : null);
  const listed = templates.data ?? null;
  const template = listed?.find((t) => `${t.name}|${t.language}` === picked);
  const manualEntry = !listed; // not listed (the provider cannot, or failed): the user types it
  const category: TemplateCategory | null = manualEntry ? manual.category : (template?.category ?? null);
  const variableCount = manualEntry ? Math.min(10, Math.max(0, Number(manual.variables) || 0)) : (template?.variables ?? 0);
  const body = manualEntry ? Array.from({ length: variableCount }, (_, i) => `{{${i + 1}}}`).join(" · ") : (template?.body ?? "");
  const header = rows[0] ?? [];
  const data = rows.slice(1, MAX_ROWS + 1);

  const cell = (r: string[], i: number | undefined) => (i === undefined ? "" : (r[i] ?? "").trim());
  const filled = Array.from({ length: variableCount }, (_, i) => sources[i] ?? { kind: "text" as const, text: "" });
  const usedColumns = [...new Set(filled.flatMap((s) => (s.kind === "column" ? [s.index] : [])))];
  const mapping: Mapping[] = filled.map((s) => (s.kind === "column" ? { column: keyOf(s.index) } : { text: s.text }));
  const rowOf = (r: string[]) => Object.fromEntries(usedColumns.map((c) => [keyOf(c), cell(r, c)] as const).filter(([, v]) => v !== ""));
  const phones = data.map((r) => cell(r, phoneColumn));
  const mappingValid = usedColumns.length <= MAX_DATA_KEYS && filled.every((s) => (s.kind === "column" ? true : s.text.trim() !== ""));
  const setupValid =
    !!employeeId && name.trim() !== "" && rows.length > 1 && /^\+[1-9]\d{0,3}$/.test(countryCode) &&
    (manualEntry ? manual.name.trim() !== "" && manual.language.trim().length >= 2 : !!template && category !== null);

  // A provider that lists templates may return one without a category: the user picks it.
  const [pickedCategory, setPickedCategory] = useState<TemplateCategory>("utility");
  const effectiveCategory = category ?? pickedCategory;

  const setSource = (i: number, s: Source) => setSources(Object.assign([...filled], { [i]: s }));

  const reset = () => {
    setStep("setup");
    setRows([]);
    setFileError(undefined);
    setName("");
    setPicked(undefined);
    setSources([]);
    setPhoneColumn(undefined);
    setEstimate(null);
    setEstimateError(undefined);
    setCreateError(undefined);
    setCreated(undefined);
    setCountryCode("+91");
    setManual({ name: "", language: "en", category: "utility", variables: "0" });
    setPickedCategory("utility");
    setEmployeeId(undefined);
  };
  const close = () => {
    reset();
    onClose();
  };

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    setFileError(undefined);
    try {
      const sheet = await readSheet(file);
      if (sheet.length < 2) throw new Error("The sheet needs a header row and at least one number.");
      if (sheet.length - 1 > MAX_ROWS) throw new Error(`A broadcast takes at most ${MAX_ROWS.toLocaleString()} numbers; this sheet has ${(sheet.length - 1).toLocaleString()}.`);
      setRows(sheet);
      const guess = sheet[0]!.findIndex((h) => /phone|mobile|number|whatsapp|cell|contact/i.test(h));
      setPhoneColumn(guess >= 0 ? guess : undefined);
      setName((n) => n || file.name.replace(/\.[^.]+$/, ""));
    } catch (err) {
      setRows([]);
      setFileError(err instanceof Error ? err.message : "This file could not be read. Save it as .xlsx or .csv and try again.");
    }
  };

  const toReview = async () => {
    setBusy(true);
    setEstimate(null);
    setEstimateError(undefined);
    setStep("review");
    try {
      setEstimate(await api<BroadcastEstimate>(`${base}/broadcasts/estimate`, { method: "POST", body: { employeeId, phones, category: effectiveCategory, defaultCountryCode: countryCode }, toast: false }));
    } catch (err) {
      setEstimateError(err instanceof Error ? err.message : "The cost could not be estimated.");
    } finally {
      setBusy(false);
    }
  };

  const launch = async () => {
    setBusy(true);
    setCreateError(undefined);
    try {
      // Made as a draft first so the skipped counts can be shown; launched with the second call.
      let made = created;
      if (!made) {
        try {
          made = await api<BroadcastCreated>(`${base}/broadcasts`, {
          method: "POST",
          body: {
            employeeId,
            name: name.trim(),
            template: manualEntry
              ? { name: manual.name.trim(), language: manual.language.trim(), category: manual.category }
              : { name: template!.name, language: template!.language, category: effectiveCategory, ...(template!.contentSid && { contentSid: template!.contentSid }) },
            mapping,
            recipients: data.map((r, i) => ({ phone: phones[i]!, data: rowOf(r) })),
            defaultCountryCode: countryCode,
          },
          toast: false,
        });
        } catch (err) {
          setCreateError(err instanceof Error ? err.message : "The broadcast could not be created.");
          return;
        }
      }
      setCreated(made);
      await api(`${base}/broadcasts/${made.id}/launch`, { method: "POST", toast: { loading: "Launching…", success: "Broadcast launched" } });
      reset();
      onCreated(made.id);
    } catch {
      // The toast in useApi says why; a created draft stays in the list.
    } finally {
      setBusy(false);
    }
  };

  const skippedCounts = created ? created.skipped.reduce<Partial<Record<BroadcastSkipReason, number>>>((a, s) => ({ ...a, [s.skipReason]: (a[s.skipReason] ?? 0) + 1 }), {}) : null;
  // Counted here (same rules as the server's first two checks) so the review can show them before launch.
  const seen = new Set<string>();
  const local = { invalid_number: 0, duplicate: 0 };
  for (const p of phones) {
    const n = normalizePhone(p, countryCode);
    if (!n) local.invalid_number++;
    else if (seen.has(n)) local.duplicate++;
    else seen.add(n);
  }
  const counts: Record<BroadcastSkipReason, number> = { opted_out: 0, ...local, ...skippedCounts };
  const live = (employees.data ?? []).filter((e) => e.status === "ACTIVE" && e.publishedVersion !== null);

  return (
    <Sheet open={open} onOpenChange={(o) => !o && close()}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>New broadcast</SheetTitle>
          <SheetDescription>
            {step === "setup" ? "Choose the employee, the approved template and the people to message." : step === "variables" ? "Fill the template's variables." : "Check the messages and the cost before sending."}
          </SheetDescription>
        </SheetHeader>

        <ScrollArea className="min-h-0 flex-1 px-4">
          {step === "setup" && (
            <FieldGroup className="pb-4">
              <Field>
                <FieldLabel htmlFor="bc-employee">Sent by</FieldLabel>
                <Select value={employeeId} onValueChange={(v) => { setEmployeeId(v); setPicked(undefined); setSources([]); }}>
                  <SelectTrigger id="bc-employee" className="w-full">
                    <SelectValue placeholder="Pick an employee with a WhatsApp number" />
                  </SelectTrigger>
                  <SelectContent>
                    {live.map((e) => (
                      <SelectItem key={e.id} value={e.id}>
                        {e.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              {employeeId && templates.error && (
                <Alert variant="destructive">
                  <AlertDescription>{templates.error.message} Type the template&apos;s details below instead.</AlertDescription>
                </Alert>
              )}
              {employeeId && templates.data === undefined && !templates.error && <Spinner aria-label="Loading templates" />}
              {employeeId && !manualEntry && (
                <Field>
                  <FieldLabel htmlFor="bc-template">Template</FieldLabel>
                  <Select value={picked} onValueChange={(v) => { setPicked(v); setSources([]); }}>
                    <SelectTrigger id="bc-template" className="w-full">
                      <SelectValue placeholder="Pick an approved template" />
                    </SelectTrigger>
                    <SelectContent>
                      {listed!.map((t) => (
                        <SelectItem key={`${t.name}|${t.language}`} value={`${t.name}|${t.language}`}>
                          {t.name} ({t.language})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {template && <FieldDescription className="whitespace-pre-wrap">{template.body}</FieldDescription>}
                </Field>
              )}
              {employeeId && manualEntry && (!!templates.error || templates.data === null) && (
                <>
                  {templates.data === null && <FieldDescription>This provider cannot list templates: type the approved template&apos;s details.</FieldDescription>}
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="bc-tname">Template name</FieldLabel>
                      <Input id="bc-tname" value={manual.name} onChange={(e) => setManual({ ...manual, name: e.target.value })} className="font-mono" />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="bc-tlang">Language</FieldLabel>
                      <Input id="bc-tlang" value={manual.language} onChange={(e) => setManual({ ...manual, language: e.target.value })} className="font-mono" />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="bc-tcat">Category</FieldLabel>
                      <Select value={manual.category} onValueChange={(v) => setManual({ ...manual, category: v as TemplateCategory })}>
                        <SelectTrigger id="bc-tcat" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {TEMPLATE_CATEGORIES.map((c) => (
                            <SelectItem key={c} value={c} className="capitalize">
                              {c}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="bc-tvars">Variables ({"{{1}}"}, {"{{2}}"}...)</FieldLabel>
                      <Input id="bc-tvars" type="number" min={0} max={10} value={manual.variables} onChange={(e) => setManual({ ...manual, variables: e.target.value })} />
                    </Field>
                  </div>
                </>
              )}
              {template && !template.category && (
                <Field>
                  <FieldLabel htmlFor="bc-cat">Category</FieldLabel>
                  <Select value={pickedCategory} onValueChange={(v) => setPickedCategory(v as TemplateCategory)}>
                    <SelectTrigger id="bc-cat" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {TEMPLATE_CATEGORIES.map((c) => (
                        <SelectItem key={c} value={c} className="capitalize">
                          {c}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription>The provider did not say; it sets the price.</FieldDescription>
                </Field>
              )}
              <Field>
                <FieldLabel htmlFor="bc-file">Numbers</FieldLabel>
                <Input id="bc-file" type="file" accept=".xlsx,.csv" onChange={(e) => void pickFile(e.target.files?.[0])} />
                <FieldDescription>{rows.length > 1 ? `${(rows.length - 1).toLocaleString()} rows found.` : "An .xlsx or .csv with a header row and a phone column."}</FieldDescription>
                {fileError && <p className="text-sm text-destructive">{fileError}</p>}
              </Field>
              {rows.length > 1 && (
                <Field>
                  <FieldLabel htmlFor="bc-phone">Phone column</FieldLabel>
                  <Select value={phoneColumn === undefined ? undefined : String(phoneColumn)} onValueChange={(v) => setPhoneColumn(Number(v))}>
                    <SelectTrigger id="bc-phone" className="w-full">
                      <SelectValue placeholder="Pick the column" />
                    </SelectTrigger>
                    <SelectContent>
                      {header.map((h, i) => (
                        <SelectItem key={i} value={String(i)}>
                          {h || `Column ${i + 1}`}
                          {data[0]?.[i] ? ` (e.g. ${data[0][i]})` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="bc-name">Broadcast name</FieldLabel>
                  <Input id="bc-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="December offer" />
                </Field>
                <Field>
                  <FieldLabel htmlFor="bc-country">Country code for local numbers</FieldLabel>
                  <Input id="bc-country" value={countryCode} onChange={(e) => setCountryCode(e.target.value.trim())} maxLength={5} className="font-mono" />
                </Field>
              </div>
            </FieldGroup>
          )}

          {step === "variables" && (
            <FieldGroup className="pb-4">
              {body && manualEntry === false && <p className="whitespace-pre-wrap rounded-md border p-3 text-sm">{body}</p>}
              {variableCount === 0 && <FieldDescription>This template has no variables.</FieldDescription>}
              {filled.map((s, i) => (
                <Field key={i} orientation="horizontal">
                  <FieldLabel htmlFor={`bc-var-${i}`} className="w-16 font-mono">{`{{${i + 1}}}`}</FieldLabel>
                  <Select
                    value={s.kind === "column" ? String(s.index) : "text"}
                    onValueChange={(v) => setSource(i, v === "text" ? { kind: "text", text: "" } : { kind: "column", index: Number(v) })}
                  >
                    <SelectTrigger id={`bc-var-${i}`} className="w-48 shrink-0">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="text">Fixed text</SelectItem>
                      {header.map((h, c) => (
                        <SelectItem key={c} value={String(c)}>
                          Column: {h || `${c + 1}`}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {s.kind === "text" && (
                    <Input
                      aria-label={`Text for variable ${i + 1}`}
                      value={s.text}
                      maxLength={300}
                      onChange={(e) => setSource(i, { kind: "text", text: e.target.value })}
                    />
                  )}
                </Field>
              ))}
              {usedColumns.length > MAX_DATA_KEYS && <p className="text-sm text-destructive">Use at most {MAX_DATA_KEYS} different columns.</p>}
            </FieldGroup>
          )}

          {step === "review" && (
            <div className="flex flex-col gap-3 pb-4">
              <div className="flex flex-wrap gap-2 text-sm">
                <Badge variant="outline">{(data.length - counts.invalid_number - counts.duplicate - counts.opted_out).toLocaleString()} to send</Badge>
                {(Object.keys(SKIP_LABEL) as BroadcastSkipReason[]).map((k) => (
                  <Badge key={k} variant="outline">{counts[k]} {SKIP_LABEL[k]}</Badge>
                ))}
              </div>
              {!skippedCounts && <FieldDescription>Opted-out numbers are found when the broadcast is made and skipped.</FieldDescription>}
              {data.slice(0, PREVIEWS).map((r, i) => (
                <Card key={i} className="py-3">
                  <CardContent className="flex flex-col gap-1">
                    <span className="font-mono text-xs text-muted-foreground">{normalizePhone(phones[i]!, countryCode) ?? `${phones[i]} (invalid)`}</span>
                    <p className="whitespace-pre-wrap text-sm">{fillPreview(body, mapping, rowOf(r))}</p>
                  </CardContent>
                </Card>
              ))}
              {estimateError && (
                <Alert variant="destructive">
                  <AlertDescription className="flex items-center justify-between gap-3">
                    {estimateError}
                    <Button variant="outline" size="sm" onClick={() => void toReview()} disabled={busy}>
                      Retry
                    </Button>
                  </AlertDescription>
                </Alert>
              )}
              {createError && (
                <Alert variant="destructive">
                  <AlertDescription>{createError}</AlertDescription>
                </Alert>
              )}
              {estimate ? (
                <div className="flex flex-col gap-1 text-sm">
                  <p>
                    {estimate.billed ? "Estimated cost" : "Estimated cost (Meta bills you directly)"}: about ${estimate.costUsd.toFixed(2)} for {estimate.recipients.toLocaleString()} numbers.
                  </p>
                  <ul className="text-muted-foreground">
                    {estimate.byCountry.map((c) => (
                      <li key={c.code} className="tabular-nums">
                        +{c.code === "other" ? "other countries" : c.code}: {c.count.toLocaleString()} numbers, ${c.usd.toFixed(2)}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                busy && <Spinner aria-label="Estimating" />
              )}
              <Alert>
                <AlertDescription>Messages go out within the number&apos;s daily limit and pause if WhatsApp reports a quality problem. Only message people who agreed to hear from you.</AlertDescription>
              </Alert>
            </div>
          )}
        </ScrollArea>

        <SheetFooter className="flex-row justify-between border-t">
          {step === "setup" ? (
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
          ) : (
            <Button variant="ghost" onClick={() => {
                setCreated(undefined);
                setStep(step === "review" ? "variables" : "setup");
              }}
              disabled={busy}>
              Back
            </Button>
          )}
          {step === "setup" && (
            <Button onClick={() => setStep("variables")} disabled={!setupValid || phoneColumn === undefined}>
              Next
            </Button>
          )}
          {step === "variables" && (
            <Button onClick={() => void toReview()} disabled={!mappingValid}>
              Preview
            </Button>
          )}
          {step === "review" && (
            <Button onClick={() => void launch()} disabled={busy || !estimate}>
              <Rocket aria-hidden /> {created ? "Retry launch" : "Launch broadcast"}
            </Button>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

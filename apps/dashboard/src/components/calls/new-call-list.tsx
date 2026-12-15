"use client";

import {
  DAYS,
  dataKeyOf,
  MAX_DATA_KEYS,
  normalizePhone,
  type CallListDetail,
  type CallListEstimate,
  type CallListPreview,
  type CallListRow,
  type EmployeeSummary,
  type PhoneNumberInfo,
  type WorkingHours,
} from "@workforce/shared";
import { ChevronDown, FileSpreadsheet, Scale } from "lucide-react";
import { useState } from "react";
import { SwitchRow } from "@/components/employees/employee-channels";
import { WorkingHoursEditor } from "@/components/employees/working-hours-editor";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useApi, useApiQuery } from "@/lib/api";
import { guessColumns, readSheet, type ColumnMap } from "./sheet-import";

const MAX_ROWS = 5000;
const PREVIEW_ROWS = 200;
const NONE = "none";
const CUSTOM = "custom";
const WAITS = [["15", "15 minutes"], ["60", "1 hour"], ["240", "4 hours"], ["1440", "24 hours"]] as const;
const LADDER = "ladder";
const LADDER_MINUTES = [60, 240, 1440];
/** An optional whole number from a text box: "" is null, anything else must be in range. */
const optionalInt = (v: string, min: number, max: number) => (v.trim() === "" ? null : Number.isInteger(Number(v)) && Number(v) >= min && Number(v) <= max ? Number(v) : undefined);
const FIELDS: { key: keyof ColumnMap; label: string; required?: boolean }[] = [
  { key: "phone", label: "Phone", required: true },
  { key: "name", label: "Name" },
  { key: "location", label: "Location" },
  { key: "budget", label: "Budget" },
];
type Step = "file" | "columns" | "preview";
type Flag = "called_before" | "duplicate" | "invalid_number" | null;

/** Upload a lead sheet, match its columns, check the preview, then save the list (and start it). */
export function NewCallList({ workspaceId, open, onClose, onCreated }: { workspaceId: string; open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const api = useApi();
  const base = `/workspaces/${workspaceId}`;
  const employees = useApiQuery<EmployeeSummary[]>(open ? `${base}/employees` : null);
  const numbers = useApiQuery<PhoneNumberInfo[]>(open ? `${base}/phone-numbers` : null);
  const [step, setStep] = useState<Step>("file");
  const [rows, setRows] = useState<string[][]>([]);
  const [fileError, setFileError] = useState<string>();
  const [source, setSource] = useState<"file" | "sheet">("file");
  const [sheetUrl, setSheetUrl] = useState("");
  const [name, setName] = useState("");
  const [employeeId, setEmployeeId] = useState<string>();
  const [off, setOff] = useState<string[]>([]); // the employee's numbers left unchecked
  const [attempts, setAttempts] = useState("1");
  const [wait, setWait] = useState("60");
  const [customWait, setCustomWait] = useState("30");
  const [maxConcurrent, setMaxConcurrent] = useState("1");
  const [skip, setSkip] = useState(true);
  const [ownWindow, setOwnWindow] = useState<WorkingHours | null>(null); // null: the employee's working hours
  const [countryCode, setCountryCode] = useState("+91");
  const [columns, setColumns] = useState<ColumnMap>({});
  const [extra, setExtra] = useState<number[]>([]); // other columns sent as call context
  const [retryNoConversation, setRetryNoConversation] = useState(false);
  const [bestTimeRetry, setBestTimeRetry] = useState(false);
  const [rescheduleCallbacks, setRescheduleCallbacks] = useState(true);
  const [dailyCap, setDailyCap] = useState("");
  const [maxInFlight, setMaxInFlight] = useState("");
  const [budget, setBudget] = useState("");
  const [estimate, setEstimate] = useState<CallListEstimate | null>(null);
  const [called, setCalled] = useState<CallListPreview>([]);
  const [busy, setBusy] = useState(false);

  const live = (employees.data ?? []).filter((e) => e.status === "ACTIVE" && e.publishedVersion !== null);
  const theirNumbers = (numbers.data ?? []).filter((n) => n.employeeId === employeeId);
  const waitMinutes = wait === CUSTOM ? Number(customWait) : wait === LADDER ? LADDER_MINUTES[0]! : Number(wait);
  const waitValid = Number.isInteger(waitMinutes) && waitMinutes >= 5 && waitMinutes <= 1440;
  const dailyCapValue = optionalInt(dailyCap, 1, 10_000);
  const maxInFlightValue = optionalInt(maxInFlight, 1, 100);
  const budgetValue = budget.trim() === "" ? null : Number(budget) >= 0.01 ? Number(budget) : undefined;
  const header = rows[0] ?? [];
  const body = rows.slice(1, MAX_ROWS + 1);
  // Columns not matched to a field, as call context keys: each needs a header, and a key not already taken.
  const extraColumns = (() => {
    const mapped = new Set(Object.values(columns));
    const taken = new Set(["customer_name", "location", "budget"]);
    return header.flatMap((h, i) => {
      const key = dataKeyOf(h);
      if (mapped.has(i) || !key || taken.has(key)) return [];
      taken.add(key);
      return [{ index: i, header: h, key }];
    });
  })();
  const chosenExtra = extraColumns.filter((c) => extra.includes(c.index));

  // Each row as the API takes it (row = the sheet's row number), with the preview's flag.
  const prepared = (() => {
    const seen = new Set<string>();
    const calledBefore = new Map(called.filter((c) => c.lastCall).map((c) => [c.phone, c.lastCall!]));
    const cell = (r: string[], i: number | undefined) => (i === undefined ? "" : (r[i] ?? "").trim());
    return body.map((r, i) => {
      const data = Object.fromEntries(chosenExtra.map((c) => [c.key, cell(r, c.index)] as const).filter(([, v]) => v !== ""));
      const row: CallListRow = {
        row: i + 2,
        phone: cell(r, columns.phone),
        name: cell(r, columns.name) || undefined,
        location: cell(r, columns.location) || undefined,
        budget: cell(r, columns.budget) || undefined,
        ...(Object.keys(data).length > 0 && { data }),
      };
      const phone = normalizePhone(row.phone, countryCode);
      const flag: Flag = !phone ? "invalid_number" : seen.has(phone) ? "duplicate" : skip && calledBefore.has(phone) ? "called_before" : null;
      if (phone) seen.add(phone);
      return { row, phone, flag, lastCall: phone ? calledBefore.get(phone) : undefined };
    });
  })();
  const toCall = prepared.filter((p) => !p.flag).length;

  const reset = () => {
    setStep("file");
    setRows([]);
    setFileError(undefined);
    setName("");
    setColumns({});
    setExtra([]);
    setCalled([]);
    setEstimate(null);
  };
  const close = () => {
    reset();
    onClose();
  };

  // Rows from a file or a Google Sheet feed the same state: columns are guessed, then previewed as usual.
  const loadRows = async (read: () => Promise<string[][]>, listName: string) => {
    setFileError(undefined);
    try {
      const sheet = await read();
      if (sheet.length < 2) throw new Error("The sheet needs a header row and at least one lead.");
      if (sheet.length - 1 > MAX_ROWS) throw new Error(`A list takes at most ${MAX_ROWS.toLocaleString()} leads; this sheet has ${(sheet.length - 1).toLocaleString()}.`);
      setRows(sheet);
      const guessed = guessColumns(sheet[0]!);
      setColumns(guessed);
      // Every other named column goes with the call by default, up to the limit.
      const mapped = new Set(Object.values(guessed));
      setExtra(sheet[0]!.flatMap((h, i) => (!mapped.has(i) && dataKeyOf(h) ? [i] : [])).slice(0, MAX_DATA_KEYS));
      setName((n) => n || listName);
    } catch (err) {
      setRows([]);
      setFileError(err instanceof Error ? err.message : "This file could not be read. Save it as .xlsx or .csv and try again.");
    }
  };

  const pickFile = (file: File | undefined) => file && loadRows(() => readSheet(file), file.name.replace(/\.[^.]+$/, ""));
  const readLink = async () => {
    setBusy(true);
    await loadRows(async () => (await api<{ rows: string[][] }>(`${base}/sheets/read`, { method: "POST", body: { url: sheetUrl.trim() }, toast: false })).rows, "Google Sheet");
    setBusy(false);
  };

  const toPreview = async () => {
    setBusy(true);
    try {
      const phones = [...new Set(body.map((r) => normalizePhone((columns.phone === undefined ? "" : r[columns.phone]) ?? "", countryCode)).filter((p): p is string => !!p))];
      const preview = phones.length > 0 ? await api<CallListPreview>(`${base}/call-lists/preview`, { method: "POST", body: { phones }, toast: false }) : [];
      setCalled(preview);
      const calls = preview.filter((c) => !skip || !c.lastCall).length;
      setEstimate(await api<CallListEstimate>(`${base}/call-lists/estimate`, { method: "POST", body: { calls, maxAttempts: Number(attempts) }, toast: false }).catch(() => null));
      setStep("preview");
    } catch {
      // The preview is only a hint: the server checks again when the list is saved.
      setCalled([]);
      setStep("preview");
    } finally {
      setBusy(false);
    }
  };

  const save = async (start: boolean) => {
    setBusy(true);
    try {
      const list = await api<CallListDetail>(`${base}/call-lists`, {
        method: "POST",
        body: {
          name: name.trim(),
          employeeId,
          // Only when some are unchecked: otherwise the list uses all of them, also numbers added later.
          ...(off.length > 0 && { phoneNumberIds: theirNumbers.filter((n) => !off.includes(n.id)).map((n) => n.id) }),
          maxAttempts: Number(attempts),
          retryAfterMinutes: waitMinutes,
          retryMinutes: wait === LADDER ? LADDER_MINUTES : [],
          retryNoConversation,
          bestTimeRetry,
          rescheduleCallbacks,
          dailyCapPerNumber: dailyCapValue ?? null,
          maxInFlight: maxInFlightValue ?? null,
          budgetUsd: budgetValue ?? null,
          defaultCountryCode: countryCode,
          maxConcurrent: Number(maxConcurrent),
          skipCalledWithinDays: skip ? 30 : null,
          window: ownWindow,
          rows: prepared.map((p) => p.row),
        },
        toast: start ? false : { loading: "Saving the list…", success: "Call list saved" },
      });
      if (start) await api(`${base}/call-lists/${list.id}/start`, { method: "POST", toast: { loading: "Starting…", success: "Calling has started" } });
      reset();
      onCreated(list.id);
    } catch {
      // The toast in useApi says why.
    } finally {
      setBusy(false);
    }
  };

  const ready = rows.length > 1 && name.trim() !== "" && !!employeeId && waitValid && dailyCapValue !== undefined && maxInFlightValue !== undefined && budgetValue !== undefined && (off.length === 0 || off.length < theirNumbers.length) && /^\+[1-9]\d{0,3}$/.test(countryCode) && (ownWindow?.days.every((d) => !d.enabled || d.start < d.end) ?? true);

  return (
    <Sheet open={open} onOpenChange={(o) => !o && close()}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>New call list</SheetTitle>
          <SheetDescription>
            {step === "file" ? "Upload your leads and choose who calls them." : step === "columns" ? "Tell us which column is which." : "Check the list before it is saved."}
          </SheetDescription>
        </SheetHeader>

        <ScrollArea className="min-h-0 flex-1 px-4">
          {step === "file" && (
            <FieldGroup className="pb-4">
              <Alert>
                <Scale aria-hidden />
                <AlertDescription>Cold calling is regulated (India: TRAI DND/NCPR; US: TCPA). Only call people you are allowed to call.</AlertDescription>
              </Alert>
              <Field>
                <FieldLabel htmlFor={source === "file" ? "list-file" : "list-sheet"}>Lead sheet</FieldLabel>
                <ToggleGroup type="single" variant="outline" value={source} onValueChange={(v) => v && setSource(v as "file" | "sheet")} aria-label="Where the leads are">
                  <ToggleGroupItem value="file">File</ToggleGroupItem>
                  <ToggleGroupItem value="sheet">Google Sheet</ToggleGroupItem>
                </ToggleGroup>
                {source === "file" ? (
                  <Input id="list-file" type="file" accept=".xlsx,.csv" onChange={(e) => void pickFile(e.target.files?.[0])} />
                ) : (
                  <div className="flex gap-2">
                    <Input id="list-sheet" value={sheetUrl} onChange={(e) => setSheetUrl(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/..." />
                    <Button variant="outline" onClick={() => void readLink()} disabled={busy || sheetUrl.trim() === ""}>
                      Read sheet
                    </Button>
                  </div>
                )}
                <FieldDescription>
                  {rows.length > 1
                    ? `${(rows.length - 1).toLocaleString()} leads found.`
                    : source === "file"
                      ? "An .xlsx or .csv with a header row: phone, and optionally name, location and budget."
                      : 'Share the sheet as "Anyone with the link can view". It is read once, not kept in sync.'}
                </FieldDescription>
                {fileError && <p className="text-sm text-destructive">{fileError}</p>}
              </Field>
              <Field>
                <FieldLabel htmlFor="list-name">List name</FieldLabel>
                <Input id="list-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="December leads" />
              </Field>
              <Field>
                <FieldLabel htmlFor="list-employee">Who calls</FieldLabel>
                <Select
                  value={employeeId}
                  onValueChange={(v) => {
                    setEmployeeId(v);
                    setOff([]);
                  }}
                >
                  <SelectTrigger id="list-employee" className="w-full">
                    <SelectValue placeholder="Pick a published employee" />
                  </SelectTrigger>
                  <SelectContent>
                    {live.map((e) => (
                      <SelectItem key={e.id} value={e.id}>
                        {e.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>
                  OmniDimension agents get the lead as {"{{customer_name}}"}, {"{{location}}"} and {"{{budget}}"}: use them in the agent&apos;s prompt in OmniDimension.
                </FieldDescription>
              </Field>
              {employeeId && (
                <Field>
                  <FieldLabel>Calling numbers</FieldLabel>
                  {theirNumbers.map((n) => (
                    <Field key={n.id} orientation="horizontal">
                      <Checkbox
                        id={`list-number-${n.id}`}
                        checked={!off.includes(n.id)}
                        onCheckedChange={(on) => setOff((o) => (on ? o.filter((x) => x !== n.id) : [...o, n.id]))}
                      />
                      <FieldLabel htmlFor={`list-number-${n.id}`} className="font-mono font-normal">
                        {n.number}
                      </FieldLabel>
                    </Field>
                  ))}
                  {theirNumbers.length > 1 && <FieldDescription>Calls take turns across the checked numbers.</FieldDescription>}
                  {theirNumbers.length === 0 && <FieldDescription className="text-destructive">This employee has no phone number yet: add one in its Phone tab.</FieldDescription>}
                </Field>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="list-pace">Calls at a time</FieldLabel>
                  <Select value={maxConcurrent} onValueChange={setMaxConcurrent}>
                    <SelectTrigger id="list-pace" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {["1", "2", "3", "4", "5"].map((n) => (
                        <SelectItem key={n} value={n}>
                          {n}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="list-country">Country code for local numbers</FieldLabel>
                  <Input id="list-country" value={countryCode} onChange={(e) => setCountryCode(e.target.value.trim())} maxLength={5} className="font-mono" />
                </Field>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="list-attempts">Tries per number</FieldLabel>
                  <Select value={attempts} onValueChange={setAttempts}>
                    <SelectTrigger id="list-attempts" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Array.from({ length: 10 }, (_, i) => String(i + 1)).map((n) => (
                        <SelectItem key={n} value={n}>
                          {n}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                {attempts !== "1" && (
                  <Field>
                    <FieldLabel htmlFor="list-wait">Wait between tries</FieldLabel>
                    <Select value={wait} onValueChange={setWait}>
                      <SelectTrigger id="list-wait" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {WAITS.map(([v, label]) => (
                          <SelectItem key={v} value={v}>
                            {label}
                          </SelectItem>
                        ))}
                        <SelectItem value={LADDER}>Longer each try (1 h, 4 h, 24 h)</SelectItem>
                        <SelectItem value={CUSTOM}>Custom minutes</SelectItem>
                      </SelectContent>
                    </Select>
                    {wait === CUSTOM && (
                      <>
                        <Input type="number" min={5} max={1440} value={customWait} onChange={(e) => setCustomWait(e.target.value)} aria-label="Minutes between tries" />
                        {!waitValid && <FieldDescription className="text-destructive">Between 5 and 1440 minutes.</FieldDescription>}
                      </>
                    )}
                  </Field>
                )}
              </div>
              <SwitchRow
                id="list-skip"
                label="Skip numbers answered in the last 30 days"
                hint="Leads someone already talked to are flagged and not called again. Unanswered numbers are still called."
                checked={skip}
                disabled={false}
                onChange={setSkip}
              />
              <SwitchRow
                id="list-window"
                label="Own calling window"
                hint="Off: calls go out during the employee's working hours."
                checked={ownWindow !== null}
                disabled={false}
                onChange={(on) => setOwnWindow(on ? { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, days: DAYS.map((day) => ({ day, enabled: day !== "sat" && day !== "sun", start: "09:00", end: "17:00" })) } : null)}
              />
              {ownWindow && <WorkingHoursEditor value={ownWindow} onChange={setOwnWindow} idPrefix="list-window-" />}
              <Collapsible>
                <CollapsibleTrigger asChild>
                  <Button variant="ghost" size="sm" className="group w-full justify-between">
                    Retries, limits and budget
                    <ChevronDown aria-hidden className="transition-transform group-data-[state=open]:rotate-180" />
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <FieldGroup className="pt-4">
                    <SwitchRow
                      id="list-no-conversation"
                      label="Try again when nobody really talked"
                      hint="A call that connected but had no conversation (a hello, then silence) counts as not reached, while tries are left."
                      checked={retryNoConversation}
                      disabled={attempts === "1"}
                      onChange={setRetryNoConversation}
                    />
                    <SwitchRow
                      id="list-best-time"
                      label="Retry at the best time"
                      hint="Moves each retry to the hour of the next day when your calls are answered most (from the last 30 days)."
                      checked={bestTimeRetry}
                      disabled={false}
                      onChange={setBestTimeRetry}
                    />
                    <SwitchRow
                      id="list-callbacks"
                      label="Call back leads who ask for it"
                      hint="When a lead says to call later, they are called again the next day (twice at most), unless the employee booked a callback."
                      checked={rescheduleCallbacks}
                      disabled={false}
                      onChange={setRescheduleCallbacks}
                    />
                    <div className="grid gap-4 sm:grid-cols-3">
                      <Field>
                        <FieldLabel htmlFor="list-daily-cap">Calls per number a day</FieldLabel>
                        <Input id="list-daily-cap" type="number" min={1} value={dailyCap} onChange={(e) => setDailyCap(e.target.value)} placeholder="No limit" />
                        <FieldDescription className={dailyCapValue === undefined ? "text-destructive" : undefined}>Keeps numbers from being flagged as spam.</FieldDescription>
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="list-in-flight">Calls at a time, whole list</FieldLabel>
                        <Input id="list-in-flight" type="number" min={1} value={maxInFlight} onChange={(e) => setMaxInFlight(e.target.value)} placeholder="No limit" />
                        <FieldDescription className={maxInFlightValue === undefined ? "text-destructive" : undefined}>On top of the limit per number.</FieldDescription>
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="list-budget">Budget (USD)</FieldLabel>
                        <Input id="list-budget" type="number" min={0.01} step="0.01" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="No limit" />
                        <FieldDescription className={budgetValue === undefined ? "text-destructive" : undefined}>The list pauses when its call minutes reach it.</FieldDescription>
                      </Field>
                    </div>
                  </FieldGroup>
                </CollapsibleContent>
              </Collapsible>
            </FieldGroup>
          )}

          {step === "columns" && (
            <FieldGroup className="pb-4">
              {FIELDS.map((f) => (
                <Field key={f.key} orientation="horizontal">
                  <FieldLabel htmlFor={`col-${f.key}`} className="w-28">
                    {f.label}
                    {f.required && " *"}
                  </FieldLabel>
                  <Select
                    value={columns[f.key] === undefined ? NONE : String(columns[f.key])}
                    onValueChange={(v) => setColumns((c) => ({ ...c, [f.key]: v === NONE ? undefined : Number(v) }))}
                  >
                    <SelectTrigger id={`col-${f.key}`} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {!f.required && <SelectItem value={NONE}>Not in the sheet</SelectItem>}
                      {header.map((h, i) => (
                        <SelectItem key={i} value={String(i)}>
                          {h || `Column ${i + 1}`}
                          {body[0]?.[i] ? ` (e.g. ${body[0][i]})` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              ))}
              {extraColumns.length > 0 && (
                <Field>
                  <FieldLabel>Other columns sent with the call</FieldLabel>
                  {extraColumns.map((c) => (
                    <Field key={c.index} orientation="horizontal">
                      <Checkbox
                        id={`col-extra-${c.index}`}
                        checked={extra.includes(c.index)}
                        disabled={!extra.includes(c.index) && chosenExtra.length >= MAX_DATA_KEYS}
                        onCheckedChange={(on) => setExtra((x) => (on ? [...x, c.index] : x.filter((i) => i !== c.index)))}
                      />
                      <FieldLabel htmlFor={`col-extra-${c.index}`} className="font-normal">
                        {c.header} <span className="font-mono text-xs text-muted-foreground">{`{{${c.key}}}`}</span>
                      </FieldLabel>
                    </Field>
                  ))}
                  <FieldDescription>The employee remembers these about each lead; greetings can use them as shown. At most {MAX_DATA_KEYS}.</FieldDescription>
                </Field>
              )}
            </FieldGroup>
          )}

          {step === "preview" && (
            <div className="flex flex-col gap-3 pb-4">
              <div className="flex flex-wrap gap-2 text-sm">
                <Badge variant="outline">{toCall.toLocaleString()} to call</Badge>
                <Badge variant="outline">{prepared.filter((p) => p.flag === "called_before").length} called before</Badge>
                <Badge variant="outline">{prepared.filter((p) => p.flag === "duplicate").length} duplicates</Badge>
                <Badge variant="outline">{prepared.filter((p) => p.flag === "invalid_number").length} invalid numbers</Badge>
              </div>
              {estimate?.usd != null && (
                <p className="text-sm text-muted-foreground">
                  Estimated cost: about ${estimate.usd.toFixed(2)} ({estimate.minutesPerCall} min per answered call at ${estimate.usdPerMinute?.toFixed(3)}/min; numbers skipped by the server cost nothing).
                </p>
              )}
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Row</TableHead>
                    <TableHead>Phone</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead className="hidden sm:table-cell">Location</TableHead>
                    <TableHead className="hidden sm:table-cell">Budget</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {prepared.slice(0, PREVIEW_ROWS).map((p) => (
                    <TableRow key={p.row.row} className={p.flag ? "text-muted-foreground" : undefined}>
                      <TableCell className="tabular-nums">{p.row.row}</TableCell>
                      <TableCell className="font-mono text-xs">{p.phone ?? p.row.phone}</TableCell>
                      <TableCell>{p.row.name ?? "—"}</TableCell>
                      <TableCell className="hidden sm:table-cell">{p.row.location ?? "—"}</TableCell>
                      <TableCell className="hidden sm:table-cell">{p.row.budget ?? "—"}</TableCell>
                      <TableCell className="text-right">
                        {p.flag === "called_before" && <Badge variant="secondary">Called {p.lastCall && new Date(p.lastCall.createdAt).toLocaleDateString()}</Badge>}
                        {p.flag === "duplicate" && <Badge variant="secondary">Duplicate</Badge>}
                        {p.flag === "invalid_number" && <Badge variant="destructive">Invalid number</Badge>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {prepared.length > PREVIEW_ROWS && <p className="text-xs text-muted-foreground">Showing the first {PREVIEW_ROWS} of {prepared.length.toLocaleString()} leads.</p>}
            </div>
          )}
        </ScrollArea>

        <SheetFooter className="flex-row justify-between border-t">
          {step === "file" ? (
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
          ) : (
            <Button variant="ghost" onClick={() => setStep(step === "preview" ? "columns" : "file")} disabled={busy}>
              Back
            </Button>
          )}
          {step === "file" && (
            <Button onClick={() => setStep("columns")} disabled={!ready}>
              <FileSpreadsheet aria-hidden /> Match columns
            </Button>
          )}
          {step === "columns" && (
            <Button onClick={() => void toPreview()} disabled={columns.phone === undefined || busy}>
              Preview
            </Button>
          )}
          {step === "preview" && (
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => void save(false)} disabled={busy || toCall === 0}>
                Save as draft
              </Button>
              <Button onClick={() => void save(true)} disabled={busy || toCall === 0}>
                Save and start calling
              </Button>
            </div>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

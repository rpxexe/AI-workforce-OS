"use client";

import type { PhoneNumberInfo, WorkflowPage } from "@workforce/shared";
import { ChevronDown, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Item } from "@/components/ui/item";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ErrorState, LoadingState } from "@/components/states";
import { useApiQuery } from "@/lib/api";
import { DEFAULT_LEAD_FIELDS, unavailableWorkflowIds, type ToolDraft, type WaFile } from "./tool-config.ts";

type Props = { workspaceId: string; d: ToolDraft; update: (patch: Partial<ToolDraft>) => void; disabled: boolean; invalid: boolean };

const ANY_NUMBER = "any";

function PhoneNumberSelect({ workspaceId, value, onChange, disabled, optional, id }: { workspaceId: string; value: string; onChange: (v: string) => void; disabled: boolean; optional?: boolean; id: string }) {
  const numbers = useApiQuery<PhoneNumberInfo[]>(`/workspaces/${workspaceId}/phone-numbers`);
  if (numbers.error) return <ErrorState message={numbers.error.message} />;
  if (!numbers.data) return <LoadingState rows={1} />;
  if (numbers.data.length === 0 && !optional) return <p className="text-xs text-muted-foreground">Add a phone number on the Channels tab first.</p>;
  return (
    <Select value={value || (optional ? ANY_NUMBER : "")} onValueChange={(v) => onChange(v === ANY_NUMBER ? "" : v)} disabled={disabled}>
      <SelectTrigger id={id} className="w-full sm:max-w-sm">
        <SelectValue placeholder="Choose a number" />
      </SelectTrigger>
      <SelectContent>
        {optional && <SelectItem value={ANY_NUMBER}>This employee&apos;s number</SelectItem>}
        {numbers.data.map((n) => (
          <SelectItem key={n.id} value={n.id}>
            {n.number}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function WorkflowPicker({ workspaceId, d, update, disabled }: Props) {
  // Only published (active) workflows can be run.
  const workflows = useApiQuery<WorkflowPage>(`/workspaces/${workspaceId}/workflows?status=ACTIVE&limit=100`);
  if (workflows.error) return <ErrorState message={workflows.error.message} />;
  if (!workflows.data) return <LoadingState rows={2} />;
  const gone = unavailableWorkflowIds(d.workflowIds, workflows.data.data.map((w) => w.id));
  const toggle = (id: string, on: boolean) => update({ workflowIds: on ? [...d.workflowIds, id] : d.workflowIds.filter((w) => w !== id) });
  return (
    <ul className="flex flex-col gap-2">
      {workflows.data.data.length === 0 && <li className="text-xs text-muted-foreground">No published workflows yet.</li>}
      {workflows.data.data.map((w) => (
        <li key={w.id} className="flex items-center gap-2">
          <Checkbox id={`tool-wf-${w.id}`} checked={d.workflowIds.includes(w.id)} onCheckedChange={(v) => toggle(w.id, v === true)} disabled={disabled} />
          <Label htmlFor={`tool-wf-${w.id}`} className="font-normal">
            {w.name}
          </Label>
        </li>
      ))}
      {gone.map((id) => (
        <li key={id} className="flex items-center gap-2 text-sm">
          <span className="min-w-0 truncate">
            Unavailable workflow <span className="font-mono text-xs text-muted-foreground">{id}</span>
          </span>
          <Button variant="ghost" size="icon-sm" aria-label={`Remove unavailable workflow ${id}`} disabled={disabled} onClick={() => update({ workflowIds: d.workflowIds.filter((w) => w !== id) })}>
            <X aria-hidden />
          </Button>
        </li>
      ))}
    </ul>
  );
}

function SmsSettings({ workspaceId, d, update, disabled, invalid }: Props) {
  const setTemplate = (i: number, patch: Partial<ToolDraft["templates"][number]>) => update({ templates: d.templates.map((t, j) => (j === i ? { ...t, ...patch } : t)) });
  return (
    <>
      <Label htmlFor="tool-sms-number" className="text-xs">
        Send from
      </Label>
      <PhoneNumberSelect workspaceId={workspaceId} id="tool-sms-number" value={d.phoneNumberId} onChange={(phoneNumberId) => update({ phoneNumberId })} disabled={disabled} />
      <Collapsible className="flex flex-col gap-2">
        <CollapsibleTrigger asChild>
          <Button variant="ghost" size="sm" className="self-start">
            India (DLT)
            <ChevronDown aria-hidden />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="flex flex-col gap-2">
          <Label htmlFor="tool-sms-entity" className="text-xs">
            Entity ID
          </Label>
          <Input id="tool-sms-entity" value={d.entityId} onChange={(e) => update({ entityId: e.target.value })} disabled={disabled} aria-invalid={invalid} className="font-mono text-sm sm:max-w-sm" />
          <Label htmlFor="tool-sms-sender" className="text-xs">
            Sender ID (6 capital letters)
          </Label>
          <Input id="tool-sms-sender" value={d.senderId} onChange={(e) => update({ senderId: e.target.value.toUpperCase() })} disabled={disabled} maxLength={6} aria-invalid={invalid} placeholder="ABCDEF" className="font-mono text-sm sm:max-w-sm" />
          <p className="text-xs font-medium">Templates</p>
          {d.templates.map((t, i) => (
            <Item key={i} variant="outline" className="flex-col items-stretch gap-2 sm:max-w-sm">
              <Input aria-label="Template name" placeholder="Name" value={t.name} onChange={(e) => setTemplate(i, { name: e.target.value })} disabled={disabled} />
              <Input aria-label="Template ID" placeholder="Template ID" value={t.templateId} onChange={(e) => setTemplate(i, { templateId: e.target.value })} disabled={disabled} className="font-mono text-sm" />
              <Textarea aria-label="Template text" placeholder="Your code is {#var#}" rows={2} value={t.text} onChange={(e) => setTemplate(i, { text: e.target.value })} disabled={disabled} />
              <Button variant="ghost" size="sm" className="self-end" disabled={disabled} onClick={() => update({ templates: d.templates.filter((_, j) => j !== i) })}>
                <Trash2 aria-hidden />
                Remove
              </Button>
            </Item>
          ))}
          <Button variant="outline" size="sm" className="self-start" disabled={disabled || d.templates.length >= 20} onClick={() => update({ templates: [...d.templates, { name: "", templateId: "", text: "" }] })}>
            <Plus aria-hidden />
            Add template
          </Button>
        </CollapsibleContent>
      </Collapsible>
    </>
  );
}

function WhatsAppSettings({ d, update, disabled, invalid }: Props) {
  const set = (i: number, patch: Partial<ToolDraft["waTemplates"][number]>) => update({ waTemplates: d.waTemplates.map((t, j) => (j === i ? { ...t, ...patch } : t)) });
  const setFile = (i: number, patch: Partial<WaFile>) => update({ waFiles: d.waFiles.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  return (
    <>
      <p className="text-xs font-medium">Approved templates</p>
      <p className="text-xs text-muted-foreground">
        WhatsApp delivers only approved templates when you write first, or more than 24 hours after the customer&apos;s last message. Copy each one exactly as
        approved, with {"{{1}}"}, {"{{2}}"}... where the values go.
      </p>
      {d.waTemplates.map((t, i) => (
        <Item key={i} variant="outline" className="flex-col items-stretch gap-2 sm:max-w-sm">
          <Input aria-label="Template name" placeholder="booking_reminder" value={t.name} onChange={(e) => set(i, { name: e.target.value })} disabled={disabled} aria-invalid={invalid} className="font-mono text-sm" />
          <Input aria-label="Language code" placeholder="en_US" value={t.language} onChange={(e) => set(i, { language: e.target.value })} disabled={disabled} aria-invalid={invalid} className="font-mono text-sm" />
          <Textarea aria-label="Template text" placeholder="Hi {{1}}, your table is booked for {{2}}." rows={2} value={t.text} onChange={(e) => set(i, { text: e.target.value })} disabled={disabled} aria-invalid={invalid} />
          <Input aria-label="Twilio Content SID" placeholder="Twilio only: HX..." value={t.contentSid} onChange={(e) => set(i, { contentSid: e.target.value })} disabled={disabled} aria-invalid={invalid} className="font-mono text-sm" />
          <Button variant="ghost" size="sm" className="self-end" disabled={disabled} onClick={() => update({ waTemplates: d.waTemplates.filter((_, j) => j !== i) })}>
            <Trash2 aria-hidden />
            Remove
          </Button>
        </Item>
      ))}
      <Button variant="outline" size="sm" className="self-start" disabled={disabled || d.waTemplates.length >= 20} onClick={() => update({ waTemplates: [...d.waTemplates, { name: "", language: "en", text: "", contentSid: "" }] })}>
        <Plus aria-hidden />
        Add template
      </Button>
      <p className="text-xs font-medium">Files</p>
      <p className="text-xs text-muted-foreground">
        Brochures, price lists or pictures the employee may send by name, within 24 hours of the customer&apos;s last message. WhatsApp fetches each from its
        public https link.
      </p>
      {d.waFiles.map((f, i) => (
        <Item key={i} variant="outline" className="flex-col items-stretch gap-2 sm:max-w-sm">
          <Input aria-label="File name" placeholder="Price list" value={f.name} onChange={(e) => setFile(i, { name: e.target.value })} disabled={disabled} aria-invalid={invalid} />
          <Input aria-label="Public link" placeholder="https://example.com/price-list.pdf" value={f.url} onChange={(e) => setFile(i, { url: e.target.value })} disabled={disabled} aria-invalid={invalid} className="font-mono text-sm" />
          <Select value={f.kind} onValueChange={(kind) => setFile(i, { kind: kind as WaFile["kind"] })} disabled={disabled}>
            <SelectTrigger aria-label="Kind of file" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="document">Document (PDF and others)</SelectItem>
              <SelectItem value="image">Image</SelectItem>
              <SelectItem value="video">Video</SelectItem>
              <SelectItem value="audio">Audio</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="ghost" size="sm" className="self-end" disabled={disabled} onClick={() => update({ waFiles: d.waFiles.filter((_, j) => j !== i) })}>
            <Trash2 aria-hidden />
            Remove
          </Button>
        </Item>
      ))}
      <Button variant="outline" size="sm" className="self-start" disabled={disabled || d.waFiles.length >= 20} onClick={() => update({ waFiles: [...d.waFiles, { name: "", url: "", kind: "document" }] })}>
        <Plus aria-hidden />
        Add file
      </Button>
    </>
  );
}

/** The settings of the tools that have any, shown while the tool is on. */
export function ToolSettings({ name, ...p }: Props & { name: string }) {
  const { workspaceId, d, update, disabled, invalid } = p;
  switch (name) {
    case "run_workflow":
      return (
        <div className="flex flex-col gap-1.5 pl-0.5">
          <Label className="text-xs">Workflows the employee may run</Label>
          <WorkflowPicker {...p} />
        </div>
      );
    case "send_sms":
      return (
        <div className="flex flex-col gap-1.5 pl-0.5">
          <SmsSettings {...p} />
        </div>
      );
    case "send_whatsapp":
      return (
        <div className="flex flex-col gap-1.5 pl-0.5">
          <WhatsAppSettings {...p} />
        </div>
      );
    case "schedule_callback":
      return (
        <div className="flex flex-col gap-1.5 pl-0.5">
          <Label htmlFor="tool-callback-number" className="text-xs">
            Call back from
          </Label>
          <PhoneNumberSelect workspaceId={workspaceId} id="tool-callback-number" optional value={d.phoneNumberId} onChange={(phoneNumberId) => update({ phoneNumberId })} disabled={disabled} />
        </div>
      );
    case "capture_lead":
      return (
        <div className="flex flex-col gap-1.5 pl-0.5">
          <Label htmlFor="tool-lead-fields" className="text-xs">
            Fields to capture, one per line
          </Label>
          <Textarea id="tool-lead-fields" value={d.fields} onChange={(e) => update({ fields: e.target.value })} disabled={disabled} rows={4} placeholder={DEFAULT_LEAD_FIELDS.join("\n")} aria-invalid={invalid} className="font-mono text-sm sm:max-w-sm" />
          <p className="text-xs text-muted-foreground">Leave empty to capture {DEFAULT_LEAD_FIELDS.join(", ")}.</p>
          <Label htmlFor="tool-lead-webhook" className="text-xs">
            Webhook URL (optional)
          </Label>
          <Input id="tool-lead-webhook" value={d.webhookUrl} onChange={(e) => update({ webhookUrl: e.target.value })} disabled={disabled} placeholder="https://hooks.example.com/leads" aria-invalid={invalid} className="font-mono text-sm sm:max-w-sm" />
        </div>
      );
    case "sheets_lookup":
      return (
        <div className="flex flex-col gap-1.5 pl-0.5">
          <Label htmlFor="tool-sheet-url" className="text-xs">
            Google Sheets link
          </Label>
          {d.sheet ? (
            <div className="flex items-center gap-2">
              <span className="font-mono text-sm text-muted-foreground">Saved link {d.sheet.hint}</span>
              <Button variant="outline" size="sm" disabled={disabled} onClick={() => update({ sheet: null })}>
                Replace link
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Input id="tool-sheet-url" value={d.sheetUrl} onChange={(e) => update({ sheetUrl: e.target.value })} disabled={disabled} placeholder="https://docs.google.com/spreadsheets/d/..." aria-invalid={invalid} className="font-mono text-sm sm:max-w-sm" />
              {d.savedSheet && (
                <Button variant="ghost" size="sm" disabled={disabled} onClick={() => update({ sheet: d.savedSheet, sheetUrl: "" })}>
                  Keep saved link
                </Button>
              )}
            </div>
          )}
          <p className="text-xs text-muted-foreground">Share the sheet as &quot;Anyone with the link can view&quot;. The first row holds the column names.</p>
          <Label htmlFor="tool-sheet-column" className="text-xs">
            Column to search
          </Label>
          <Input id="tool-sheet-column" value={d.sheetColumn} onChange={(e) => update({ sheetColumn: e.target.value })} disabled={disabled} placeholder="Phone" aria-invalid={invalid} className="sm:max-w-sm" />
        </div>
      );
    default:
      return null;
  }
}

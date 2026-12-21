// Plain functions (the shared import is only zod schemas, no React), so Node can run employee-tools.test.ts directly.
import { toolConfigSchemas, type ToolName } from "@workforce/shared";

/** The field keys the schema applies when none are given. */
export const DEFAULT_LEAD_FIELDS: readonly string[] = toolConfigSchemas.capture_lead.parse({}).fields;

/** Stored workflow ids that are not in the list of choosable workflows. */
export const unavailableWorkflowIds = (selected: string[], available: string[]) => selected.filter((id) => !available.includes(id));

export type DltTemplate = { name: string; templateId: string; text: string };
/** An approved WhatsApp template; `contentSid` only for Twilio. */
export type WaTemplate = { name: string; language: string; text: string; contentSid: string };
/** A file the employee may send on WhatsApp, from its public https link. */
export type WaFile = { name: string; url: string; kind: "image" | "document" | "video" | "audio" };

/** Every tool's settings in form shape; each tool reads only its own part. */
export type ToolDraft = {
  on: boolean;
  hosts: string;
  url: string;
  reminderMinutes: number;
  workflowIds: string[];
  phoneNumberId: string;
  entityId: string;
  senderId: string;
  templates: DltTemplate[];
  waTemplates: WaTemplate[];
  waFiles: WaFile[];
  fields: string;
  webhookUrl: string;
  sheetUrl: string;
  sheetColumn: string;
  /** The stored (sealed) sheet link; kept unless a new link is typed. */
  sheet: { sealed: string; hint: string } | null;
  /** The link as loaded, so "Keep saved link" can undo a replacement. */
  savedSheet: { sealed: string; hint: string } | null;
};

export const emptyToolDraft = (): ToolDraft => ({
  on: false,
  hosts: "",
  url: "",
  reminderMinutes: 60,
  workflowIds: [],
  phoneNumberId: "",
  entityId: "",
  senderId: "",
  templates: [],
  waTemplates: [],
  waFiles: [],
  fields: "",
  webhookUrl: "",
  sheetUrl: "",
  sheetColumn: "",
  sheet: null,
  savedSheet: null,
});

type Config = Record<string, unknown>;

export function fromConfig(name: ToolName, config: Config): ToolDraft {
  const d = emptyToolDraft();
  const c = config as {
    allowedHosts?: string[];
    url?: string;
    reminderMinutes?: number;
    workflowIds?: string[];
    phoneNumberId?: string;
    dlt?: { entityId: string; senderId: string; templates: DltTemplate[] };
    templates?: { name: string; language?: string; text: string; contentSid?: string }[];
    files?: WaFile[];
    fields?: string[];
    webhookUrl?: string;
    column?: string;
    sheet?: { sealed: string; hint: string };
  };
  switch (name) {
    case "http_request":
      return { ...d, hosts: (c.allowedHosts ?? []).join("\n") };
    case "send_webhook":
      return { ...d, url: c.url ?? "" };
    case "calendar_book_meeting":
      return { ...d, reminderMinutes: c.reminderMinutes ?? 60 };
    case "run_workflow":
      return { ...d, workflowIds: c.workflowIds ?? [] };
    case "send_sms":
      return { ...d, phoneNumberId: c.phoneNumberId ?? "", entityId: c.dlt?.entityId ?? "", senderId: c.dlt?.senderId ?? "", templates: c.dlt?.templates ?? [] };
    case "schedule_callback":
      return { ...d, phoneNumberId: c.phoneNumberId ?? "" };
    case "send_whatsapp":
      return {
        ...d,
        waTemplates: (c.templates ?? []).map((t) => ({ name: t.name, language: t.language ?? "en", text: t.text, contentSid: t.contentSid ?? "" })),
        waFiles: c.files ?? [],
      };
    case "capture_lead":
      return { ...d, fields: (c.fields ?? []).join("\n"), webhookUrl: c.webhookUrl ?? "" };
    case "sheets_lookup":
      return { ...d, sheetColumn: c.column ?? "", sheet: c.sheet ?? null, savedSheet: c.sheet ?? null };
    default:
      return d;
  }
}

export function toConfig(name: ToolName, d: ToolDraft): Config {
  switch (name) {
    case "http_request":
      return { allowedHosts: d.hosts.split(/[\s,]+/).filter(Boolean) };
    case "send_webhook":
      return { url: d.url.trim() };
    case "calendar_book_meeting":
      return { reminderMinutes: d.reminderMinutes };
    case "run_workflow":
      return { workflowIds: d.workflowIds };
    case "send_sms": {
      const dlt = { entityId: d.entityId.trim(), senderId: d.senderId.trim(), templates: d.templates };
      // DLT is optional: left empty, the key is omitted rather than sent half-filled.
      const used = dlt.entityId !== "" || dlt.senderId !== "" || dlt.templates.length > 0;
      return { phoneNumberId: d.phoneNumberId, ...(used && { dlt }) };
    }
    case "schedule_callback":
      return d.phoneNumberId ? { phoneNumberId: d.phoneNumberId } : {};
    case "send_whatsapp":
      // An empty Content SID is left out rather than sent as "" (only Twilio needs one).
      return {
        templates: d.waTemplates.map((t) => ({ name: t.name.trim(), language: t.language.trim() || "en", text: t.text.trim(), ...(t.contentSid.trim() && { contentSid: t.contentSid.trim() }) })),
        ...(d.waFiles.length > 0 && { files: d.waFiles.map((f) => ({ name: f.name.trim(), url: f.url.trim(), kind: f.kind })) }),
      };
    case "capture_lead": {
      const webhookUrl = d.webhookUrl.trim();
      const fields = d.fields.split("\n").map((f) => f.trim()).filter(Boolean);
      // Left empty, `fields` is omitted so the schema default applies.
      return { ...(fields.length > 0 && { fields }), ...(webhookUrl && { webhookUrl }) };
    }
    case "sheets_lookup": {
      const sheetUrl = d.sheetUrl.trim();
      return { column: d.sheetColumn.trim(), ...(sheetUrl ? { sheetUrl } : d.sheet && { sheet: d.sheet }) };
    }
    default:
      return {};
  }
}

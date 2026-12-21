// The tools AI employees can use, and the settings an admin gives each one.
import { z } from "zod";

/** What WhatsApp can carry as a file: shown as a picture, a video, a voice/audio clip or a downloadable document. */
export const WHATSAPP_MEDIA_KINDS = ["image", "document", "video", "audio"] as const;

export const TOOL_NAMES = [
  "calendar_book_meeting",
  "send_email",
  "http_request",
  "send_webhook",
  "run_workflow",
  "calendar_check_availability",
  "calendar_reschedule",
  "calendar_cancel",
  "lookup_customer",
  "update_customer",
  "create_note",
  "create_task",
  "capture_lead",
  "send_sms",
  "send_whatsapp",
  "schedule_callback",
  "end_call",
  "send_dtmf",
  "sheets_lookup",
  "web_search",
] as const;
/** The tools a workflow Tool step may run: the ones that make sense without a live conversation. */
export const WORKFLOW_TOOL_NAMES = ["calendar_book_meeting", "send_email", "http_request", "send_webhook"] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

/** A public domain name: no IP addresses, no "localhost", no single-label hosts. */
const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** The longest meeting reminder lead time: a week, in minutes. */
export const MEETING_REMINDER_MAX = 10_080;

const HTTPS_URL = z.url({ protocol: /^https$/, hostname: DOMAIN, error: "Enter an https:// URL on a public domain" });

/** What an admin configures when granting a tool. The employee (and the model) cannot change it. */
export const toolConfigSchemas = {
  calendar_book_meeting: z.object({
    /** Email the attendee this many minutes before the meeting; 0 sends no reminder. At most a week. */
    reminderMinutes: z.number().int().min(0, "Use 0 to turn reminders off").max(MEETING_REMINDER_MAX, "At most a week (10080 minutes)").default(60),
  }),
  send_email: z.object({}),
  http_request: z.object({
    allowedHosts: z
      .array(z.string().trim().toLowerCase().regex(DOMAIN, "Enter a domain name such as api.example.com"))
      .min(1, "Add at least one host")
      .max(20),
  }),
  send_webhook: z.object({
    url: HTTPS_URL,
  }),
  run_workflow: z.object({ workflowIds: z.array(z.string()).min(1, "Choose at least one workflow").max(20) }),
  calendar_check_availability: z.object({}),
  calendar_reschedule: z.object({}),
  calendar_cancel: z.object({}),
  lookup_customer: z.object({}),
  update_customer: z.object({}),
  create_note: z.object({}),
  create_task: z.object({}),
  capture_lead: z.object({
    fields: z
      .array(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Use snake_case names such as budget"))
      .min(1, "Add at least one field")
      .max(15)
      .default(["name", "phone", "email", "need", "budget", "timeline"]),
    webhookUrl: HTTPS_URL.optional(),
  }),
  send_sms: z.object({
    phoneNumberId: z.string().min(1),
    dlt: z
      .object({
        entityId: z.string().min(1),
        senderId: z.string().regex(/^[A-Z]{6}$/, "Use the 6 capital letters of your DLT sender ID"),
        templates: z
          .array(
            z.object({
              name: z.string().min(1),
              templateId: z.string().min(1),
              text: z.string().refine((t) => t.includes("{#var#}"), "The template text must contain {#var#}"),
            }),
          )
          .min(1)
          .max(20),
      })
      .optional(),
  }),
  send_whatsapp: z.object({
    /** Approved WhatsApp templates: the only messages WhatsApp delivers outside 24 hours of the customer's last message. */
    templates: z
      .array(
        z.object({
          /** The template's name as approved by WhatsApp (Meta, Telnyx). */
          name: z.string().trim().regex(/^[a-z0-9_]{1,512}$/, "Use the template's name exactly: lower-case letters, digits and _"),
          language: z.string().trim().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/, "Use a language code such as en or en_US").default("en"),
          /** The body as approved, with {{1}}, {{2}}... where the values go. */
          text: z.string().trim().min(1, "Paste the template's text").max(1024),
          /** Twilio only: the approved Content template's SID (HX...). */
          contentSid: z.string().trim().regex(/^HX[0-9a-f]{32}$/, "Twilio Content SIDs start with HX").optional(),
        }),
      )
      .max(20)
      .default([]),
    /** Files the employee may send by name: WhatsApp fetches each from its public https link. */
    files: z
      .array(
        z.object({
          name: z.string().trim().min(1, "Name the file").max(100),
          url: z.url({ protocol: /^https$/, error: "Use a public https link" }).max(2000),
          kind: z.enum(WHATSAPP_MEDIA_KINDS).default("document"),
        }),
      )
      .max(20)
      .default([]),
  }),
  schedule_callback: z.object({ phoneNumberId: z.string().optional() }),
  end_call: z.object({}),
  send_dtmf: z.object({}),
  /** The link is sealed by the API on save: stored as `sheet`, never `sheetUrl`. */
  sheets_lookup: z
    .object({
      column: z.string().trim().min(1, "Name the column to search").max(100),
      sheetUrl: z
        .url({ protocol: /^https$/, hostname: /^docs\.google\.com$/, error: "Paste a Google Sheets link (https://docs.google.com/spreadsheets/d/...)" })
        .max(2000)
        .optional(),
      sheet: z.object({ sealed: z.string().min(1), hint: z.string() }).optional(),
    })
    .refine((c) => (c.sheetUrl === undefined) !== (c.sheet === undefined), { message: "Add the Google Sheets link", path: ["sheetUrl"] }),
  web_search: z.object({}),
} satisfies Record<ToolName, z.ZodType>;

export const setEmployeeToolsSchema = z.object({
  tools: z
    .array(z.object({ name: z.enum(TOOL_NAMES), config: z.record(z.string(), z.unknown()).default({}) }))
    .max(TOOL_NAMES.length),
});
export type SetEmployeeTools = z.infer<typeof setEmployeeToolsSchema>;

// ---- API responses (dates are ISO strings) ----

/** A tool in the catalog. */
export type ToolInfo = {
  name: ToolName;
  title: string;
  description: string;
  /** What granting it allows. A grant covers the permissions the tool had when it was granted. */
  permissions: string[];
  timeoutMs: number;
  retry: { attempts: number; backoffMs: number };
};

/** A tool granted to an employee. */
export type EmployeeTool = { name: ToolName; config: Record<string, unknown>; permissions: string[]; grantedAt: string };

export type ToolExecutionStatus = "SUCCEEDED" | "FAILED" | "DENIED" | "INVALID";

/** One audited tool call. */
export type ToolExecutionRecord = {
  id: string;
  tool: string;
  status: ToolExecutionStatus;
  employeeId: string;
  conversationId: string | null;
  input: unknown;
  output: unknown;
  error: string | null;
  attempts: number;
  durationMs: number;
  createdAt: string;
};

/** A tool call made while writing a reply, shown under it. */
export type MessageTool = { executionId: string; tool: string; status: ToolExecutionStatus };

/** A tool's settings as JSON Schema, for prompts that ask a model to fill them in. */
export const toolConfigJsonSchema = (name: ToolName): string => {
  try {
    return JSON.stringify(z.toJSONSchema(toolConfigSchemas[name], { io: "input", unrepresentable: "any" }));
  } catch {
    return "{}";
  }
};

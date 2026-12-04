// The tools AI employees can use, and the settings an admin gives each one.
import { z } from "zod";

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
  send_whatsapp: z.object({}),
  schedule_callback: z.object({ phoneNumberId: z.string().optional() }),
  end_call: z.object({}),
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

import type { CrmSync, ToolName, WorkingHours } from "@workforce/shared";
import type { z } from "zod";

export type RetryPolicy = {
  /** Total tries, 1 = no retry. Only tools that are safe to repeat retry. */
  attempts: number;
  /** Wait before try n+1 is n × backoffMs. */
  backoffMs: number;
};

/** What a tool knows about the call. Everything here comes from the server, never from the model. */
export type ToolContext<Config> = {
  organizationId: string;
  workspaceId: string;
  employeeId: string;
  conversationId: string;
  customerId?: string;
  /** The channel the turn runs on, e.g. "voice" or "web_chat". */
  channel: string;
  /** The voice call this turn belongs to, when it is one. */
  callId?: string;
  /** The employee's time zone (from its working hours), for anything said in local time. */
  timezone: string;
  /** The employee's working hours; absent when the caller has no employee config. */
  workingHours?: WorkingHours;
  /** Same on every retry of one call: use it as an idempotency key. */
  executionId: string;
  /** What the admin configured when granting the tool. */
  config: Config;
  /** Aborts on the tool's timeout or when the turn is abandoned. */
  signal: AbortSignal;
  /** The only way a tool reaches the network; refuses private addresses (see net.ts). */
  fetch: typeof fetch;
  /** Sends email through the organization's or the server's provider; absent or `testMode` when none is configured. */
  mailer?: Mailer;
  /** Platform actions that live outside this package (workflows, SMS, WhatsApp). */
  services?: ToolServices;
};

type ServiceScope = { organizationId: string; workspaceId: string };

export interface ToolServices {
  startWorkflow(scope: ServiceScope, workflowId: string, input: Record<string, unknown>, startedBy: string): Promise<{ executionId: string }>;
  sendSms(
    scope: ServiceScope,
    sms: { phoneNumberId: string; to: string; text: string; idempotencyKey: string; dlt?: { entityId: string; senderId: string; templateId: string } },
  ): Promise<{ messageId: string }>;
  /** `template`: an approved template (needed outside 24 hours of the customer's last message); `text` is then its filled-in body. */
  sendWhatsApp(
    scope: ServiceScope & { employeeId: string },
    message: {
      to: string;
      text: string;
      customerId: string;
      conversationId: string;
      template?: { name: string; language: string; variables: string[]; contentSid?: string };
      /** A file by its public https link; `text` is the caption. */
      media?: { url: string; kind: "image" | "document" | "video" | "audio"; filename?: string };
    },
  ): Promise<void>;
  /** The organization's CRM (capture_lead): null when none is connected. Absent where there is none (tests). */
  syncCrm?: CrmSync;
  /** The workspace's connected Google Calendar. Absent where there is none (tests). */
  calendar?: CalendarSync;
  /** The row of a Google Sheet (its sealed link) whose `column` matches `value`; throws `ToolError` when the sheet cannot be read. */
  sheetLookup?(scope: ServiceScope, q: { sheet: string; column: string; value: string }): Promise<{ row: Record<string, string> | null }>;
  /** Tavily results for a query, cached 24 h per organization; throws `ToolError` with no key or no answer. */
  webSearch?(scope: ServiceScope, query: string): Promise<{ title: string; url: string; snippet: string }[]>;
}

/** A booking's copy on an external calendar. */
export type ExternalEventRef = { provider: "google" | "calcom" | "calendly"; id: string };

/**
 * The workspace's external calendar (Google, Cal.com or Calendly). Never throws: with none connected, or when the
 * provider fails (logged and shown in the dashboard), it reads no busy times and copies nothing, and the built-in
 * calendar carries on alone.
 */
export interface CalendarSync {
  /** Busy times on the external calendar overlapping [from, to), leaving out the copies of our own bookings. */
  busy(scope: ServiceScope, from: Date, to: Date): Promise<{ startsAt: Date; endsAt: Date }[]>;
  /** Copies a booking there; null when not copied. */
  push(
    scope: ServiceScope,
    event: { id: string; title: string; notes?: string | null; attendee?: string | null; attendeeEmail?: string | null; timezone: string; startsAt: Date; endsAt: Date },
  ): Promise<{ ref: ExternalEventRef; meetingUrl: string | null } | null>;
  /**
   * The ref now holding the booking (a provider that cannot move cancels and books again); null when not moved (keep the
   * old ref); "lost" when the old copy is gone and the new one failed (forget the ref).
   */
  move(scope: ServiceScope, ref: ExternalEventRef, startsAt: Date, endsAt: Date): Promise<ExternalEventRef | "lost" | null>;
  cancel(scope: ServiceScope, ref: ExternalEventRef): Promise<void>;
}

/**
 * Sends one email through the provider that serves `scope` (Phase 14: workflow, employee, organization default, platform).
 * `testMode` when none is configured: nothing is delivered. Throws `ToolError` when the provider refuses.
 */
export interface Mailer {
  send(
    /** `html`: a designed version; without it the sender wraps `text` in the customer email template. */
    email: { to: string; subject: string; text: string; html?: string; idempotencyKey: string },
    scope?: { organizationId: string; workspaceId?: string; employeeId?: string; workflowId?: string },
  ): Promise<{ messageId: string; testMode?: boolean }>;
}

/** Every tool is described by one of these. Nothing about it is provider-specific. */
export type ToolDefinition<Input = unknown, Output = unknown, Config = unknown> = {
  name: ToolName;
  /** For people: shown in the dashboard. */
  title: string;
  /** For the model: when to use the tool and what it does. */
  description: string;
  input: z.ZodType<Input>;
  output: z.ZodType<Output>;
  config: z.ZodType<Config>;
  /** What granting the tool allows, e.g. "calendar:write". */
  permissions: readonly string[];
  timeoutMs: number;
  retry: RetryPolicy;
  /** The model-facing description for one employee's grant, when it depends on the config (e.g. which column is searched). */
  describe?(config: Config): string;
  execute(input: Input, context: ToolContext<Config>): Promise<Output>;
};

// Each tool is typed by its own schemas; the registry holds them side by side.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyTool = ToolDefinition<any, any, any>;

/**
 * A failure the tool expects. Its message is shown to the model, so keep it plain and free of
 * secrets. Anything else a tool throws reaches the model as "the tool failed".
 */
export class ToolError extends Error {
  /** Whether trying again might work (a timeout or 5xx, never a bad request). */
  retryable: boolean;

  constructor(message: string, retryable = false) {
    super(message);
    this.retryable = retryable;
  }
}

/** Defines a tool with its types inferred from its schemas. */
export const defineTool = <Input, Output, Config>(tool: ToolDefinition<Input, Output, Config>) => tool;

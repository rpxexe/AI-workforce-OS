// How the Tools card names and groups tools for people. The catalog's title/description are written
// for the AI and stay as they are. Plain functions, so Node can run tool-catalog.test.ts directly.
import { toolConfigSchemas, type ToolInfo, type ToolName } from "@workforce/shared";
import { toConfig, type ToolDraft } from "./tool-config.ts";

export type ToolGroup = "Calendar" | "Customers & leads" | "Messages" | "Phone calls" | "Automations & integrations" | "Other";

export const TOOL_GROUPS: readonly ToolGroup[] = ["Calendar", "Customers & leads", "Messages", "Phone calls", "Automations & integrations", "Other"];

type Copy = { label: string; blurb: string; group: ToolGroup };

const COPY: Record<ToolName, Copy> = {
  calendar_book_meeting: { label: "Book meetings", blurb: "Books a time with the customer in your calendar.", group: "Calendar" },
  calendar_check_availability: { label: "Check availability", blurb: "Looks up free and busy times on a day.", group: "Calendar" },
  calendar_reschedule: { label: "Reschedule a booking", blurb: "Moves a customer's booking to a new time.", group: "Calendar" },
  calendar_cancel: { label: "Cancel a booking", blurb: "Cancels a customer's booking after they confirm.", group: "Calendar" },
  lookup_customer: { label: "Look up the customer", blurb: "Reads what you already know about this customer.", group: "Customers & leads" },
  update_customer: { label: "Update customer details", blurb: "Saves new details the customer shares.", group: "Customers & leads" },
  create_note: { label: "Add a note", blurb: "Leaves a note about the customer for your team.", group: "Customers & leads" },
  create_task: { label: "Add a follow-up task", blurb: "Creates a follow-up task for your team.", group: "Customers & leads" },
  capture_lead: { label: "Capture leads", blurb: "Saves lead details, like need or budget.", group: "Customers & leads" },
  send_email: { label: "Email", blurb: "Sends confirmations and details the customer asked for.", group: "Messages" },
  send_sms: { label: "SMS", blurb: "Texts the customer, like a booking confirmation.", group: "Messages" },
  send_whatsapp: { label: "WhatsApp", blurb: "Messages the customer on WhatsApp.", group: "Messages" },
  schedule_callback: { label: "Schedule a callback", blurb: "Calls the customer back at a time they choose.", group: "Phone calls" },
  end_call: { label: "End the call", blurb: "Hangs up politely once the caller is done.", group: "Phone calls" },
  send_dtmf: { label: "Press keys", blurb: "Chooses options in automated phone menus.", group: "Phone calls" },
  run_workflow: { label: "Start a workflow", blurb: "Runs one of the workflows you allow.", group: "Automations & integrations" },
  http_request: { label: "Call approved APIs", blurb: "Looks up or sends data on websites you approve.", group: "Automations & integrations" },
  sheets_lookup: { label: "Look up a Google Sheet", blurb: "Reads a customer's row from a sheet you share.", group: "Automations & integrations" },
  web_search: { label: "Search the web", blurb: "Searches the web. Needs a Tavily key in Settings > Providers.", group: "Automations & integrations" },
  send_webhook: { label: "Webhook to your systems", blurb: "Tells your own systems when something happens.", group: "Automations & integrations" },
};

export const toolCopy = (tool: ToolInfo): Copy => COPY[tool.name] ?? { label: tool.title, blurb: "", group: "Other" };

/** Groups in TOOL_GROUPS order, empty ones dropped, catalog order kept inside a group. */
export const groupTools = (catalog: ToolInfo[]) =>
  TOOL_GROUPS.map((group) => ({ group, tools: catalog.filter((t) => toolCopy(t).group === group) })).filter((g) => g.tools.length > 0);

/** Tools with a settings panel. */
export const HAS_SETTINGS: ReadonlySet<ToolName> = new Set<ToolName>([
  "calendar_book_meeting",
  "http_request",
  "send_webhook",
  "run_workflow",
  "send_sms",
  "schedule_callback",
  "capture_lead",
  "sheets_lookup",
]);

/** The tool's settings as they stand would not save. */
export const needsSetup = (name: ToolName, d: ToolDraft) => !toolConfigSchemas[name].safeParse(toConfig(name, d)).success;

/**
 * The first problem in each tool's config, checked with the schemas the API validates with.
 * A tool the API knows but this dashboard build does not is left for the API to check.
 */
export const invalidTools = (tools: { name: ToolName; config: Record<string, unknown> }[]): Partial<Record<ToolName, string>> =>
  Object.fromEntries(
    tools.flatMap(({ name, config }) => {
      const parsed = toolConfigSchemas[name]?.safeParse(config);
      return !parsed || parsed.success ? [] : [[name, parsed.error.issues[0]?.message ?? "Check these settings"]];
    }),
  );

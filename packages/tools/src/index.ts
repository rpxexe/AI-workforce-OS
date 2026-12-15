// The AI employee tool system. The model never touches the server or the network directly: it
// can only name a registered tool, and `ToolExecutor` checks permission, validates the input,
// runs the tool with a timeout and retry policy, and writes an audit row.
import { createToolRegistry } from "./registry.ts";
import { calendarTool } from "./tools/calendar.ts";
import { calendarAvailabilityTool, calendarCancelTool, calendarRescheduleTool } from "./tools/calendar-manage.ts";
import { createNoteTool, createTaskTool, lookupCustomerTool, updateCustomerTool } from "./tools/customer.ts";
import { emailTool } from "./tools/email.ts";
import { httpRequestTool } from "./tools/http-request.ts";
import { captureLeadTool } from "./tools/lead.ts";
import { callbackTool } from "./tools/callback.ts";
import { smsTool } from "./tools/sms.ts";
import { whatsappTool } from "./tools/whatsapp.ts";
import { endCallTool } from "./tools/end-call.ts";
import { sendDtmfTool } from "./tools/send-dtmf.ts";
import { runWorkflowTool } from "./tools/workflow.ts";
import { webhookTool } from "./tools/webhook.ts";
import { sheetsLookupTool } from "./tools/sheets.ts";
import { webSearchTool } from "./tools/web-search.ts";

export { createToolExecutor, type ToolExecutor, type ToolOutcome, type ToolScope } from "./executor.ts";
export { isPrivateAddress, publicLookup, resolver, safeFetch } from "./net.ts";
export { createToolRegistry, type ToolRegistry } from "./registry.ts";
export { localTime, reminderAt, zonedTime } from "./tools/calendar.ts";
export { customerPhone } from "./recipient.ts";
export { defineTool, ToolError, type AnyTool, type CalendarSync, type ExternalEventRef, type Mailer, type RetryPolicy, type ToolContext, type ToolDefinition, type ToolServices } from "./types.ts";

/** Every tool the platform offers. */
export const toolRegistry = createToolRegistry([calendarTool, calendarAvailabilityTool, calendarRescheduleTool, calendarCancelTool, lookupCustomerTool, updateCustomerTool, createNoteTool, createTaskTool, captureLeadTool, smsTool, whatsappTool, runWorkflowTool, callbackTool, endCallTool, sendDtmfTool, emailTool, httpRequestTool, webhookTool, sheetsLookupTool, webSearchTool]);

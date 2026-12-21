import { toolConfigSchemas } from "@workforce/shared";
import { z } from "zod";
import { customerPhone } from "../recipient.ts";
import { defineTool, ToolError } from "../types.ts";

/** How many values a template body takes: its highest {{n}}. */
export const templateSlots = (text: string) => Math.max(0, ...[...text.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1])));

/** The body with each {{n}} replaced by the n-th value. */
export const fillTemplate = (text: string, variables: string[]) => text.replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n: string) => variables[Number(n) - 1] ?? "");

const DESCRIPTION =
  "Send a WhatsApp message to the current customer. The number is chosen for you. If the number comes from the customer's profile rather than the call, read it back and get their confirmation before using this. WhatsApp only allows free text (text) within 24 hours of the customer's last message. To write first, or after 24 hours, send an approved template: give its name in template and the values for its {{1}}, {{2}}... in variables, in order. To send one of the business's files (within 24 hours), give its name in file; text is then its caption.";

export const whatsappTool = defineTool({
  name: "send_whatsapp",
  title: "WhatsApp: send a message",
  description: DESCRIPTION,
  input: z.object({
    text: z.string().trim().min(1).max(1000).optional(),
    template: z.string().trim().min(1).optional(),
    variables: z.array(z.string().trim().min(1).max(200)).max(10).optional(),
    file: z.string().trim().min(1).optional(),
  }),
  // `to` must stay in the output: the executor stores it and customerPhone reads it for the one-number-per-conversation rule.
  output: z.object({ to: z.string(), verified: z.boolean(), sent: z.literal(true), template: z.string().optional(), file: z.string().optional() }),
  config: toolConfigSchemas.send_whatsapp,
  permissions: ["whatsapp:send"],
  retry: { attempts: 1, backoffMs: 0 },
  timeoutMs: 15_000,
  // The admin's files by name, so the model never makes up a link.
  describe: (config) =>
    config?.files?.length ? `${DESCRIPTION} Files you can send: ${config.files.map((f) => `"${f.name}" (${f.kind})`).join(", ")}.` : DESCRIPTION,
  async execute({ text, template, variables = [], file }, ctx) {
    if (!ctx.services) throw new ToolError("WhatsApp is not available here");
    const templates = ctx.config.templates ?? [];
    const found = template ? templates.find((t) => t.name === template) : undefined;
    if (template && !found) throw new ToolError(`Unknown template "${template}". Approved templates: ${templates.map((t) => t.name).join(", ") || "none is set up"}`);
    if (found && templateSlots(found.text) !== variables.length) throw new ToolError(`Template "${found.name}" needs ${templateSlots(found.text)} values`);
    const files = ctx.config.files ?? [];
    const attached = file ? files.find((f) => f.name.toLowerCase() === file.toLowerCase()) : undefined;
    if (file && !attached) throw new ToolError(`Unknown file "${file}". Files: ${files.map((f) => f.name).join(", ") || "none is set up"}`);
    if (found && attached) throw new ToolError("A template cannot carry a file: send them one after the other");
    if (!found && !text && !attached) throw new ToolError("Give the message in text, a file, or an approved template");
    const { to, verified } = await customerPhone(ctx, "send_whatsapp");
    // customerPhone has already refused a missing customer.
    await ctx.services.sendWhatsApp(
      { organizationId: ctx.organizationId, workspaceId: ctx.workspaceId, employeeId: ctx.employeeId },
      {
        to,
        text: found ? fillTemplate(found.text, variables) : (text ?? ""),
        customerId: ctx.customerId ?? "",
        conversationId: ctx.conversationId,
        ...(found && { template: { name: found.name, language: found.language, variables, ...(found.contentSid && { contentSid: found.contentSid }) } }),
        ...(attached && { media: { url: attached.url, kind: attached.kind, filename: attached.name } }),
      },
    );
    return { to, verified, sent: true as const, ...(found && { template: found.name }), ...(attached && { file: attached.name }) };
  },
});

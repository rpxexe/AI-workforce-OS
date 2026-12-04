import { toolConfigSchemas } from "@workforce/shared";
import { z } from "zod";
import { customerPhone } from "../recipient.ts";
import { defineTool, ToolError } from "../types.ts";

const VAR = "{#var#}";

export const smsTool = defineTool({
  name: "send_sms",
  title: "SMS: send a text message",
  description:
    "Send a text message to the current customer's phone, for example a booking confirmation. The number is chosen for you. If the number comes from the customer's profile rather than the call, read it back and get their confirmation before using this. Numbers starting +91 need a registered template: give its name in template and the values in variables, in order. Other numbers take body.",
  input: z.object({
    body: z.string().trim().min(1).max(1000).optional(),
    template: z.string().trim().min(1).optional(),
    variables: z.array(z.string().trim().min(1).max(30)).max(10).optional(),
  }),
  // `to` must stay in the output: the executor stores it and customerPhone reads it for the one-number-per-conversation rule.
  output: z.object({ to: z.string(), verified: z.boolean(), messageId: z.string() }),
  config: toolConfigSchemas.send_sms,
  permissions: ["sms:send"],
  retry: { attempts: 1, backoffMs: 0 },
  timeoutMs: 15_000,
  async execute({ body, template, variables = [] }, ctx) {
    if (!ctx.services) throw new ToolError("SMS is not available here");
    const { to, verified } = await customerPhone(ctx, "send_sms");
    const dlt = ctx.config.dlt;
    const found = template ? dlt?.templates.find((t) => t.name === template) : undefined;
    const indian = to.startsWith("+91");
    if (indian && !found) throw new ToolError(`Indian numbers need a registered template: ${dlt?.templates.map((t) => t.name).join(", ") || "none is set up"}`);
    if (template && !found && !body) throw new ToolError(`Unknown template: ${template}`);

    let text = body ?? "";
    if (found) {
      if (found.text.split(VAR).length - 1 !== variables.length) throw new ToolError(`Template "${found.name}" needs ${found.text.split(VAR).length - 1} values`);
      let i = 0;
      text = found.text.replaceAll(VAR, () => variables[i++] ?? "");
    }
    if (!text) throw new ToolError("Give the message text in body");
    const { messageId } = await ctx.services.sendSms(
      { organizationId: ctx.organizationId, workspaceId: ctx.workspaceId },
      { phoneNumberId: ctx.config.phoneNumberId, to, text, idempotencyKey: ctx.executionId, ...(indian && found && dlt && { dlt: { entityId: dlt.entityId, senderId: dlt.senderId, templateId: found.templateId } }) },
    );
    return { to, verified, messageId };
  },
});

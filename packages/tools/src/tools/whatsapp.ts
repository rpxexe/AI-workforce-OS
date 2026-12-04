import { toolConfigSchemas } from "@workforce/shared";
import { z } from "zod";
import { customerPhone } from "../recipient.ts";
import { defineTool, ToolError } from "../types.ts";

export const whatsappTool = defineTool({
  name: "send_whatsapp",
  title: "WhatsApp: send a message",
  description:
    "Send a WhatsApp message to the current customer. The number is chosen for you. If the number comes from the customer's profile rather than the call, read it back and get their confirmation before using this. WhatsApp only allows free text within 24 hours of the customer's last message; otherwise the send is refused and the reason is returned.",
  input: z.object({ text: z.string().trim().min(1).max(1000) }),
  // `to` must stay in the output: the executor stores it and customerPhone reads it for the one-number-per-conversation rule.
  output: z.object({ to: z.string(), verified: z.boolean(), sent: z.literal(true) }),
  config: toolConfigSchemas.send_whatsapp,
  permissions: ["whatsapp:send"],
  retry: { attempts: 1, backoffMs: 0 },
  timeoutMs: 15_000,
  async execute({ text }, ctx) {
    if (!ctx.services) throw new ToolError("WhatsApp is not available here");
    const { to, verified } = await customerPhone(ctx, "send_whatsapp");
    // customerPhone has already refused a missing customer.
    await ctx.services.sendWhatsApp(
      { organizationId: ctx.organizationId, workspaceId: ctx.workspaceId, employeeId: ctx.employeeId },
      { to, text, customerId: ctx.customerId ?? "", conversationId: ctx.conversationId },
    );
    return { to, verified, sent: true as const };
  },
});

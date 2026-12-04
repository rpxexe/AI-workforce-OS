// Which phone number SMS, WhatsApp and callbacks may use. The model never picks it: a verified
// caller id / WhatsApp number wins, otherwise one profile number per conversation.
import { prisma } from "@workforce/database";
import { ToolError, type ToolContext } from "./types.ts";

const E164 = /^\+[1-9]\d{6,14}$/;
const PHONE_TOOLS = ["send_sms", "send_whatsapp", "schedule_callback", "run_workflow"];

export async function customerPhone(ctx: ToolContext<unknown>, tool: string): Promise<{ to: string; verified: boolean }> {
  if (!ctx.customerId) throw new ToolError("This conversation has no identified customer");
  const customer = await prisma.customer.findFirst({
    where: { id: ctx.customerId, organizationId: ctx.organizationId, workspaceId: ctx.workspaceId },
    select: { externalId: true, profile: { select: { phone: true } } },
  });
  if (!customer) throw new ToolError("This conversation has no identified customer");
  if (E164.test(customer.externalId)) return { to: customer.externalId, verified: true };

  // shortcut: only 10-digit Indian mobiles get +91 guessed; anything else must already be E.164
  const raw = (customer.profile?.phone ?? "").replace(/[\s-]/g, "");
  const to = /^[6-9]\d{9}$/.test(raw) ? `+91${raw}` : raw;
  if (!E164.test(to)) throw new ToolError("Ask the customer for their phone number and save it with update_customer first");

  const used = await prisma.toolExecution.findMany({
    where: { organizationId: ctx.organizationId, workspaceId: ctx.workspaceId, conversationId: ctx.conversationId, tool: { in: PHONE_TOOLS }, status: "SUCCEEDED" },
    select: { output: true },
  });
  for (const { output } of used) {
    const prev = (output as { to?: unknown } | null)?.to;
    if (typeof prev === "string" && prev !== to) throw new ToolError(`This conversation already used …${prev.slice(-4)}; a different number cannot be used`);
  }
  void tool;
  return { to, verified: false };
}

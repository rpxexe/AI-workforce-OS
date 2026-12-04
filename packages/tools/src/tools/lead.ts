import { prisma } from "@workforce/database";
import { crmRecordOf, toolConfigSchemas } from "@workforce/shared";
import { z } from "zod";
import { defineTool, ToolError, type ToolContext } from "../types.ts";
import { save } from "./customer.ts";

export const captureLeadTool = defineTool({
  name: "capture_lead",
  title: "Capture a lead",
  description: "Save the details of a sales lead the customer gave you, such as name, phone, email, need or budget. Only the configured lead fields are accepted. Never save ID or card numbers.",
  input: z.object({ fields: z.record(z.string(), z.string().trim().min(1).max(200)).refine((f) => Object.keys(f).length > 0, "Give at least one field") }),
  output: z.object({ saved: z.array(z.string()), webhook: z.enum(["sent", "failed", "none"]), crm: z.enum(["synced", "failed", "none"]) }),
  config: toolConfigSchemas.capture_lead,
  permissions: ["customer:write"],
  retry: { attempts: 1, backoffMs: 0 },
  timeoutMs: 10_000,
  async execute({ fields }, ctx) {
    for (const key of Object.keys(fields)) if (!ctx.config.fields.includes(key)) throw new ToolError(`Unknown lead field: ${key}`);
    // Name, email and phone are identity facts so they reach the customer profile; the rest are lead facts.
    const facts = Object.entries(fields).map(([key, value]) => ({ category: ["name", "email", "phone"].includes(key) ? "identity" : "lead", key, value }));
    facts.push({ category: "lead", key: "lead_source", value: ctx.channel }, { category: "lead", key: "lead_captured_at", value: new Date().toISOString() });
    const saved = await save(ctx, "capture_lead", facts);
    const crm = await syncLead(ctx, fields);
    if (!ctx.config.webhookUrl) return { saved, webhook: "none" as const, crm };
    try {
      const res = await ctx.fetch(ctx.config.webhookUrl, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": ctx.executionId },
        body: JSON.stringify({ type: "lead.captured", employeeId: ctx.employeeId, customerId: ctx.customerId, conversationId: ctx.conversationId, fields }),
        signal: ctx.signal,
      });
      await res.body?.cancel();
      return { saved, webhook: res.ok ? ("sent" as const) : ("failed" as const), crm };
    } catch {
      return { saved, webhook: "failed" as const, crm };
    }
  },
});

/**
 * Sends the lead to the organization's CRM, with the profile's identity where the lead lacks it. The lead is already in
 * memory, so a CRM refusal is reported, not thrown; without an email or phone there is no one to match, so nothing is sent.
 */
async function syncLead(ctx: ToolContext<unknown>, fields: Record<string, string>): Promise<"synced" | "failed" | "none"> {
  if (!ctx.services?.syncCrm || !ctx.customerId) return "none";
  const profile = await prisma.customerProfile.findUnique({ where: { customerId: ctx.customerId }, select: { name: true, email: true, phone: true, company: true } });
  const known = Object.fromEntries(Object.entries(profile ?? {}).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== ""));
  const record = crmRecordOf("", { ...known, ...fields }, ctx.channel);
  if (!record.email && !record.phone) return "none";
  try {
    return (await ctx.services.syncCrm({ organizationId: ctx.organizationId, workspaceId: ctx.workspaceId }, record)) ? "synced" : "none";
  } catch {
    return "failed";
  }
}

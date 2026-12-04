import { prisma } from "@workforce/database";
import { toolConfigSchemas } from "@workforce/shared";
import { z } from "zod";
import { customerPhone } from "../recipient.ts";
import { defineTool, ToolError } from "../types.ts";

export const runWorkflowTool = defineTool({
  name: "run_workflow",
  title: "Workflow: start",
  description:
    "Start one of the workflows listed under \"Workflows you can start with run_workflow\" in your instructions. Pass its id and any details it needs as input. It runs in the background; the result is only the run id.",
  input: z.object({ workflowId: z.string().trim().min(1).max(100), input: z.record(z.string(), z.unknown()).default({}) }),
  // `to` is the number handed to the workflow: customerPhone reads it for the one-number-per-conversation rule.
  output: z.object({ executionId: z.string(), to: z.string().optional() }),
  config: toolConfigSchemas.run_workflow,
  permissions: ["workflow:run"],
  retry: { attempts: 1, backoffMs: 0 },
  timeoutMs: 10_000,
  async execute({ workflowId, input }, ctx) {
    if (!ctx.services) throw new ToolError("Workflows are not available here");
    if (!ctx.config.workflowIds.includes(workflowId)) throw new ToolError("That workflow is not available");
    // A workflow's own conversations and calls may not start more workflows: that would loop.
    const scope = { organizationId: ctx.organizationId, workspaceId: ctx.workspaceId };
    const placed = await prisma.call.findFirst({
      where: { ...scope, workflowId: { not: null }, OR: [{ conversationId: ctx.conversationId }, ...(ctx.callId ? [{ id: ctx.callId }] : [])] },
      select: { id: true },
    });
    if (ctx.channel === "workflow" || placed) throw new ToolError("This conversation was started by a workflow");

    const customer: Record<string, string> = {};
    if (ctx.customerId) {
      const row = await prisma.customer.findFirst({ where: { id: ctx.customerId, ...scope }, select: { profile: { select: { email: true, name: true } } } });
      customer.id = ctx.customerId;
      if (row?.profile?.email) customer.email = row.profile.email;
      if (row?.profile?.name) customer.name = row.profile.name;
      // No usable number is fine here: the workflow just gets no phone.
      await customerPhone(ctx, "run_workflow").then(({ to }) => void (customer.phone = to), () => {});
    }
    // Expected engine refusals arrive as ToolError (app.ts); anything else is a bug the executor logs and hides from the model.
    const started = await ctx.services.startWorkflow(scope, workflowId, { input, customer, conversationId: ctx.conversationId }, `employee:${ctx.employeeId}`);
    return customer.phone ? { ...started, to: customer.phone } : started;
  },
});

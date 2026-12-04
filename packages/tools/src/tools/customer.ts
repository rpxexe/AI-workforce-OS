import { randomBytes } from "node:crypto";
import { prisma } from "@workforce/database";
import { factWrites, validFact, type Fact } from "@workforce/memory";
import { toolConfigSchemas } from "@workforce/shared";
import { z } from "zod";
import { defineTool, ToolError, type ToolContext } from "../types.ts";

const common = { retry: { attempts: 1, backoffMs: 0 }, timeoutMs: 5_000 } as const;
const text = (max: number) => z.string().trim().min(1).max(max);

async function ownCustomer(ctx: ToolContext<unknown>): Promise<string> {
  if (!ctx.customerId) throw new ToolError("This conversation has no identified customer");
  const customer = await prisma.customer.findFirst({
    where: { id: ctx.customerId, organizationId: ctx.organizationId, workspaceId: ctx.workspaceId },
    select: { id: true },
  });
  if (!customer) throw new ToolError("This conversation has no identified customer");
  return customer.id;
}

/** Validates, stores the facts and writes the audit row in one transaction. Audit detail names keys, never values. */
export async function save(ctx: ToolContext<unknown>, tool: string, raw: { category: string; key: string; value: string }[]): Promise<string[]> {
  const customerId = await ownCustomer(ctx);
  const facts: Fact[] = raw.map((r) => {
    // validFact stores at most 200 characters and also returns null for these; say which it is.
    if (r.value.length > 200) throw new ToolError("That is too long to save: use at most 200 characters");
    const fact = validFact({ ...r, confidence: 1 });
    if (!fact) throw new ToolError("That looks like an ID or card number, which is not stored");
    return fact;
  });
  const keys = [...new Set(facts.map((f) => f.key))];
  await prisma.$transaction([
    ...factWrites(customerId, facts, ctx.conversationId),
    prisma.customerAuditLog.create({
      data: { organizationId: ctx.organizationId, workspaceId: ctx.workspaceId, customerId, action: "employee_update", actorId: `employee:${ctx.employeeId}`, detail: { tool, keys } },
    }),
  ]);
  return keys;
}

/** Unique per call: minute stamp in the employee's time zone plus 4 random hex digits. */
function stamp(prefix: string, timezone: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date())
      .map((x) => [x.type, x.value]),
  );
  return `${prefix}_${p.year}${p.month}${p.day}${p.hour}${p.minute}_${randomBytes(2).toString("hex")}`;
}

export const lookupCustomerTool = defineTool({
  name: "lookup_customer",
  title: "Customer: look up",
  description: "Read what is saved about the customer in this conversation: profile and remembered facts.",
  input: z.object({}),
  output: z.object({
    name: z.string().nullable(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    company: z.string().nullable(),
    memories: z.array(z.object({ category: z.string(), key: z.string(), value: z.string() })),
  }),
  config: toolConfigSchemas.lookup_customer,
  permissions: ["customer:read"],
  retry: { attempts: 2, backoffMs: 200 },
  timeoutMs: 5_000,
  async execute(_input, ctx) {
    const id = await ownCustomer(ctx);
    const c = await prisma.customer.findFirstOrThrow({
      where: { id, organizationId: ctx.organizationId, workspaceId: ctx.workspaceId },
      select: { profile: true, memories: { orderBy: { updatedAt: "desc" }, take: 50, select: { category: true, key: true, value: true } } },
    });
    return { name: c.profile?.name ?? null, email: c.profile?.email ?? null, phone: c.profile?.phone ?? null, company: c.profile?.company ?? null, memories: c.memories };
  },
});

export const updateCustomerTool = defineTool({
  name: "update_customer",
  title: "Customer: update",
  description: "Save what the customer told you: their name, email, phone or company, and facts or preferences worth remembering. Never save ID or card numbers.",
  input: z.object({
    profile: z.object({ name: text(100).optional(), email: text(200).optional(), phone: text(30).optional(), company: text(100).optional() }).optional(),
    memories: z.array(z.object({ category: z.enum(["identity", "preference", "fact"]), key: text(40), value: text(200) })).max(10).optional(),
  }),
  output: z.object({ updated: z.array(z.string()) }),
  config: toolConfigSchemas.update_customer,
  permissions: ["customer:write"],
  ...common,
  async execute(input, ctx) {
    const profile = Object.entries(input.profile ?? {}).map(([key, value]) => ({ category: "identity", key, value: value as string }));
    const updated = await save(ctx, "update_customer", [...profile, ...(input.memories ?? [])]);
    return { updated };
  },
});

export const createNoteTool = defineTool({
  name: "create_note",
  title: "Customer: add a note",
  description: "Add a short note about the customer for the team to read later.",
  input: z.object({ text: text(200) }),
  output: z.object({ saved: z.string() }),
  config: toolConfigSchemas.create_note,
  permissions: ["customer:write"],
  ...common,
  async execute(input, ctx) {
    const [key] = await save(ctx, "create_note", [{ category: "fact", key: stamp("note", ctx.timezone), value: input.text }]);
    return { saved: key as string };
  },
});

export const createTaskTool = defineTool({
  name: "create_task",
  title: "Customer: add a follow-up task",
  description: "Record a follow-up task for the team about this customer, optionally with a due date (YYYY-MM-DD) and time (HH:MM, company local time).",
  input: z.object({
    text: text(140), // 140 + longest due suffix (24 + 32-char zone = 56) stays under 200
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional(),
    dueTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM, 24-hour").optional(),
  }),
  output: z.object({ saved: z.string() }),
  config: toolConfigSchemas.create_task,
  permissions: ["customer:write"],
  ...common,
  async execute(input, ctx) {
    const due = input.dueDate ? ` (due ${input.dueDate}${input.dueTime ? ` ${input.dueTime}` : ""} ${ctx.timezone})` : "";
    const [key] = await save(ctx, "create_task", [{ category: "follow_up", key: stamp("task", ctx.timezone), value: input.text + due }]);
    return { saved: key as string };
  },
});

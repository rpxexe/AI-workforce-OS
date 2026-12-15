// Phase G1 simulations: an AI caller plays a customer against an employee, and the employee's granted tools
// answer with made-up successes. Nothing here books, sends or writes anywhere outside the conversation.
import { randomUUID } from "node:crypto";
import type { ChatMessage, ToolSpec } from "@workforce/ai-provider";
import type { ToolExecutor, ToolOutcome } from "@workforce/tools";

/** The caller writes this when its goal is met (or cannot be); the simulation stops there. */
export const END_MARK = "[END]";

export const CALLER_PROMPT = "You are role-playing a customer who is chatting with a business's AI employee, so the business can test it.";

export function callerSystem(c: { persona: string; goal: string }): string {
  return [
    CALLER_PROMPT,
    `Who you are: ${c.persona}`,
    `What you want: ${c.goal}`,
    `Write only the customer's next message: short, natural, in character. Never say you are an AI or a test. When your goal is met, or clearly cannot be met, end that message with ${END_MARK}.`,
  ].join("\n\n");
}

/** The chat as the caller sees it: its own lines are the assistant's, the employee's replies the user's. */
export function callerView(lines: { role: "customer" | "employee"; content: string }[]): ChatMessage[] {
  const opening: ChatMessage = { role: "user", content: "(The chat has started. Write your first message.)" };
  return [opening, ...lines.map((l): ChatMessage => ({ role: l.role === "customer" ? "assistant" : "user", content: l.content }))];
}

type JsonSchema = { type?: string | string[]; properties?: Record<string, JsonSchema>; required?: string[] };

const typeOk = (value: unknown, type: string) =>
  type === "integer" ? Number.isInteger(value)
  : type === "number" ? typeof value === "number"
  : type === "array" ? Array.isArray(value)
  : type === "object" ? typeof value === "object" && value !== null && !Array.isArray(value)
  : type === "null" ? value === null
  : typeof value === type;

/** The first field the input gets wrong against the spec's top level (missing or of the wrong type), else null. */
function invalidField(input: unknown, schema: JsonSchema): string | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return "input";
  const values = input as Record<string, unknown>;
  for (const field of schema.required ?? []) if (values[field] === undefined) return field;
  for (const [field, value] of Object.entries(values)) {
    const type = schema.properties?.[field]?.type;
    if (value === undefined || type === undefined) continue;
    if (!(Array.isArray(type) ? type : [type]).some((t) => typeOk(value, t))) return field;
  }
  return null;
}

function fakeResult(tool: string, input: Record<string, unknown>): Record<string, unknown> {
  if (tool === "calendar_book_meeting") return { status: "booked", start: `${input.date}T${input.time}` };
  if (tool.startsWith("send_") || tool.includes("email")) return { status: "sent" };
  if (tool.includes("lookup") || tool.includes("search") || tool.startsWith("get_")) return { found: true, note: "simulated record" };
  return { status: "done" };
}

/**
 * Validates input and answers a fake success; never calls the real tool. `validate` (the tool's own input schema, as
 * the real executor uses it) returns the issues or null; without it only the spec's required fields and types are checked.
 */
export function simulatedExecutor(specs: ToolSpec[], validate?: (name: string, input: unknown) => string | null): ToolExecutor {
  const byName = new Map(specs.map((s) => [s.name, s]));
  return {
    async execute(call): Promise<ToolOutcome> {
      const executionId = `sim_${randomUUID()}`;
      const spec = byName.get(call.name);
      const field = !spec ? "tool" : validate ? validate(call.name, call.input) : invalidField(call.input, spec.inputSchema as JsonSchema);
      if (field !== null)
        return {
          executionId,
          // INVALID like the real executor: the model sees the error and no tool-failure handoff starts.
          status: "INVALID",
          result: { callId: call.id, content: JSON.stringify({ error: spec ? `Invalid input, nothing was done. ${field}` : `Unknown tool: ${call.name}` }), isError: true },
        };
      const result = { ok: true, simulated: true, ...fakeResult(call.name, call.input as Record<string, unknown>) };
      return { executionId, status: "SUCCEEDED", result: { callId: call.id, content: JSON.stringify(result), isError: false } };
    },
  };
}

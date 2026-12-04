import { toolConfigSchemas } from "@workforce/shared";
import { z } from "zod";
import { defineTool, ToolError } from "../types.ts";

export const endCallTool = defineTool({
  name: "end_call",
  title: "Call: end",
  description: "End the phone call after this reply. Say goodbye in the same reply: the call hangs up once you have finished speaking. Use it only when the caller is done or asks to hang up.",
  input: z.object({}),
  output: z.object({ ending: z.literal(true) }),
  config: toolConfigSchemas.end_call,
  permissions: ["call:end"],
  retry: { attempts: 1, backoffMs: 0 },
  timeoutMs: 5_000,
  async execute(_input, ctx) {
    if (ctx.channel !== "voice") throw new ToolError("Only available on phone calls");
    return { ending: true as const };
  },
});

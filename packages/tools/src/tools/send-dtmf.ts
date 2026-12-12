import { toolConfigSchemas } from "@workforce/shared";
import { z } from "zod";
import { defineTool, ToolError } from "../types.ts";

// The call session plays the touch tones (voice/session.ts): it reads the digits from this tool's input once it succeeds.
export const sendDtmfTool = defineTool({
  name: "send_dtmf",
  title: "Call: press keys",
  description:
    'Press keys on the phone keypad, to choose an option in an automated phone menu ("press 1 for sales"). Only when a recorded menu asks for a key, never with a person.',
  input: z.object({ digits: z.string().regex(/^[0-9*#]{1,20}$/, "Digits 0-9, * and #, at most 20").describe("The keys to press, e.g. 1 or 1234#") }),
  output: z.object({ pressed: z.string() }),
  config: toolConfigSchemas.send_dtmf,
  permissions: ["call:dtmf"],
  retry: { attempts: 1, backoffMs: 0 },
  timeoutMs: 5_000,
  async execute(input, ctx) {
    if (ctx.channel !== "voice") throw new ToolError("Only available on phone calls");
    return { pressed: input.digits };
  },
});

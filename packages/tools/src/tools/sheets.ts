import { toolConfigSchemas } from "@workforce/shared";
import { z } from "zod";
import { defineTool, ToolError } from "../types.ts";

export const sheetsLookupTool = defineTool({
  name: "sheets_lookup",
  title: "Look up a row in a Google Sheet",
  description:
    "Find the row of the company's Google Sheet whose lookup column (fixed by the company, usually phone, email or id) equals a value, and read its other columns. Read only. found is false when no row matches.",
  input: z.object({ value: z.string().trim().min(1).max(200).describe("The value to find, e.g. the customer's phone number") }),
  output: z.object({ found: z.boolean(), row: z.record(z.string(), z.string()).nullable() }),
  config: toolConfigSchemas.sheets_lookup,
  permissions: ["network:http"],
  timeoutMs: 15_000,
  retry: { attempts: 2, backoffMs: 500 },

  describe: (config) =>
    `Look up a row in the company's Google Sheet by its "${config.column}" column: pass the value to find (for example the caller's phone or email). Returns the row's columns, or found: false.`,

  async execute({ value }, ctx) {
    const { sheetLookup } = ctx.services ?? {};
    if (!sheetLookup) throw new ToolError("Sheet lookups are not available here");
    if (!ctx.config.sheet) throw new ToolError("The sheet link is not set up");
    const { row } = await sheetLookup({ organizationId: ctx.organizationId, workspaceId: ctx.workspaceId }, { sheet: ctx.config.sheet.sealed, column: ctx.config.column, value });
    return { found: row !== null, row };
  },
});

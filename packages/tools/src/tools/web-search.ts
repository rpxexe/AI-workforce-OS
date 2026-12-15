import { toolConfigSchemas } from "@workforce/shared";
import { z } from "zod";
import { defineTool, ToolError } from "../types.ts";

export const webSearchTool = defineTool({
  name: "web_search",
  title: "Search the web",
  description: "Search the web for current facts you do not know, such as opening hours, news or prices. Returns up to 5 results with a title, address and short snippet. Read only.",
  input: z.object({ query: z.string().trim().min(2).max(200).describe("What to search for") }),
  output: z.object({ results: z.array(z.object({ title: z.string(), url: z.string(), snippet: z.string() })) }),
  config: toolConfigSchemas.web_search,
  permissions: ["network:http"],
  timeoutMs: 10_000,
  retry: { attempts: 2, backoffMs: 500 },

  async execute({ query }, ctx) {
    const { webSearch } = ctx.services ?? {};
    if (!webSearch) throw new ToolError("Web search is not available here");
    return { results: await webSearch({ organizationId: ctx.organizationId, workspaceId: ctx.workspaceId }, query) };
  },
});

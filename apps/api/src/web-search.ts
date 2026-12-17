// web_search: Tavily with the organization's own key, else the platform's (charged per search), answers kept 24 h per organization.
import { createHash } from "node:crypto";
import { prisma } from "@workforce/database";
import { ToolError } from "@workforce/tools";

export type SearchResult = { title: string; url: string; snippet: string };

const DAY_MS = 24 * 3_600_000;

export const normalizeQuery = (q: string) => q.trim().toLowerCase().replace(/\s+/g, " ");

export function webSearch(deps: { keyFor(scope: { organizationId: string; workspaceId?: string }): Promise<{ apiKey: string; /** The platform's key: told of each search, to charge for it. */ used?: (latencyMs: number) => void } | null>; fetch?: typeof fetch }) {
  const http = deps.fetch ?? fetch;
  return async (scope: { organizationId: string; workspaceId?: string }, query: string): Promise<SearchResult[]> => {
    const { organizationId } = scope;
    const queryHash = createHash("sha256").update(normalizeQuery(query)).digest("hex");
    const fresh = new Date(Date.now() - DAY_MS);
    const hit = await prisma.webSearchCache.findUnique({ where: { organizationId_queryHash: { organizationId, queryHash } } });
    if (hit && hit.createdAt > fresh) return hit.results as SearchResult[];

    const key = await deps.keyFor(scope);
    if (!key) throw new ToolError("Add a Tavily API key in Settings > Providers to use web search");
    const failed = () => new ToolError("Web search did not answer: try again", true);
    const started = Date.now();
    let results: SearchResult[];
    try {
      const res = await http("https://api.tavily.com/search", {
        method: "POST",
        headers: { authorization: `Bearer ${key.apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ query: normalizeQuery(query), max_results: 5 }),
        signal: AbortSignal.timeout(8_000),
      });
      // Trouble with the platform's own account is not the customer's to fix.
      if (!res.ok && key.used) throw failed();
      if (res.status === 401 || res.status === 403) throw new ToolError("Tavily refused the key: check it in Settings > Providers");
      // Tavily's plan-limit and pay-as-you-go-limit codes (from its API docs, not tried live).
      if (res.status === 432 || res.status === 433) throw new ToolError("The Tavily account is out of credit");
      if (!res.ok) throw failed();
      const body = (await res.json()) as { results?: { title?: string; url?: string; content?: string }[] };
      results = (body.results ?? []).slice(0, 5).map((r) => ({ title: r.title ?? "", url: r.url ?? "", snippet: (r.content ?? "").slice(0, 300) }));
      key.used?.(Date.now() - started);
    } catch (err) {
      throw err instanceof ToolError ? err : failed();
    }
    await prisma.webSearchCache.upsert({
      where: { organizationId_queryHash: { organizationId, queryHash } },
      create: { organizationId, queryHash, results },
      update: { results, createdAt: new Date() },
    });
    await prisma.webSearchCache.deleteMany({ where: { organizationId, createdAt: { lt: fresh } } }).catch(() => {}); // housekeeping never fails a good search
    return results;
  };
}

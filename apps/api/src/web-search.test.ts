// web_search: one Tavily request per query a day per organization, the organization's own key, no cache for errors.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { prisma } from "@workforce/database";
import { ToolError } from "@workforce/tools";
import { normalizeQuery, webSearch } from "./web-search.ts";
import { deleteOrgs, newOrg } from "./testing.ts";

const orgA = newOrg();
const orgB = newOrg();
after(() => deleteOrgs(orgA, orgB));

const scope = (organizationId: string) => ({ organizationId, workspaceId: "ws" });
const tavily = (status = 200) => {
  const calls: { headers: Headers; body: { query: string; max_results: number } }[] = [];
  const http = (async (_url: string | URL | Request, init?: RequestInit) => {
    calls.push({ headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
    return Response.json({ results: [{ title: "T", url: "https://x.test", content: "c".repeat(400) }] }, { status });
  }) as typeof fetch;
  return { http, calls };
};
const make = async (orgs: string[]) => {
  for (const id of orgs) await prisma.organization.upsert({ where: { id }, create: { id, name: id }, update: {} });
};

test("normalizeQuery trims, lower-cases and collapses whitespace", () => {
  assert.equal(normalizeQuery("  Pune   Weather "), "pune weather");
});

test("a repeated query costs one request; 25 h old rows ask again; the key is the organization's", async () => {
  await make([orgA]);
  const { http, calls } = tavily();
  const search = webSearch({ apiKeyFor: async () => "tvly-A", fetch: http });
  const first = await search(scope(orgA), "Pune  Weather");
  assert.equal(first[0]?.snippet.length, 300);
  await search(scope(orgA), "pune weather");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.headers.get("authorization"), "Bearer tvly-A");
  assert.equal(calls[0]?.body.max_results, 5);
  await prisma.webSearchCache.updateMany({ where: { organizationId: orgA }, data: { createdAt: new Date(Date.now() - 25 * 3_600_000) } });
  await search(scope(orgA), "pune weather");
  assert.equal(calls.length, 2);
  assert.equal(await prisma.webSearchCache.count({ where: { organizationId: orgA } }), 1);
});

test("no search connection: a plain error and no request", async () => {
  const { http, calls } = tavily();
  await assert.rejects(webSearch({ apiKeyFor: async () => null, fetch: http })(scope(orgA), "x y"), (e: Error) => e instanceof ToolError && e.message === "Add a Tavily API key in Settings > Providers to use web search");
  assert.equal(calls.length, 0);
});

test("a Tavily error is a tool error and is not cached", async () => {
  await make([orgB]);
  const { http } = tavily(500);
  await assert.rejects(webSearch({ apiKeyFor: async () => "k", fetch: http })(scope(orgB), "broken"), (e: Error) => e instanceof ToolError && e.message === "Web search did not answer: try again");
  assert.equal(await prisma.webSearchCache.count({ where: { organizationId: orgB } }), 0);
});

test("two organizations searching the same text get separate rows", async () => {
  const { http, calls } = tavily();
  const search = webSearch({ apiKeyFor: async () => "k", fetch: http });
  await search(scope(orgA), "shared text");
  await search(scope(orgB), "shared text");
  assert.equal(calls.length, 2);
  assert.equal(await prisma.webSearchCache.count({ where: { queryHash: { not: "" }, organizationId: { in: [orgA, orgB] } } }), 3);
});

// Phase G2: the hosted MCP server (POST /mcp, Streamable HTTP without sessions), so AI tools can use the public API.
// Every tool is a /v1 route: the tool list comes from PUBLIC_ROUTES, and a tool call runs that route inside this process
// with the caller's own key, so the key check, scopes, rate limit, suspension and validation are the API's.
import { PUBLIC_ROUTES, type ApiScope, type OperationId } from "@workforce/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { verifyKey } from "./public/keys.ts";
import type { Counter } from "./shared.ts";

/** Newest first; a client asking for another version is offered the newest. */
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

/** Not tools: a stream cannot be a tool's answer (sendMessage returns the whole reply), and a model cannot send a file. */
const EXCLUDED: OperationId[] = ["streamMessage", "uploadDocument"];

type Spec = { method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; path: string; scope: ApiScope; summary: string; params?: z.ZodObject; query?: z.ZodObject; body?: z.ZodObject };
type Tool = { spec: Spec; info: { name: string; description: string; inputSchema: Record<string, unknown>; annotations: { readOnlyHint: boolean } } };

const snake = (name: string) => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

export const MCP_TOOLS: Map<string, Tool> = new Map(
  (Object.entries(PUBLIC_ROUTES) as [OperationId, Spec][])
    .filter(([operation]) => !EXCLUDED.includes(operation))
    .map(([operation, spec]) => {
      const fields = z.object({ ...spec.params?.shape, ...spec.query?.shape, ...spec.body?.shape });
      const inputSchema = z.toJSONSchema(fields, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
      delete inputSchema.$schema;
      const name = snake(operation);
      return [name, { spec, info: { name, description: spec.summary, inputSchema, annotations: { readOnlyHint: spec.method === "GET" } } }];
    }),
);

const rpcRequest = z.object({
  jsonrpc: z.literal("2.0"),
  /** Missing: a notification, which gets no answer. */
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
});
const callParams = z.object({ name: z.string(), arguments: z.record(z.string(), z.unknown()).default({}) });

export function mcpRoutes(app: FastifyInstance, { count, publicUrl }: { count: Counter; publicUrl: string | null }) {
  const unauthorized = (reply: FastifyReply, message: string) => {
    // Tells the client where to sign in (OAuth protected resource metadata, RFC 9728).
    if (publicUrl) reply.header("www-authenticate", `Bearer resource_metadata="${publicUrl}/.well-known/oauth-protected-resource"`);
    return reply.code(401).send({ error: message });
  };

  app.post("/mcp", { bodyLimit: 4 * 1024 * 1024 }, async (req, reply) => {
    const { authorization } = req.headers;
    const parsed = rpcRequest.safeParse(req.body);
    const id = parsed.data?.id ?? null;
    const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
    const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });

    if (parsed.data?.method === "tools/call") {
      const call = callParams.safeParse(parsed.data.params);
      const tool = call.success ? MCP_TOOLS.get(call.data.name) : undefined;
      if (!call.success || !tool) return fail(-32602, "Unknown tool");
      const { spec } = tool;
      const args = { ...call.data.arguments };
      const take = (shape: object = {}) =>
        Object.keys(shape).flatMap((name) => {
          const value = args[name];
          return value === undefined || value === null ? [] : [[name, String(value)] as const];
        });
      // A missing path value must not turn into another route.
      const path = Object.fromEntries(take(spec.params?.shape));
      const missing = Object.keys(spec.params?.shape ?? {}).find((name) => !path[name]);
      if (missing) return ok({ isError: true, content: [{ type: "text", text: `${missing} is required` }] });
      const query = new URLSearchParams(take(spec.query?.shape) as [string, string][]);
      const body = spec.body && Object.fromEntries(Object.keys(spec.body.shape).flatMap((name) => (args[name] === undefined ? [] : [[name, args[name]]])));
      const res = await app.inject({
        method: spec.method,
        url: `${spec.path.replace(/\{(\w+)\}/g, (_, name: string) => encodeURIComponent(path[name]!))}${query.size > 0 ? `?${query}` : ""}`,
        headers: { ...(authorization && { authorization }) },
        remoteAddress: req.ip, // the key's IP allowlist
        ...(body && { payload: body }),
      });
      const answer = res.json<unknown>();
      if (res.statusCode === 401) return unauthorized(reply, (answer as { error: { message: string } }).error.message);
      return ok({
        content: [{ type: "text", text: JSON.stringify(answer) }],
        ...(res.statusCode < 400 ? { structuredContent: answer } : { isError: true }),
      });
    }

    let key;
    try {
      key = await verifyKey(authorization, req.ip, req.log, count);
    } catch (err) {
      if ((err as { statusCode?: number }).statusCode === 401) return unauthorized(reply, (err as Error).message);
      throw err;
    }
    if (!parsed.success) return reply.code(400).send(fail(-32600, "Send one JSON-RPC 2.0 message"));
    const { method, params } = parsed.data;
    if (parsed.data.id === undefined) return reply.code(202).send();
    switch (method) {
      case "initialize": {
        const asked = params?.protocolVersion;
        return ok({
          protocolVersion: typeof asked === "string" && PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: "ai-workforce", version: "0.1.0" },
          instructions: "Manage AI employees, conversations, calls, call lists and knowledge in one workspace. Calls and messages reach real people: confirm with the user before placing or sending them.",
        });
      }
      case "ping":
        return ok({});
      case "tools/list":
        return ok({ tools: [...MCP_TOOLS.values()].filter((t) => key.scopes.includes(t.spec.scope)).map((t) => t.info) });
      default:
        return fail(-32601, `Unknown method ${method}`);
    }
  });

  // No server-sent stream and no sessions: the specification's answer for both is 405.
  app.route({ method: ["GET", "DELETE"], url: "/mcp", handler: async (_req, reply) => reply.code(405).header("allow", "POST").send({ error: "Use POST" }) });
}
